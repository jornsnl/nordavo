import "server-only";
import { z } from "zod";
import { reloadCompanyRow } from "@/lib/sales/call-sheet-data";
import type { SheetCompanyRow } from "@/lib/sales/call-sheet";
import {
  claimCall,
  loadCompanyTimeline,
  recordCall,
  revertCall,
  type CallActor,
  type CallInput,
  type CallTimelineItem,
} from "@/lib/sales/call-session";
import { callOutcomes, labelOf } from "@/lib/sales/labels";
import { callBackAction, followUpProblem, followUpRule, followUpStages, type PipelineFollowUp } from "@/lib/sales/pipeline-work";
import { amsterdamDate } from "@/lib/sales/status";

// What the call sheet does on the server (feedback Julius, f5d4375a): hold a
// contact, log an outcome, undo it, read the history of a company and reload a
// row. Every call rule stays in the database (sales_log_call, sales_undo_call,
// sales_claim_contact); this file only connects the sheet to the same
// functions the call screen uses (call-session.ts). Shared by the team
// (session client) and external callers (secret key client with p_actor,
// after requireCaller()).

/** The sheet of one call list (team), of the queue of one caller, or the Pipeline sheet (team). */
export type SheetScope = { kind: "list"; listId: string } | { kind: "caller"; callerId: string } | { kind: "pipeline" };

/** The scope from the browser: a list id or "pipeline" for the team; a caller always gets their own queue. */
export function sheetScopeFor(actor: Pick<CallActor, "callerId">, listId: unknown): SheetScope | null {
  if (actor.callerId) return { kind: "caller", callerId: actor.callerId };
  if (listId === "pipeline") return { kind: "pipeline" };
  const parsed = z.guid().safeParse(listId);
  return parsed.success ? { kind: "list", listId: parsed.data } : null;
}

export type ClaimedContact = { ok: true } | { ok: false; error: string };

const claimMessages = {
  taken: "Someone else has this contact open. Try again in a few minutes.",
  denied: "You no longer have access to calling.",
  error: "The contact could not be held. Please try again.",
} as const;

/** Holds a contact for the person calling, so nobody else opens it for 30 minutes. */
export async function claimSheetContact(actor: CallActor, contactId: string): Promise<ClaimedContact> {
  const result = await claimCall(actor, contactId);
  return result === "held" ? { ok: true } : { ok: false, error: claimMessages[result] };
}

/** A caller may read what they hold or what they called; the team may read every company. */
async function mayRead(actor: CallActor, companyId: string): Promise<boolean> {
  if (!actor.callerId) return true;
  const [held, called] = await Promise.all([
    actor.db.from("contacts").select("id").eq("company_id", companyId).eq("claimed_by", actor.actorId).limit(1),
    actor.db.from("activities").select("id").eq("company_id", companyId).eq("caller_id", actor.callerId).limit(1),
  ]);
  return (held.data?.length ?? 0) > 0 || (called.data?.length ?? 0) > 0;
}

export type SheetHistory = { ok: true; items: CallTimelineItem[] } | { ok: false; error: string };

/** The contact moments of a company (calls, mails, LinkedIn, meetings), newest first. */
export async function sheetHistory(actor: CallActor, companyId: string): Promise<SheetHistory> {
  if (!z.guid().safeParse(companyId).success) return { ok: false, error: "Unknown company." };
  if (!(await mayRead(actor, companyId))) return { ok: false, error: "Open a contact of this company first." };
  const { data } = await actor.db.from("contacts").select("id, first_name, last_name, full_name").eq("company_id", companyId);
  const names = new Map(
    (data ?? []).map((c) => [c.id, c.full_name || [c.first_name, c.last_name].filter(Boolean).join(" ").trim() || "Unknown contact"]),
  );
  return { ok: true, items: await loadCompanyTimeline(actor.db, companyId, names) };
}

/** What a pipeline call changed on the company, so Undo can put it back. */
export type CompanyBefore = {
  companyId: string;
  nextAction: string | null;
  nextActionDate: string | null;
  stage: string | null;
  lostReason: string | null;
};

export type SheetLogged =
  | {
      ok: true;
      row: SheetCompanyRow | null;
      outcome: string;
      attempts: number;
      activityId: string | null;
      companyId: string | null;
      /** Pipeline sheet: the company as it was before the follow up, for Undo. */
      before?: CompanyBefore | null;
      /** The call is saved, but the follow up on the company was not. */
      warning?: string;
    }
  | { ok: false; error: string };

const followUpSchema = z
  .object({
    nextAction: z.string().trim().max(500).nullish(),
    nextActionDate: z.iso.date().nullish(),
    stage: z.enum(followUpStages as [string, ...string[]]).nullish(),
  })
  .nullish();

/**
 * Sets the follow up of a pipeline call on the company (december 2026): the
 * next action and its date, and a new stage when one was picked. Call back
 * sets the call back as the next action; Reached: interested already set its
 * next step in sales_log_call. Runs after the call is saved.
 */
async function applyFollowUp(
  actor: CallActor,
  companyId: string,
  input: { outcome: string; callbackAt?: string | null; callbackTime?: string | null; callbackWith?: string | null; note?: string | null },
  followUp: PipelineFollowUp,
  contactName: string,
): Promise<string | undefined> {
  const patch: { next_action?: string; next_action_date?: string | null; pipeline_stage?: "won" | "lost" | (typeof followUpStages)[number]; lost_reason?: string } = {};
  const rule = followUpRule(input.outcome as Parameters<typeof followUpRule>[0]);
  if (rule === "required" && followUp.nextAction?.trim() && followUp.stage !== "lost" && followUp.stage !== "won") {
    patch.next_action = followUp.nextAction.trim();
    patch.next_action_date = followUp.nextActionDate ?? null;
  }
  if (rule === "derived" && input.callbackAt) {
    patch.next_action = callBackAction(contactName, input.callbackTime, input.callbackWith);
    patch.next_action_date = input.callbackAt;
  }
  if (followUp.stage) {
    patch.pipeline_stage = followUp.stage;
    if (followUp.stage === "lost") patch.lost_reason = (input.note ?? "").trim().slice(0, 500);
  }
  if (Object.keys(patch).length === 0) return undefined;
  const { error } = await actor.db.from("companies").update(patch).eq("id", companyId);
  if (error) {
    console.error("applyFollowUp", error.code, error.message);
    return "The call is saved, but the next action of the company was not. Set it on the pipeline page.";
  }
  return undefined;
}

/**
 * Logs one outcome like the call screen does, but opens no next contact: the
 * sheet stays where it is. On the Pipeline sheet the follow up (next action,
 * date, stage) is checked first and set on the company after the call.
 */
export async function logSheetCall(actor: CallActor, scope: SheetScope, input: CallInput, followUp?: unknown): Promise<SheetLogged> {
  let before: CompanyBefore | null = null;
  let contactName = "";
  let follow: PipelineFollowUp = {};
  if (scope.kind === "pipeline") {
    const parsed = followUpSchema.safeParse(followUp);
    if (!parsed.success) return { ok: false, error: "Check the next action and its date." };
    follow = (parsed.data ?? {}) as PipelineFollowUp;
    const outcome = callOutcomes.find((o) => o.value === input.outcome)?.value;
    if (!outcome) return { ok: false, error: "Pick an outcome." };
    const problem = followUpProblem(outcome, follow, input.note, amsterdamDate());
    if (problem) return { ok: false, error: problem };
    const { data: contact } = await actor.db
      .from("contacts")
      .select("full_name, first_name, last_name, company:companies!contacts_company_id_fkey(id, next_action, next_action_date, pipeline_stage, lost_reason)")
      .eq("id", typeof input.contactId === "string" ? input.contactId : "")
      .maybeSingle();
    const company = contact?.company as { id: string; next_action: string | null; next_action_date: string | null; pipeline_stage: string | null; lost_reason: string | null } | null | undefined;
    if (!contact || !company) return { ok: false, error: "This contact is not found." };
    contactName = contact.full_name || [contact.first_name, contact.last_name].filter(Boolean).join(" ").trim();
    before = {
      companyId: company.id,
      nextAction: company.next_action,
      nextActionDate: company.next_action_date,
      stage: company.pipeline_stage,
      lostReason: company.lost_reason,
    };
  }
  const done = await recordCall(actor, input);
  if (!done.ok) return done;
  const warning =
    scope.kind === "pipeline" && done.companyId
      ? await applyFollowUp(actor, done.companyId, { ...done.input, note: done.input.note ?? null }, follow, contactName)
      : undefined;
  const row = done.companyId ? await reloadCompanyRow(actor.db, scope, actor.actorId, done.companyId) : null;
  return {
    ok: true,
    row,
    outcome: labelOf(callOutcomes, done.input.outcome),
    attempts: done.attempts,
    activityId: done.activityId,
    companyId: done.companyId,
    before,
    warning,
  };
}

export type SheetUndone = { ok: true; row: SheetCompanyRow | null; contactId: string } | { ok: false; error: string };

const beforeSchema = z.object({
  companyId: z.guid(),
  nextAction: z.string().max(500).nullable(),
  nextActionDate: z.iso.date().nullable(),
  stage: z.enum(["contact", "interested", "meeting_planned", "meeting_held", "vacancy_drafted", "agreed_paid", "profiles_sent", "candidate_interviews", "won", "lost", "parked"]).nullable(),
  lostReason: z.string().max(2000).nullable(),
});

/**
 * Puts the last call back (sales_undo_call); the contact is held for the person again.
 * On the Pipeline sheet the next action and stage of the company go back to before the call.
 */
export async function undoSheetCall(actor: CallActor, scope: SheetScope, activityId: string, before?: unknown): Promise<SheetUndone> {
  const undone = await revertCall(actor, activityId);
  if (!undone.ok) return undone;
  const { data } = await actor.db.from("contacts").select("company_id").eq("id", undone.contactId).maybeSingle();
  if (scope.kind === "pipeline") {
    const parsed = beforeSchema.safeParse(before);
    if (parsed.success && parsed.data.companyId === data?.company_id) {
      const b = parsed.data;
      const { error } = await actor.db
        .from("companies")
        .update({ next_action: b.nextAction, next_action_date: b.nextActionDate, pipeline_stage: b.stage, lost_reason: b.lostReason })
        .eq("id", b.companyId);
      if (error) console.error("undoSheetCall follow up", error.code, error.message);
    }
  }
  const row = data?.company_id ? await reloadCompanyRow(actor.db, scope, actor.actorId, data.company_id) : null;
  return { ok: true, row, contactId: undone.contactId };
}

/** A message sent outside the portal (WhatsApp, a mail from the own inbox). */
export type TouchChannel = "whatsapp" | "mail";

export type TouchLogged = { ok: true; row: SheetCompanyRow | null } | { ok: false; error: string };

const touchSchema = z.object({
  contactId: z.guid(),
  channel: z.enum(["whatsapp", "mail"]),
  note: z.string().trim().max(5000).nullish(),
});

/**
 * Logs that the team sent a WhatsApp or a mail to a contact (december 2026):
 * one contact moment in Activities, so the history is complete. Team only;
 * no call is counted and nothing else changes.
 */
export async function logSheetTouch(actor: CallActor, scope: SheetScope, input: unknown): Promise<TouchLogged> {
  if (actor.callerId) return { ok: false, error: "Only the team logs messages here." };
  const parsed = touchSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the message." };
  const { contactId, channel, note } = parsed.data;
  const { data: contact } = await actor.db.from("contacts").select("company_id").eq("id", contactId).maybeSingle();
  if (!contact?.company_id) return { ok: false, error: "This contact is not found." };
  const { error } = await actor.db.from("activities").insert({
    company_id: contact.company_id,
    contact_id: contactId,
    channel,
    type: "contact",
    direction: "outbound",
    outcome: "verstuurd",
    notes: note || null,
    source: "handmatig",
    created_by: actor.actorId,
  });
  if (error) {
    console.error("logSheetTouch", error.code, error.message);
    return {
      ok: false,
      error: channel === "whatsapp" && /channel/.test(error.message) ? "WhatsApp is not known in the database yet: run the newest migration first." : "The message was not logged. Please try again.",
    };
  }
  return { ok: true, row: await reloadCompanyRow(actor.db, scope, actor.actorId, contact.company_id) };
}

export type SheetReloaded = { ok: true; row: SheetCompanyRow | null } | { ok: false; error: string };

/** One company row again, after a contact was changed or added. */
export async function reloadSheetRow(actor: CallActor, scope: SheetScope, companyId: string): Promise<SheetReloaded> {
  if (!z.guid().safeParse(companyId).success) return { ok: false, error: "Unknown company." };
  if (!(await mayRead(actor, companyId))) return { ok: false, error: "Open a contact of this company first." };
  return { ok: true, row: await reloadCompanyRow(actor.db, scope, actor.actorId, companyId) };
}
