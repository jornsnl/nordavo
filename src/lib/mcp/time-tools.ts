import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { amsterdamDate, check, fail, idSchema, ok, personName, type McpToolContext } from "@/lib/mcp/shared";
import { clockMinutes, formatMinutes, monthEnd, monthStart, parseClock } from "@/lib/work/hours";
import type { WorkTimeEntryRow, WorkTimeReport } from "@/lib/work/time-database";

/**
 * Time tracking in Work for the portal MCP (docs/time.md): list_time_entries
 * and time_report (read), log_time, update_time_entry and delete_time_entry
 * (write, module Work). Which entries the token owner may see and change is
 * decided by the database: work_api_time_entries, work_time_month_report and
 * the work_* write functions with p_actor = the token owner. Rates and the
 * monthly approval stay with a person in the portal.
 */

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

export const TIME_READ_TOOLS = ["list_time_entries", "time_report"] as const;
export const TIME_WRITE_TOOLS = ["log_time", "update_time_entry", "delete_time_entry"] as const;

const daySchema = z.iso.date();
const clockSchema = z.string().regex(/^\d{1,2}:\d{2}$/, { error: "Use HH:MM" });

function siteBase(siteUrl: string) {
  return siteUrl.replace(/\/$/, "");
}

type DurationInput = { hours?: number; minutes?: number; seconds?: number; start?: string; end?: string };

/**
 * The duration of an entry. Hours (1.5), minutes or seconds (Clockify,
 * rounded to the nearest minute), or start and end. With start and end the
 * clock times count, except for an import: there the duration counts and the
 * times are kept only when they match it (a block past midnight or of several
 * days keeps its duration without times).
 */
function resolveMinutes(input: DurationInput, importing = false): { minutes: number | null; start: string | null; end: string | null; error?: string } {
  const given =
    input.minutes ??
    (input.seconds !== undefined ? Math.max(1, Math.round(input.seconds / 60)) : undefined) ??
    (input.hours !== undefined ? Math.round(input.hours * 60) : undefined);
  const limit = importing ? 44_640 : 1440;
  if (input.start || input.end) {
    const start = parseClock(input.start);
    const end = parseClock(input.end);
    if (!start || !end) return { minutes: null, start: null, end: null, error: "Give both start and end as HH:MM." };
    const fromClock = clockMinutes(start, end);
    if (importing && given !== undefined) {
      if (given < 1 || given > limit) return { minutes: null, start: null, end: null, error: "The duration is out of range." };
      return fromClock !== null && Math.abs(fromClock - given) <= 1 ? { minutes: given, start, end } : { minutes: given, start: null, end: null };
    }
    if (fromClock === null) {
      return { minutes: null, start: null, end: null, error: "The end time is before the start time. Past midnight? Give the duration in hours instead." };
    }
    return { minutes: null, start, end };
  }
  if (!given || given < 1 || given > limit) {
    return { minutes: null, start: null, end: null, error: "Give hours (1.5), minutes (90) or a start and end time (at most 24 hours)." };
  }
  return { minutes: given, start: null, end: null };
}

/** The shared workspaces the token owner is in, for a default and for names. */
async function sharedWorkspaces(ctx: McpToolContext) {
  const { db, userId } = ctx;
  const [workspaces, members] = await Promise.all([
    db.from("work_workspaces").select("id, name, slug, kind").eq("kind", "shared").is("archived_at", null),
    db.from("work_members").select("workspace_id, role").eq("user_id", userId).is("deactivated_at", null),
  ]);
  const roles = new Map(check(members, "memberships").map((m) => [m.workspace_id, m.role]));
  return check(workspaces, "workspaces")
    .filter((w) => roles.has(w.id))
    .map((w) => ({ ...w, role: roles.get(w.id)! }));
}

async function describeEntries(ctx: McpToolContext, rows: WorkTimeEntryRow[]) {
  const { db } = ctx;
  if (rows.length === 0) return [];
  const projectIds = [...new Set(rows.map((r) => r.project_id).filter((id): id is string => Boolean(id)))];
  const taskIds = [...new Set(rows.map((r) => r.task_id).filter((id): id is string => Boolean(id)))];
  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const [projects, tasks, people, approvals] = await Promise.all([
    projectIds.length ? db.from("work_projects").select("id, name").in("id", projectIds) : Promise.resolve({ data: [], error: null }),
    taskIds.length ? db.from("work_tasks").select("id, title").in("id", taskIds) : Promise.resolve({ data: [], error: null }),
    db.from("profiles").select("id, full_name, email").in("id", userIds),
    db.from("work_time_approvals").select("workspace_id, user_id, month").in("user_id", userIds),
  ]);
  const projectNames = new Map(((projects.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
  const taskTitles = new Map(((tasks.data ?? []) as { id: string; title: string }[]).map((t) => [t.id, t.title]));
  const names = new Map(check(people, "people").map((p) => [p.id, personName(p)]));
  const locked = new Set(check(approvals, "approvals").map((a) => `${a.workspace_id}|${a.user_id}|${a.month.slice(0, 7)}`));
  return rows.map((r) => ({
    id: r.id,
    date: r.work_date,
    person: names.get(r.user_id) ?? null,
    person_id: r.user_id,
    project: r.project_id ? projectNames.get(r.project_id) ?? null : "No project",
    project_id: r.project_id,
    workspace_id: r.workspace_id,
    task: r.task_id ? taskTitles.get(r.task_id) ?? null : null,
    task_id: r.task_id,
    minutes: r.minutes,
    hours: formatMinutes(r.minutes),
    start: r.start_time?.slice(0, 5) ?? null,
    end: r.end_time?.slice(0, 5) ?? null,
    description: r.description,
    locked: locked.has(`${r.workspace_id}|${r.user_id}|${r.work_date.slice(0, 7)}`),
    imported_from: r.external_source,
  }));
}

export function registerTimeTools(server: McpServer, ctx: McpToolContext) {
  const { db } = ctx;

  // -------------------------------------------------------------------------
  server.registerTool(
    "list_time_entries",
    {
      title: "Time entries",
      description:
        "Logged hours in Work (the replacement of Clockify), newest first: date, person, project, task, minutes, H:MM, optional start and end time and what was done. You get your own entries, and everyone's in workspaces where you are admin. Default period: this month (Europe/Amsterdam). Use before logging, to avoid logging a day twice. locked true means the month is approved and the entry cannot change.",
      inputSchema: {
        from: daySchema.optional().describe("First day, YYYY-MM-DD. Default: the first of this month."),
        to: daySchema.optional().describe("Last day, YYYY-MM-DD. Default: today."),
        workspace_id: idSchema.optional().describe("Only this workspace (list_work_projects)."),
        person_id: idSchema.optional().describe("Only this person (admins). Default: everyone you may see."),
        mine: z.boolean().default(false).describe("Only your own entries."),
        project_id: idSchema.optional(),
        limit: z.number().int().min(1).max(500).default(100),
        offset: z.number().int().min(0).max(10_000).default(0),
      },
      annotations: READ_ONLY,
    },
    async (input) => {
      const today = amsterdamDate();
      const from = input.from ?? monthStart(today)!;
      const to = input.to ?? today;
      if (from > to) return fail("from is after to.");
      const { data, error } = await db.rpc("work_api_time_entries", {
        p_user: ctx.userId,
        p_from: from,
        p_to: to,
        p_workspace: input.workspace_id ?? null,
        p_person: input.mine ? ctx.userId : input.person_id ?? null,
        p_project: input.project_id ?? null,
        p_limit: input.limit + 1,
        p_offset: input.offset,
      });
      if (error) return fail(`Could not load hours: ${error.message}`);
      const rows = (data ?? []) as WorkTimeEntryRow[];
      const page = rows.slice(0, input.limit);
      const entries = await describeEntries(ctx, page);
      const totalMinutes = page.reduce((sum, r) => sum + r.minutes, 0);
      return ok({ from, to, entries, total_minutes: totalMinutes, total_hours: formatMinutes(totalMinutes), has_more: rows.length > input.limit });
    },
  );

  // -------------------------------------------------------------------------
  server.registerTool(
    "time_report",
    {
      title: "Hours per month",
      description:
        "Hours of one month in a shared Work workspace: per person the total and the split per project. For freelancers with an hourly rate also the rate, the amount and whether the month is approved (an approved month is locked). Admins get everyone, anyone else only themselves. Without workspace_id: Nordavo (or the only shared workspace you are in).",
      inputSchema: {
        month: z.string().regex(/^\d{4}-\d{2}$/, { error: "Use YYYY-MM" }).optional().describe("YYYY-MM. Default: this month."),
        workspace_id: idSchema.optional(),
      },
      annotations: READ_ONLY,
    },
    async ({ month, workspace_id }) => {
      const first = monthStart(month ?? amsterdamDate())!;
      const workspaces = await sharedWorkspaces(ctx);
      const workspace = workspace_id
        ? workspaces.find((w) => w.id === workspace_id)
        : workspaces.find((w) => w.slug === "nordavo") ?? (workspaces.length === 1 ? workspaces[0] : null);
      if (!workspace) {
        return fail(
          workspace_id
            ? "Workspace not found."
            : `Give workspace_id. Your shared workspaces: ${workspaces.map((w) => `${w.name} (${w.id})`).join(", ") || "none"}.`,
        );
      }
      const { data, error } = await db.rpc("work_time_month_report", { p_workspace: workspace.id, p_month: first, p_actor: ctx.userId });
      if (error) return fail(`Could not load the month: ${error.message}`);
      const report = data as unknown as WorkTimeReport;
      const userIds = report.people.map((p) => p.user_id);
      const projectIds = [...new Set(report.people.flatMap((p) => p.projects.map((pr) => pr.project_id)).filter((id): id is string => Boolean(id)))];
      const [people, projects] = await Promise.all([
        userIds.length ? db.from("profiles").select("id, full_name, email").in("id", userIds) : Promise.resolve({ data: [], error: null }),
        projectIds.length ? db.from("work_projects").select("id, name").in("id", projectIds) : Promise.resolve({ data: [], error: null }),
      ]);
      const names = new Map(((people.data ?? []) as { id: string; full_name: string | null; email: string | null }[]).map((p) => [p.id, personName(p)]));
      const projectNames = new Map(((projects.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
      return ok({
        workspace: workspace.name,
        month: first.slice(0, 7),
        period: { from: first, to: monthEnd(first) },
        you_are_admin: report.is_admin,
        people: report.people.map((p) => ({
          person: names.get(p.user_id) ?? null,
          person_id: p.user_id,
          minutes: p.minutes,
          hours: formatMinutes(p.minutes),
          projects: p.projects.map((pr) => ({
            project: pr.project_id ? projectNames.get(pr.project_id) ?? null : "No project",
            minutes: pr.minutes,
            hours: formatMinutes(pr.minutes),
          })),
          freelancer_with_rate: p.has_rate,
          rate: p.rate,
          amount: p.has_rate ? (p.approval ? p.approval.amount : p.amount) : null,
          currency: p.has_rate ? p.approval?.currency ?? p.currency ?? p.rate?.currency ?? null : null,
          minutes_without_rate: p.has_rate ? p.unrated_minutes : null,
          approved: p.approval ? { at: p.approval.approved_at, minutes: p.approval.minutes, amount: p.approval.amount } : null,
        })),
        team_url: `${siteBase(ctx.siteUrl)}/work/w/${workspace.slug}/time?month=${first.slice(0, 7)}`,
      });
    },
  );

  if (ctx.access !== "write") return;

  // -------------------------------------------------------------------------
  server.registerTool(
    "log_time",
    {
      title: "Log time",
      description:
        "Log hours in Work for the token owner (or, for a workspace admin, for someone else with person_id). Give a project (list_work_projects, in a shared workspace), or no project: then the hours count for the workspace only (workspace_id, default Nordavo). Julius's way for Nordavo: one block per day without a project, with all tasks of that day in the description and start and end. Give the duration as hours (1.5), minutes (90) or start and end (HH:MM, both, at most 24 hours). Optionally a task in the project. Check list_time_entries first so a day is not logged twice. An approved month is locked. Importing from Clockify: pass clockify_id (the same id twice makes one entry), seconds (the Clockify duration) and start and end; blocks longer than a day or past midnight come over as their duration, an empty description becomes (no description). Only call after the user asked for it or approved the proposal.",
      inputSchema: {
        project_id: idSchema.optional().describe("The project (list_work_projects), in a shared workspace. Leave out for hours without a project."),
        workspace_id: idSchema.optional().describe("For hours without a project: the shared workspace. Default: Nordavo."),
        date: daySchema.describe("The day, YYYY-MM-DD."),
        description: z.string().trim().max(5000).describe("What was done. Only an import may leave it empty."),
        hours: z.number().min(0.01).max(744).optional().describe("Duration in hours, e.g. 1.5 (more than 24 only for imports)."),
        minutes: z.number().int().min(1).max(44_640).optional().describe("Or the duration in minutes."),
        seconds: z.number().int().min(1).max(2_678_400).optional().describe("Or the duration in seconds (Clockify), rounded to the nearest minute."),
        start: clockSchema.optional().describe("Or a start time, HH:MM (with end)."),
        end: clockSchema.optional().describe("End time, HH:MM."),
        task_id: idSchema.optional().describe("A task in the same project (list_tasks)."),
        person_id: idSchema.optional().describe("Log for this person (workspace admins only). Default: the token owner."),
        clockify_id: z.string().trim().min(1).max(200).optional().describe("The Clockify entry id, when importing from Clockify."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      const importing = Boolean(input.clockify_id);
      if (!importing && !input.description) return fail("Add what was done.");
      const duration = resolveMinutes(input, importing);
      if (duration.error) return fail(duration.error);
      let workspaceId = input.workspace_id ?? null;
      if (!input.project_id && !workspaceId) {
        const workspaces = await sharedWorkspaces(ctx);
        const nordavo = workspaces.find((w) => w.slug === "nordavo");
        if (nordavo) {
          workspaceId = nordavo.id;
        } else if (workspaces.length !== 1) {
          return fail(`Give project_id or workspace_id. Your shared workspaces: ${workspaces.map((w) => `${w.name} (${w.id})`).join(", ") || "none"}.`);
        } else {
          workspaceId = workspaces[0].id;
        }
      }
      const { data, error } = await db.rpc("work_log_time", {
        p_project: input.project_id ?? null,
        p_workspace: input.project_id ? null : workspaceId,
        p_date: input.date,
        p_minutes: duration.minutes,
        p_description: input.description,
        p_task: input.task_id ?? null,
        p_start: duration.start,
        p_end: duration.end,
        p_user: input.person_id ?? null,
        p_external_source: input.clockify_id ? "clockify" : null,
        p_external_id: input.clockify_id ?? null,
        p_actor: ctx.userId,
      });
      if (error || !data) return fail(`Could not log the time: ${error?.message ?? "no id returned"}`);
      const { data: row } = await db
        .from("work_time_entries")
        .select("id, work_date, minutes, start_time, end_time")
        .eq("id", data)
        .single();
      return ok({
        id: data,
        date: row?.work_date ?? input.date,
        minutes: row?.minutes ?? duration.minutes,
        hours: formatMinutes(row?.minutes ?? duration.minutes ?? 0),
        url: `${siteBase(ctx.siteUrl)}/work/time?week=${input.date}`,
      });
    },
  );

  // -------------------------------------------------------------------------
  server.registerTool(
    "update_time_entry",
    {
      title: "Change a time entry",
      description:
        "Change a logged entry (list_time_entries): your own, or anyone's in a workspace where you are admin. Only the fields you give change. A new duration (hours, minutes, or start and end) replaces the old one. Not possible in an approved month. Only call after the user asked for it.",
      inputSchema: {
        entry_id: idSchema,
        project_id: z.union([idSchema, z.literal("none")]).optional().describe("Another project in the same workspace, or none for no project."),
        date: daySchema.optional(),
        description: z.string().trim().min(1).max(5000).optional(),
        hours: z.number().min(0.01).max(24).optional(),
        minutes: z.number().int().min(1).max(1440).optional(),
        start: clockSchema.optional(),
        end: clockSchema.optional(),
        task_id: z.union([idSchema, z.literal("none")]).optional().describe("A task in the project, or none to unlink."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (input) => {
      // Read with the secret key only to fill in the fields that stay; work_update_time_entry
      // checks with p_actor whether the token owner may change this entry.
      const { data: found } = await db.from("work_time_entries").select("*").eq("id", input.entry_id).maybeSingle();
      const current = found as WorkTimeEntryRow | null;
      if (!current) return fail("Time entry not found.");
      const changesDuration = input.hours !== undefined || input.minutes !== undefined || input.start !== undefined || input.end !== undefined;
      const duration = changesDuration
        ? resolveMinutes(input)
        : { minutes: current.start_time ? null : current.minutes, start: current.start_time?.slice(0, 5) ?? null, end: current.end_time?.slice(0, 5) ?? null };
      if ("error" in duration && duration.error) return fail(duration.error);
      const newProject = input.project_id === undefined ? current.project_id : input.project_id === "none" ? null : input.project_id;
      const projectChanges = newProject !== current.project_id;
      const { error } = await db.rpc("work_update_time_entry", {
        p_entry: current.id,
        p_project: newProject,
        p_date: input.date ?? current.work_date,
        p_minutes: duration.minutes,
        p_description: input.description ?? current.description,
        // A task belongs to one project: moving the entry drops the task unless a new one is given.
        p_task: input.task_id === "none" ? null : input.task_id ?? (projectChanges ? null : current.task_id),
        p_start: duration.start,
        p_end: duration.end,
        p_actor: ctx.userId,
      });
      if (error) return fail(`Could not change the entry: ${error.message}`);
      return ok({ id: current.id, updated: true });
    },
  );

  // -------------------------------------------------------------------------
  server.registerTool(
    "delete_time_entry",
    {
      title: "Delete a time entry",
      description:
        "Delete a logged entry (list_time_entries): your own, or anyone's in a workspace where you are admin. Not possible in an approved month. Cannot be undone. Only call after the user asked for it.",
      inputSchema: { entry_id: idSchema },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ entry_id }) => {
      const { error } = await db.rpc("work_delete_time_entry", { p_entry: entry_id, p_actor: ctx.userId });
      if (error) return fail(`Could not delete the entry: ${error.message}`);
      return ok({ id: entry_id, deleted: true });
    },
  );
}
