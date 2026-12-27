// Working through the pipeline from the call sheet (feedback Julius, december
// 2026: "de pipeline is een overzicht, Calls is waar je werkt"). The warm leads
// are called on the Pipeline sheet in Calls, grouped by when their next action
// is due, the ones close to money first; after a call the next action of the
// company is set in the same window. Pure, safe for client components; tested
// in tests/pipeline-work.test.ts.

import type { CallOutcome, PipelineStage } from "@/lib/sales/database";

/** When the next action of a company is due, relative to today (Amsterdam). */
export type DueGroup = "overdue" | "today" | "this_week" | "later" | "none";

export const dueGroups: { value: DueGroup; label: string; tone: "danger" | "warning" | "brand" | "neutral" }[] = [
  { value: "overdue", label: "Overdue", tone: "danger" },
  { value: "today", label: "Today", tone: "warning" },
  { value: "this_week", label: "This week", tone: "brand" },
  { value: "later", label: "Later", tone: "neutral" },
  { value: "none", label: "No next action", tone: "neutral" },
];

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The Sunday that ends the week of today (weeks run Monday to Sunday). today is YYYY-MM-DD. */
export function endOfWeek(today: string): string {
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 is Sunday
  return addDays(today, weekday === 0 ? 0 : 7 - weekday);
}

/** The next working day after today (Saturday and Sunday skipped). */
export function nextWorkday(today: string): string {
  let next = addDays(today, 1);
  while ([0, 6].includes(new Date(`${next}T12:00:00Z`).getUTCDay())) next = addDays(next, 1);
  return next;
}

/** Which group a next action date falls in. date and today are YYYY-MM-DD (or ISO, the date part counts). */
export function dueGroup(date: string | null | undefined, today: string): DueGroup {
  const d = date?.slice(0, 10);
  if (!d) return "none";
  if (d < today) return "overdue";
  if (d === today) return "today";
  if (d <= endOfWeek(today)) return "this_week";
  return "later";
}

/** Stages where money is close: the client agreed or already sees candidates. */
export const closeToMoneyStages: PipelineStage[] = ["agreed_paid", "profiles_sent", "candidate_interviews"];

export function isCloseToMoney(stage: string | null | undefined): boolean {
  return closeToMoneyStages.includes(stage as PipelineStage);
}

/** Stages that are worked through on the Pipeline sheet: the flow without won, lost and parked. */
export const workStages: PipelineStage[] = [
  "contact",
  "interested",
  "meeting_planned",
  "meeting_held",
  "vacancy_drafted",
  "agreed_paid",
  "profiles_sent",
  "candidate_interviews",
];

export function isWorkStage(stage: string | null | undefined): boolean {
  return workStages.includes(stage as PipelineStage);
}

const groupOrder: Record<DueGroup, number> = { overdue: 0, today: 1, this_week: 2, later: 3, none: 4 };

/**
 * The order of the Pipeline sheet: overdue, today, this week, later, no date;
 * within a group close to money first, then the earliest date, then the
 * furthest stage, then the name.
 */
export function comparePipelineRows(
  a: { nextActionDate: string | null; stage: string | null; company: string },
  b: { nextActionDate: string | null; stage: string | null; company: string },
  today: string,
): number {
  const ga = groupOrder[dueGroup(a.nextActionDate, today)];
  const gb = groupOrder[dueGroup(b.nextActionDate, today)];
  if (ga !== gb) return ga - gb;
  const ma = isCloseToMoney(a.stage) ? 0 : 1;
  const mb = isCloseToMoney(b.stage) ? 0 : 1;
  if (ma !== mb) return ma - mb;
  const da = a.nextActionDate?.slice(0, 10) ?? "9999";
  const db = b.nextActionDate?.slice(0, 10) ?? "9999";
  if (da !== db) return da < db ? -1 : 1;
  const sa = workStages.indexOf(a.stage as PipelineStage);
  const sb = workStages.indexOf(b.stage as PipelineStage);
  if (sa !== sb) return sb - sa;
  return a.company.localeCompare(b.company, "nl");
}

/**
 * What a call outcome on the Pipeline sheet asks about the next action of the company:
 * - "own": the outcome window asks for it already (Reached: interested, next step and when);
 * - "derived": it follows from the outcome (Call back: the call back date);
 * - "none": not asked (Meeting planned waits for its booking, Do not contact ends it);
 * - "required": a next action and its date are required in the window.
 */
export type FollowUpRule = "own" | "derived" | "none" | "required";

export function followUpRule(outcome: CallOutcome): FollowUpRule {
  if (outcome === "reached_interested") return "own";
  if (outcome === "call_back") return "derived";
  if (outcome === "meeting_planned" || outcome === "do_not_contact") return "none";
  return "required";
}

/** What the window asks after a call to a pipeline company. */
export type PipelineFollowUp = {
  nextAction?: string | null;
  nextActionDate?: string | null;
  /** Move the company to another stage; lost needs the note as its reason. */
  stage?: PipelineStage | null;
};

/** Stages the window can move a company to: the flow and Lost (Parked needs a date, it stays on the pipeline page). */
export const followUpStages: PipelineStage[] = [...workStages, "won", "lost"];

/** The suggestion for No answer on the Pipeline sheet: call again the next working day. */
export function defaultFollowUp(outcome: CallOutcome, today: string): PipelineFollowUp {
  if (outcome === "no_answer") return { nextAction: "Call again", nextActionDate: nextWorkday(today) };
  return {};
}

/** Why the follow up of a pipeline call cannot be saved, or null. today is YYYY-MM-DD. */
export function followUpProblem(outcome: CallOutcome, followUp: PipelineFollowUp, note: string | null | undefined, today: string): string | null {
  if (followUp.stage === "lost") {
    return note?.trim() ? null : "Write in the note why it is lost: that becomes the lost reason.";
  }
  if (followUp.stage === "won") return null;
  if (followUpRule(outcome) !== "required") return null;
  if (!followUp.nextAction?.trim()) return "Write the next action for this company.";
  if (!followUp.nextActionDate) return "Pick the date of the next action.";
  if (followUp.nextActionDate < today) return "Pick a date of today or later.";
  return null;
}

/** The next action a Call back sets on the company (the call back itself is on the contact). */
export function callBackAction(contactName: string, time: string | null | undefined, withWhom: string | null | undefined): string {
  return ["Call back", withWhom?.trim() || contactName, time?.trim() ? `at ${time.trim()}` : null].filter(Boolean).join(" ");
}
