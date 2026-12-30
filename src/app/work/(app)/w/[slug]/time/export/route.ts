import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { decimalHours, monthEnd, monthStart, toCsv } from "@/lib/work/hours";
import type { WorkTimeEntryRow, WorkTimeReport } from "@/lib/work/time-database";

/**
 * Hours of a workspace in one month as CSV (admins only): one row per entry,
 * then a summary per person with the amount for people with a rate. Runs as
 * the signed-in user, so RLS decides what is in it.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const month = monthStart(request.nextUrl.searchParams.get("month"));
  if (!month) return new NextResponse("Give a month like 2026-12", { status: 400 });
  const supabase = await createClient();

  const { data: workspace } = await supabase.from("work_workspaces").select("id, slug").eq("slug", slug).maybeSingle();
  if (!workspace) return new NextResponse("Not found", { status: 404 });
  const { data: role } = await supabase.rpc("work_my_role", { p_workspace: workspace.id });
  if (role !== "admin") return new NextResponse("Only workspace admins can export", { status: 403 });

  const rows: WorkTimeEntryRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("work_time_entries")
      .select("*")
      .eq("workspace_id", workspace.id)
      .gte("work_date", month)
      .lte("work_date", monthEnd(month))
      .order("work_date")
      .order("created_at")
      .range(from, from + 999);
    if (error) return new NextResponse("Export failed", { status: 500 });
    rows.push(...((data ?? []) as WorkTimeEntryRow[]));
    if ((data ?? []).length < 1000) break;
  }
  const { data: reportData } = await supabase.rpc("work_time_month_report", { p_workspace: workspace.id, p_month: month });
  const report = reportData as unknown as WorkTimeReport | null;

  const userIds = [...new Set([...rows.map((r) => r.user_id), ...(report?.people ?? []).map((p) => p.user_id)])];
  const projectIds = [...new Set(rows.map((r) => r.project_id).filter((id): id is string => Boolean(id)))];
  const taskIds = [...new Set(rows.map((r) => r.task_id).filter((id): id is string => Boolean(id)))];
  const none = ["00000000-0000-0000-0000-000000000000"];
  const [people, projects, tasks] = await Promise.all([
    supabase.from("profiles").select("id, full_name, email").in("id", userIds.length ? userIds : none),
    supabase.from("work_projects").select("id, name").in("id", projectIds.length ? projectIds : none),
    supabase.from("work_tasks").select("id, title").in("id", taskIds.length ? taskIds : none),
  ]);
  const name = new Map((people.data ?? []).map((p) => [p.id, p.full_name || p.email || p.id]));
  const project = new Map((projects.data ?? []).map((p) => [p.id, p.name]));
  const task = new Map((tasks.data ?? []).map((t) => [t.id, t.title]));

  const lines: (string | number | null)[][] = [
    ["Date", "Person", "Project", "Task", "Start", "End", "Hours", "Description"],
    ...rows.map((r) => [
      r.work_date,
      name.get(r.user_id) ?? "",
      r.project_id ? project.get(r.project_id) ?? "" : "No project",
      r.task_id ? task.get(r.task_id) ?? "" : "",
      r.start_time?.slice(0, 5) ?? "",
      r.end_time?.slice(0, 5) ?? "",
      decimalHours(r.minutes),
      r.description,
    ]),
    [],
    ["Person", "Hours", "Rate per hour", "Amount", "Currency", "Approved"],
    ...(report?.people ?? []).map((p) => [
      name.get(p.user_id) ?? "",
      decimalHours(p.minutes),
      p.rate ? p.rate.hourly_rate : "",
      p.has_rate ? (p.approval ? p.approval.amount : p.amount) : "",
      p.has_rate ? (p.approval?.currency ?? p.currency ?? p.rate?.currency ?? "") : "",
      p.approval ? p.approval.approved_at.slice(0, 10) : "",
    ]),
  ];

  return new NextResponse(toCsv(lines), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="hours-${workspace.slug}-${month.slice(0, 7)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
