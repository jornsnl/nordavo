import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { decimalHours, monthEnd, monthStart, toCsv } from "@/lib/work/hours";
import type { WorkTimeEntryRow } from "@/lib/work/time-database";

/**
 * Your own hours of one month as CSV, for everyone (team, freelancers):
 * one row per entry over all shared workspaces, then a total per workspace.
 * Optional ?workspace=<slug> keeps one workspace. Runs as the signed-in user
 * and only selects their own rows.
 */
export async function GET(request: NextRequest) {
  const month = monthStart(request.nextUrl.searchParams.get("month"));
  if (!month) return new NextResponse("Give a month like 2026-12", { status: 400 });
  const slug = request.nextUrl.searchParams.get("workspace");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new NextResponse("Sign in first", { status: 401 });

  let workspaceId: string | null = null;
  if (slug) {
    const { data: workspace } = await supabase.from("work_workspaces").select("id").eq("slug", slug).maybeSingle();
    if (!workspace) return new NextResponse("Not found", { status: 404 });
    workspaceId = workspace.id;
  }

  const rows: WorkTimeEntryRow[] = [];
  for (let from = 0; ; from += 1000) {
    let query = supabase
      .from("work_time_entries")
      .select("*")
      .eq("user_id", user.id)
      .gte("work_date", month)
      .lte("work_date", monthEnd(month))
      .order("work_date")
      .order("start_time", { nullsFirst: false })
      .order("created_at")
      .range(from, from + 999);
    if (workspaceId) query = query.eq("workspace_id", workspaceId);
    const { data, error } = await query;
    if (error) return new NextResponse("Export failed", { status: 500 });
    rows.push(...((data ?? []) as WorkTimeEntryRow[]));
    if ((data ?? []).length < 1000) break;
  }

  const none = ["00000000-0000-0000-0000-000000000000"];
  const workspaceIds = [...new Set(rows.map((r) => r.workspace_id))];
  const projectIds = [...new Set(rows.map((r) => r.project_id).filter((id): id is string => Boolean(id)))];
  const taskIds = [...new Set(rows.map((r) => r.task_id).filter((id): id is string => Boolean(id)))];
  const [workspaces, projects, tasks] = await Promise.all([
    supabase.from("work_workspaces").select("id, name").in("id", workspaceIds.length ? workspaceIds : none),
    supabase.from("work_projects").select("id, name").in("id", projectIds.length ? projectIds : none),
    supabase.from("work_tasks").select("id, title").in("id", taskIds.length ? taskIds : none),
  ]);
  const workspace = new Map((workspaces.data ?? []).map((w) => [w.id, w.name]));
  const project = new Map((projects.data ?? []).map((p) => [p.id, p.name]));
  const task = new Map((tasks.data ?? []).map((t) => [t.id, t.title]));

  const totals = new Map<string, number>();
  for (const r of rows) totals.set(r.workspace_id, (totals.get(r.workspace_id) ?? 0) + r.minutes);

  const lines: (string | number | null)[][] = [
    ["Date", "Workspace", "Project", "Task", "Start", "End", "Hours", "Description"],
    ...rows.map((r) => [
      r.work_date,
      workspace.get(r.workspace_id) ?? "",
      r.project_id ? project.get(r.project_id) ?? "" : "No project",
      r.task_id ? task.get(r.task_id) ?? "" : "",
      r.start_time?.slice(0, 5) ?? "",
      r.end_time?.slice(0, 5) ?? "",
      decimalHours(r.minutes),
      r.description,
    ]),
    [],
    ["Workspace", "Hours"],
    ...[...totals].map(([id, minutes]) => [workspace.get(id) ?? "", decimalHours(minutes)]),
  ];

  return new NextResponse(toCsv(lines), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="my-hours-${slug ? `${slug}-` : ""}${month.slice(0, 7)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
