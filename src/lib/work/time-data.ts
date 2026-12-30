import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { listMyWorkspaces, listProjects, namesFor, requireWorkUser, type Person, type WorkspaceItem } from "@/lib/work/data";
import { addDays, monthEnd } from "@/lib/work/hours";
import type { WorkTimeEntryRow, WorkTimeRateRow, WorkTimeReport } from "@/lib/work/time-database";

/**
 * Reads for time tracking in Work (docs/time.md). RLS decides what comes
 * back: your own entries, and everyone's in workspaces you are admin of.
 * Writes live in src/app/work/time-actions.ts.
 */

export type TimeProject = { id: string; label: string; workspaceId: string; workspaceSlug: string };

/** The form value for hours without a project in a workspace. */
export function noProjectValue(workspaceId: string) {
  return `ws:${workspaceId}`;
}

/**
 * Where you can log time: per shared workspace first "no project" (one block
 * for the day, across everything), then its open projects.
 */
export const listTimeProjects = cache(async (): Promise<TimeProject[]> => {
  // The Nordavo workspace first: that is where the team logs, so the form starts there.
  const workspaces = (await listMyWorkspaces())
    .filter((w) => w.kind === "shared")
    .sort((a, b) => Number(b.slug === "nordavo") - Number(a.slug === "nordavo") || a.name.localeCompare(b.name));
  const lists = await Promise.all(workspaces.map((w) => listProjects(w.id)));
  return lists.flatMap((list, i) => [
    { id: noProjectValue(workspaces[i].id), label: `${workspaces[i].name} (no project)`, workspaceId: workspaces[i].id, workspaceSlug: workspaces[i].slug },
    ...list.map((p) => ({
      id: p.id,
      label: workspaces.length > 1 ? `${workspaces[i].name} › ${p.name}` : p.name,
      workspaceId: workspaces[i].id,
      workspaceSlug: workspaces[i].slug,
    })),
  ]);
});

/** Shared workspaces where you are admin: they get the team overview. */
export async function listTimeAdminWorkspaces(): Promise<WorkspaceItem[]> {
  return (await listMyWorkspaces()).filter((w) => w.kind === "shared" && w.role === "admin");
}

export type TimeEntryItem = {
  id: string;
  userId: string;
  workspaceId: string;
  projectId: string | null;
  projectName: string;
  taskId: string | null;
  taskTitle: string | null;
  day: string;
  minutes: number;
  start: string | null;
  end: string | null;
  description: string;
  locked: boolean;
};

async function toItems(rows: WorkTimeEntryRow[]): Promise<TimeEntryItem[]> {
  if (rows.length === 0) return [];
  const supabase = await createClient();
  const projectIds = [...new Set(rows.map((r) => r.project_id).filter((id): id is string => Boolean(id)))];
  const taskIds = [...new Set(rows.map((r) => r.task_id).filter((id): id is string => Boolean(id)))];
  const [projects, tasks, approvals] = await Promise.all([
    projectIds.length ? supabase.from("work_projects").select("id, name").in("id", projectIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    taskIds.length ? supabase.from("work_tasks").select("id, title").in("id", taskIds) : Promise.resolve({ data: [] as { id: string; title: string }[] }),
    supabase
      .from("work_time_approvals")
      .select("workspace_id, user_id, month")
      .in("workspace_id", [...new Set(rows.map((r) => r.workspace_id))])
      .in("user_id", [...new Set(rows.map((r) => r.user_id))]),
  ]);
  const projectNames = new Map((projects.data ?? []).map((p) => [p.id, p.name]));
  const taskTitles = new Map((tasks.data ?? []).map((t) => [t.id, t.title]));
  const locked = new Set((approvals.data ?? []).map((a) => `${a.workspace_id}|${a.user_id}|${a.month.slice(0, 7)}`));
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    workspaceId: r.workspace_id,
    projectId: r.project_id,
    // A project you lost access to still shows its hours, without the name.
    projectName: r.project_id ? projectNames.get(r.project_id) ?? "Project" : "No project",
    taskId: r.task_id,
    taskTitle: r.task_id ? taskTitles.get(r.task_id) ?? null : null,
    day: r.work_date,
    minutes: r.minutes,
    start: r.start_time ? r.start_time.slice(0, 5) : null,
    end: r.end_time ? r.end_time.slice(0, 5) : null,
    description: r.description,
    locked: locked.has(`${r.workspace_id}|${r.user_id}|${r.work_date.slice(0, 7)}`),
  }));
}

const ENTRY_COLUMNS =
  "id, workspace_id, project_id, task_id, user_id, work_date, minutes, start_time, end_time, description, external_source, external_id, created_by, created_at, updated_at";

/** Your own entries of a week (Monday first). */
export async function listMyWeek(monday: string): Promise<TimeEntryItem[]> {
  const user = await requireWorkUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("work_time_entries")
    .select(ENTRY_COLUMNS)
    .eq("user_id", user.id)
    .gte("work_date", monday)
    .lte("work_date", addDays(monday, 6))
    .order("work_date")
    .order("start_time", { nullsFirst: false })
    .order("created_at");
  if (error) throw new Error(`Loading your hours failed: ${error.message}`);
  return toItems((data ?? []) as WorkTimeEntryRow[]);
}

/** Entries of a workspace in a month, optionally of one person (admins see everyone, others themselves). */
export async function listMonthEntries(workspaceId: string, month: string, person?: string | null): Promise<TimeEntryItem[]> {
  const supabase = await createClient();
  const rows: WorkTimeEntryRow[] = [];
  for (let from = 0; ; from += 1000) {
    let query = supabase
      .from("work_time_entries")
      .select(ENTRY_COLUMNS)
      .eq("workspace_id", workspaceId)
      .gte("work_date", month)
      .lte("work_date", monthEnd(month))
      .order("work_date")
      .order("created_at")
      .range(from, from + 999);
    if (person) query = query.eq("user_id", person);
    const { data, error } = await query;
    if (error) throw new Error(`Loading hours failed: ${error.message}`);
    rows.push(...((data ?? []) as WorkTimeEntryRow[]));
    if ((data ?? []).length < 1000) break;
  }
  return toItems(rows);
}

/** Time logged on one task that you may see, newest first. */
export async function listTaskTime(taskId: string): Promise<{ entries: TimeEntryItem[]; people: Map<string, Person> }> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("work_time_entries")
    .select(ENTRY_COLUMNS)
    .eq("task_id", taskId)
    .order("work_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(`Loading hours failed: ${error.message}`);
  const entries = await toItems((data ?? []) as WorkTimeEntryRow[]);
  const people = await namesFor([...new Set(entries.map((e) => e.userId))]);
  return { entries, people };
}

export type MonthReport = {
  isAdmin: boolean;
  people: (WorkTimeReport["people"][number] & { person: Person })[];
  projectNames: Map<string, string>;
};

/** Hours per person and project of a month, with amounts and approvals for people with a rate. */
export async function getMonthReport(workspaceId: string, month: string): Promise<MonthReport> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("work_time_month_report", { p_workspace: workspaceId, p_month: month });
  if (error) throw new Error(`Loading the month failed: ${error.message}`);
  const report = data as unknown as WorkTimeReport;
  const people = await namesFor(report.people.map((p) => p.user_id));
  const projectIds = [...new Set(report.people.flatMap((p) => p.projects.map((pr) => pr.project_id)).filter((id): id is string => Boolean(id)))];
  const { data: projects } = projectIds.length
    ? await supabase.from("work_projects").select("id, name").in("id", projectIds)
    : { data: [] as { id: string; name: string }[] };
  return {
    isAdmin: report.is_admin,
    people: report.people
      .map((p) => ({ ...p, person: people.get(p.user_id) ?? { id: p.user_id, name: "Someone", email: null } }))
      .sort((a, b) => b.minutes - a.minutes || a.person.name.localeCompare(b.person.name)),
    projectNames: new Map((projects ?? []).map((p) => [p.id, p.name])),
  };
}

/** All rates of a workspace (admins; others only see their own through RLS). */
export async function listRates(workspaceId: string): Promise<WorkTimeRateRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("work_time_rates")
    .select("workspace_id, user_id, valid_from, hourly_rate, currency, set_by, created_at")
    .eq("workspace_id", workspaceId)
    .order("valid_from", { ascending: false });
  if (error) throw new Error(`Loading rates failed: ${error.message}`);
  return (data ?? []) as WorkTimeRateRow[];
}
