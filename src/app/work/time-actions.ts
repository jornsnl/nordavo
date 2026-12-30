"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { formValues } from "@/lib/action-state";
import { createClient } from "@/lib/supabase/server";
import { requireWorkUser } from "@/lib/work/data";
import { workErrorMessage, type WorkActionState } from "@/lib/work/errors";
import { clockMinutes, formatMinutes, isDay, monthStart, parseClock, parseDuration } from "@/lib/work/hours";

/**
 * Writes of time tracking (docs/time.md). Each action checks the session and
 * the input; the work_* database functions enforce who may do what and lock
 * approved months.
 */

function fieldErrors(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".");
    if (key && !result[key]) result[key] = issue.message;
  }
  return result;
}

function invalid(error: z.ZodError): WorkActionState {
  return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(error) };
}

const id = z.guid({ error: "Not found" });

/**
 * The fields of the time form. Either a duration (1,5 / 1:30 / 90m) or a
 * start and end time; with both, the clock times win.
 */
/** "ws:<id>" is the "no project" choice of a workspace. */
const target = z
  .string({ error: "Pick a project" })
  .transform((value, ctx) => {
    const workspace = value.startsWith("ws:") ? value.slice(3) : null;
    const candidate = workspace ?? value;
    if (!z.guid().safeParse(candidate).success) {
      ctx.addIssue({ code: "custom", message: "Pick a project" });
      return z.NEVER;
    }
    return workspace ? { project: null, workspace } : { project: candidate, workspace: null };
  });

const entrySchema = z
  .object({
    project_id: target,
    task_id: id.optional(),
    work_date: z.string({ error: "Pick a day" }).refine(isDay, { error: "Pick a day" }),
    duration: z.string().optional(),
    start: z.string().optional(),
    end: z.string().optional(),
    description: z
      .string({ error: "Add what you did" })
      .trim()
      .min(1, { error: "Add what you did" })
      .max(5000, { error: "At most 5,000 characters" }),
  })
  .transform((v, ctx) => {
    const start = v.start ? parseClock(v.start) : null;
    const end = v.end ? parseClock(v.end) : null;
    if (v.start && !start) ctx.addIssue({ code: "custom", path: ["start"], message: "Use a time like 08:30" });
    if (v.end && !end) ctx.addIssue({ code: "custom", path: ["end"], message: "Use a time like 12:15" });
    if (Boolean(start) !== Boolean(end) && (start || end)) {
      ctx.addIssue({ code: "custom", path: [start ? "end" : "start"], message: "Give both a start and an end time" });
      return z.NEVER;
    }
    if (start && end) {
      if (clockMinutes(start, end) === null) {
        ctx.addIssue({ code: "custom", path: ["end"], message: "The end time is before the start time" });
        return z.NEVER;
      }
      return { ...v, minutes: null, start, end };
    }
    const minutes = parseDuration(v.duration);
    if (minutes === null) {
      ctx.addIssue({ code: "custom", path: ["duration"], message: "Type hours like 1,5 or 1:30, or a start and end time" });
      return z.NEVER;
    }
    return { ...v, minutes, start: null, end: null };
  });

function refresh() {
  revalidatePath("/work", "layout");
}

export async function logTimeAction(_prev: WorkActionState, formData: FormData): Promise<WorkActionState> {
  await requireWorkUser();
  const parsed = entrySchema.safeParse(formValues(formData));
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("work_log_time", {
    p_project: v.project_id.project,
    p_workspace: v.project_id.workspace,
    p_date: v.work_date,
    p_minutes: v.minutes,
    p_description: v.description,
    p_task: v.task_id ?? null,
    p_start: v.start,
    p_end: v.end,
  });
  if (error) return { error: workErrorMessage(error) };
  refresh();
  const logged = v.minutes ?? clockMinutes(v.start!, v.end!) ?? 0;
  return { ok: true, message: `Logged ${formatMinutes(logged)} hours.` };
}

export async function updateTimeAction(entryId: string, _prev: WorkActionState, formData: FormData): Promise<WorkActionState> {
  await requireWorkUser();
  if (!id.safeParse(entryId).success) return { error: "Time entry not found" };
  const parsed = entrySchema.safeParse(formValues(formData));
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("work_update_time_entry", {
    p_entry: entryId,
    p_project: v.project_id.project,
    p_date: v.work_date,
    p_minutes: v.minutes,
    p_description: v.description,
    p_task: v.task_id ?? null,
    p_start: v.start,
    p_end: v.end,
  });
  if (error) return { error: workErrorMessage(error) };
  refresh();
  return { ok: true, message: "Saved." };
}

export async function deleteTimeAction(entryId: string, _prev: WorkActionState, _formData: FormData): Promise<WorkActionState> {
  await requireWorkUser();
  if (!id.safeParse(entryId).success) return { error: "Time entry not found" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("work_delete_time_entry", { p_entry: entryId });
  if (error) return { error: workErrorMessage(error) };
  refresh();
  return { ok: true, message: "Deleted." };
}

/** Set a freelancer's rate from a day on, or remove it (empty rate). */
export async function setRateAction(workspaceId: string, _prev: WorkActionState, formData: FormData): Promise<WorkActionState> {
  await requireWorkUser();
  const parsed = z
    .object({
      user_id: z.guid({ error: "Pick a person" }),
      valid_from: z.string({ error: "Pick the day the rate starts" }).refine(isDay, { error: "Pick the day the rate starts" }),
      hourly_rate: z
        .string()
        .optional()
        .transform((value, ctx) => {
          if (!value) return null;
          const rate = Number(value.replace(",", "."));
          if (!Number.isFinite(rate) || rate <= 0 || rate > 100_000) {
            ctx.addIssue({ code: "custom", message: "Give a rate above 0" });
            return z.NEVER;
          }
          return Math.round(rate * 100) / 100;
        }),
      currency: z.enum(["EUR", "INR"], { error: "Pick EUR or INR" }).default("EUR"),
    })
    .safeParse(formValues(formData));
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("work_set_time_rate", {
    p_workspace: workspaceId,
    p_user: v.user_id,
    p_rate: v.hourly_rate,
    p_currency: v.hourly_rate === null ? null : v.currency,
    p_valid_from: v.valid_from,
  });
  if (error) return { error: workErrorMessage(error) };
  refresh();
  return { ok: true, message: v.hourly_rate === null ? "Rate removed." : "Rate saved." };
}

export async function approveMonthAction(
  workspaceId: string,
  userId: string,
  month: string,
  _prev: WorkActionState,
  _formData: FormData,
): Promise<WorkActionState> {
  await requireWorkUser();
  const first = monthStart(month);
  if (!first || !id.safeParse(userId).success) return { error: "Not found" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("work_approve_time_month", { p_workspace: workspaceId, p_user: userId, p_month: first });
  if (error) return { error: workErrorMessage(error) };
  refresh();
  return { ok: true, message: "Approved. The month is locked." };
}

export async function reopenMonthAction(
  workspaceId: string,
  userId: string,
  month: string,
  _prev: WorkActionState,
  _formData: FormData,
): Promise<WorkActionState> {
  await requireWorkUser();
  const first = monthStart(month);
  if (!first || !id.safeParse(userId).success) return { error: "Not found" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("work_reopen_time_month", { p_workspace: workspaceId, p_user: userId, p_month: first });
  if (error) return { error: workErrorMessage(error) };
  refresh();
  return { ok: true, message: "Reopened." };
}
