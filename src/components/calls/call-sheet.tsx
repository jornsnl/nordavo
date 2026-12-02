"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, ChevronRight, Columns3, Copy, ExternalLink, History, LoaderCircle, Mail, MessageCircle, Pencil, Phone, PhoneOff, UserPlus } from "lucide-react";
import { emptyPerson, initialOf, PersonForm, type ContactActions } from "@/components/calls/call-brief-sections";
import { OutcomeDialog, outcomeToneClasses } from "@/components/calls/outcome-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/field";
import { dismissToast, toast } from "@/components/ui/toaster";
import { formatDate, formatDateTime, todayIso } from "@/lib/format";
import { contactStatuses } from "@/lib/labels";
import { buildSalesBookingUrl, pickBookingLink, type BookingLink } from "@/lib/sales/booking";
import { BookingModal } from "@/components/calls/booking-modal";
import { callNumbers } from "@/lib/sales/call-brief";
import { needsFollowUp, type OutcomeFields } from "@/lib/sales/call-outcome";
import type { ClaimedContact, CompanyBefore, SheetHistory, SheetLogged, SheetReloaded, SheetUndone, TouchChannel, TouchLogged } from "@/lib/sales/call-sheet-actions";
import { matchesSheetFilter, sheetFiltersFor, sheetToTsv, type SheetCompanyRow, type SheetFilter, type SheetRow } from "@/lib/sales/call-sheet";
import type { CallInput, CallOptions, CallTimelineItem, StartedBooking } from "@/lib/sales/call-session";
import type { CallOutcome } from "@/lib/sales/database";
import { callOutcomes, labelOf, pipelineStages } from "@/lib/sales/labels";
import { comparePipelineRows, dueGroup, dueGroups, isCloseToMoney, type DueGroup, type PipelineFollowUp } from "@/lib/sales/pipeline-work";
import { dialHref, dialsInBrowser, phoneKey } from "@/lib/sales/telephony";
import { outcomeName } from "@/lib/sales/timeline";

/**
 * The call list as a spreadsheet you can work in (feedback Julius, 896704e2 and
 * f5d4375a): one row per company that folds out to its contacts, with the
 * last outcome, attempts, call back, last note and who called last. Every
 * contact has all the outcome buttons of the call screen, with the same
 * follow-up window (OutcomeDialog, as a side panel) and the same rules on the
 * server (sales_log_call). A row you open or call is held for you
 * (sales_claim_contact) like on the call screen, contacts can be changed and
 * added in the row, and the history folds out per row.
 * leadLinks: the team opens the lead page, callers do not.
 */

export type CallSheetActions = {
  claim: (contactId: string) => Promise<ClaimedContact>;
  release: (contactId: string) => Promise<void>;
  log: (input: CallInput, followUp?: PipelineFollowUp) => Promise<SheetLogged>;
  undo: (activityId: string, before?: CompanyBefore | null) => Promise<SheetUndone>;
  history: (companyId: string) => Promise<SheetHistory>;
  reload: (companyId: string) => Promise<SheetReloaded>;
  contacts: ContactActions;
  /** Meeting planned: the awaiting meeting, made before the calendar opens. */
  startBooking: (input: CallInput) => Promise<StartedBooking>;
  /** Log a WhatsApp or mail sent outside the portal (team only). */
  touch?: (input: { contactId: string; channel: TouchChannel; note: string | null }) => Promise<TouchLogged>;
};

/**
 * The columns of the sheet, in the reading order of the call (feedback Julius,
 * december 2026): who, the story so far, what to do now, and what you fill in.
 * The optional ones are off unless switched on with Columns (kept per browser).
 */
const sheetColumns = [
  { key: "company", label: "Company", fixed: true },
  { key: "phone", label: "Phone", fixed: true },
  { key: "stage", label: "Stage" },
  { key: "last_outcome", label: "Last outcome" },
  { key: "last_note", label: "Last note" },
  { key: "roles", label: "Open roles" },
  { key: "vacancies", label: "Vacancies" },
  { key: "next_action", label: "Next action" },
  { key: "opening_line", label: "Opening line" },
  { key: "links", label: "Links" },
  { key: "note", label: "Note", fixed: true },
  { key: "status", label: "Status" },
  { key: "attempts", label: "Attempts", optional: true },
  { key: "callback", label: "Call back", optional: true },
  { key: "last_by", label: "Last called by", optional: true },
  { key: "days_open", label: "Days open", optional: true },
] as const;

type SheetColumnKey = (typeof sheetColumns)[number]["key"];

const defaultHidden = new Set<SheetColumnKey>(sheetColumns.filter((c) => "optional" in c && c.optional).map((c) => c.key));

/** The columns switched off, kept per browser and per kind of sheet. */
function useHiddenColumns(kind: "list" | "pipeline") {
  const storageKey = `nordavo.call-sheet.hidden.${kind}`;
  const [hidden, setHidden] = useState<Set<SheetColumnKey>>(defaultHidden);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      // Read once after mounting: the server draws the default columns.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setHidden(new Set(JSON.parse(saved) as SheetColumnKey[]));
    } catch {
      // A broken or blocked storage keeps the default columns.
    }
  }, [storageKey]);
  function toggle(key: SheetColumnKey) {
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        window.localStorage.setItem(storageKey, JSON.stringify([...next]));
      } catch {
        // Not kept, still applied.
      }
      return next;
    });
  }
  return { hidden, toggle };
}

const dueTone: Record<DueGroup, string> = {
  overdue: "text-danger font-semibold",
  today: "text-amber-700 font-semibold",
  this_week: "text-brand-800",
  later: "text-muted",
  none: "text-muted",
};

/** How long Undo stays on the screen after saving a call (as on the call screen). */
const UNDO_MS = 10_000;
/** Rows drawn at once; more come with "Show more". */
const PAGE = 100;

type OutcomeButton = { value: CallOutcome; label: string; description: string | null };
type Dialog = { companyId: string; contactId: string; outcome: CallOutcome };

const stageLabel = (stage: string | null) => (stage ? labelOf(pipelineStages, stage as (typeof pipelineStages)[number]["value"]) : "");

const lastOutcomeTone = (o: string | null) =>
  o === "reached_interested" || o === "meeting_planned" ? "success" : o === "reached_not_interested" || o === "wrong_number" || o === "wrong_person" ? "danger" : "neutral";

export function CallSheet({
  rows: initialRows,
  dialTemplate,
  leadLinks,
  callHref,
  actions,
  outcomes,
  options,
  booking,
  kind = "list",
}: {
  rows: SheetCompanyRow[];
  dialTemplate: string | null;
  leadLinks: boolean;
  /** The call screen for this list, or null when the list has none (the Pipeline sheet). */
  callHref: string | null;
  /** "pipeline": the warm leads, grouped by when their next action is due, with the next action asked after every call. */
  kind?: "list" | "pipeline";
  actions: CallSheetActions;
  outcomes: OutcomeButton[];
  options: CallOptions;
  /** The Cal.com sales links for Meeting planned, or null when none is set. */
  booking: { links: BookingLink[]; callerId: string | null } | null;
}) {
  const [rows, setRows] = useState(initialRows);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<SheetFilter>("all");
  const [visible, setVisible] = useState(PAGE);
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  // A note typed in the row; it goes along with the next outcome of that company.
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // The agenda after Meeting planned: the meeting counts once the booking is in (the webhook completes it).
  const [agenda, setAgenda] = useState<{ url: string; title: string } | null>(null);
  const [saveError, setSaveError] = useState<string>();
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  // Contacts held for me, per company. The ref answers at once (inside handlers); the state draws.
  const heldRef = useRef<Record<string, string[]>>({});
  const [held, setHeld] = useState<Record<string, string[]>>({});
  const undoToast = useRef<number | null>(null);
  const today = todayIso();
  const pipeline = kind === "pipeline";
  const filters = sheetFiltersFor(kind);
  const { hidden, toggle: toggleColumn } = useHiddenColumns(kind);
  const [choosing, setChoosing] = useState(false);
  // Stage is only worth a column when some company has one.
  const hasStage = pipeline || rows.some((r) => r.stage);
  const visibleColumns = sheetColumns.filter((c) => !hidden.has(c.key) && (c.key !== "stage" || hasStage));
  const show = (key: SheetColumnKey) => visibleColumns.some((c) => c.key === key);

  // The history per company, loaded when it is first folded out.
  const [history, setHistory] = useState<Record<string, { items?: CallTimelineItem[]; error?: string; loading?: boolean }>>({});
  const [historyOpen, setHistoryOpen] = useState<Set<string>>(new Set());
  function loadHistory(companyId: string) {
    setHistory((h) => ({ ...h, [companyId]: { ...h[companyId], loading: true } }));
    void actions.history(companyId).then((r) => setHistory((h) => ({ ...h, [companyId]: r.ok ? { items: r.items } : { error: r.error } })));
  }
  function toggleHistory(companyId: string) {
    const next = new Set(historyOpen);
    if (next.has(companyId)) next.delete(companyId);
    else {
      next.add(companyId);
      if (!history[companyId]?.items) loadHistory(companyId);
    }
    setHistoryOpen(next);
  }

  function commitHeld(next: Record<string, string[]>) {
    heldRef.current = next;
    setHeld(next);
  }
  function addHeld(companyId: string, contactId: string) {
    const ids = heldRef.current[companyId] ?? [];
    if (!ids.includes(contactId)) commitHeld({ ...heldRef.current, [companyId]: [...ids, contactId] });
  }
  function dropHeld(companyId: string, contactId?: string) {
    const ids = heldRef.current[companyId] ?? [];
    commitHeld({ ...heldRef.current, [companyId]: contactId ? ids.filter((id) => id !== contactId) : [] });
  }

  // Let go of everything held when leaving the page (else it is free after 30 minutes).
  const releaseRef = useRef(actions.release);
  useEffect(() => {
    releaseRef.current = actions.release;
  }, [actions.release]);
  useEffect(() => {
    return () => {
      for (const ids of Object.values(heldRef.current)) for (const id of ids) void releaseRef.current(id);
    };
  }, []);

  /** Holds a contact for me; false (with the reason on the row) when somebody else has it. */
  async function hold(companyId: string, contactId: string): Promise<boolean> {
    if (heldRef.current[companyId]?.includes(contactId)) return true;
    const result = await actions.claim(contactId);
    if (!result.ok) {
      setRowError((e) => ({ ...e, [companyId]: result.error }));
      return false;
    }
    setRowError((e) => ({ ...e, [companyId]: "" }));
    addHeld(companyId, contactId);
    return true;
  }

  /** For changes to contacts: the company needs one held contact, no matter which. */
  async function holdAny(companyId: string, contactId: string): Promise<boolean> {
    if ((heldRef.current[companyId]?.length ?? 0) > 0) return true;
    return hold(companyId, contactId);
  }

  function replaceRow(row: SheetCompanyRow | null) {
    if (row) setRows((all) => all.map((r) => (r.companyId === row.companyId ? row : r)));
  }

  function toggle(row: SheetCompanyRow) {
    const next = new Set(open);
    if (next.has(row.companyId)) {
      next.delete(row.companyId);
      for (const id of heldRef.current[row.companyId] ?? []) void actions.release(id);
      dropHeld(row.companyId);
    } else {
      next.add(row.companyId);
      // Opening a row holds its first contact, like the call screen does.
      startTransition(async () => void (await hold(row.companyId, row.leadContactId)));
    }
    setOpen(next);
  }

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    // The Pipeline sheet stays in its groups after a call moved a next action.
    const ordered = pipeline ? [...rows].sort((a, b) => comparePipelineRows(a, b, today)) : rows;
    return ordered.filter(
      (r) =>
        matchesSheetFilter(r, filter, today) &&
        (!q ||
          [r.company, r.openingLine, r.roles.join(" "), r.lastNote, r.lastBy, ...r.contacts.flatMap((c) => [c.contact, c.title, c.email])].some((v) =>
            v?.toLowerCase().includes(q),
          )),
    );
  }, [rows, search, filter, today, pipeline]);
  const counts = useMemo(
    () => Object.fromEntries(filters.map((f) => [f.value, rows.filter((r) => matchesSheetFilter(r, f.value, today)).length])) as Record<SheetFilter, number>,
    [rows, today, filters],
  );

  const dialogRow = dialog ? rows.find((r) => r.companyId === dialog.companyId) : undefined;
  const dialogContact = dialogRow?.contacts.find((c) => c.contactId === dialog?.contactId);

  function afterSaved(result: Extract<SheetLogged, { ok: true }>, row: SheetCompanyRow, contact: SheetRow) {
    // The database let go of the contact with the outcome.
    dropHeld(row.companyId, contact.contactId);
    if (result.row) replaceRow(result.row);
    // A pipeline company that left the working stages (won, lost) leaves the sheet.
    else if (pipeline) setRows((all) => all.filter((r) => r.companyId !== row.companyId));
    setNotes((n) => ({ ...n, [row.companyId]: "" }));
    if (historyOpen.has(row.companyId)) loadHistory(row.companyId);
    else setHistory((h) => omit(h, row.companyId));
    if (undoToast.current !== null) dismissToast(undoToast.current);
    const activityId = result.activityId;
    const before = result.before ?? null;
    undoToast.current = toast(`Saved: ${result.outcome} (${contact.contact}, attempt ${result.attempts})`, {
      duration: UNDO_MS,
      action: activityId ? { label: "Undo", onClick: () => undo(activityId, row, before) } : undefined,
    });
    if (result.warning) toast(result.warning, { tone: "error", duration: 8000 });
  }

  function save(fields: OutcomeFields, followUp?: PipelineFollowUp) {
    if (!dialogRow || !dialogContact) return;
    const row = dialogRow;
    const contact = dialogContact;
    setSaveError(undefined);
    if (fields.outcome === "meeting_planned") {
      // Nothing is logged as a call yet: the meeting waits for its Cal.com booking.
      startTransition(async () => {
        if (!(await hold(row.companyId, contact.contactId))) {
          setSaveError("Someone else has this contact open. Try again in a few minutes.");
          return;
        }
        const started = await actions.startBooking({ ...fields, contactId: contact.contactId, note: fields.note?.trim() || null });
        if (!started.ok) {
          setSaveError(started.error);
          return;
        }
        setNotes((n) => ({ ...n, [row.companyId]: "" }));
        setDialog(null);
        if (started.booked) {
          toast("Meeting booked and saved.", { duration: UNDO_MS });
          const reloaded = await actions.reload(row.companyId);
          if (reloaded.ok && reloaded.row) replaceRow(reloaded.row);
          return;
        }
        const link = booking ? pickBookingLink(booking.links, fields.bookingLinkId) : null;
        if (!link) {
          toast("Meeting saved as awaiting booking. Book it in Cal.com: it counts once the booking is in.", { duration: 8000 });
          return;
        }
        setAgenda({
          title: `Agenda: ${contact.contact}`,
          url: buildSalesBookingUrl(
            link.url,
            {
              name: contact.contact,
              email: contact.email,
              company: row.company,
              role: row.roles.join(", ") || null,
              contactId: contact.contactId,
              companyId: row.companyId,
              callerId: booking?.callerId ?? null,
              meetingId: started.meetingId,
            },
            { companyField: link.companyField, roleField: link.roleField },
          ),
        });
      });
      return;
    }
    startTransition(async () => {
      if (!(await hold(row.companyId, contact.contactId))) {
        setSaveError("Someone else has this contact open. Try again in a few minutes.");
        return;
      }
      const result = await actions.log({ ...fields, contactId: contact.contactId, note: fields.note?.trim() || null }, pipeline ? followUp : undefined);
      if (!result.ok) {
        // Not saved: the window stays open and shows what is wrong.
        setSaveError(result.error);
        return;
      }
      setDialog(null);
      afterSaved(result, row, contact);
    });
  }

  function undo(activityId: string, row: SheetCompanyRow, before: CompanyBefore | null) {
    const companyId = row.companyId;
    startTransition(async () => {
      const result = await actions.undo(activityId, before);
      if (!result.ok) {
        toast(result.error, { tone: "error" });
        return;
      }
      // sales_undo_call holds the contact again.
      addHeld(companyId, result.contactId);
      // A company that left the sheet with the call comes back.
      if (result.row) setRows((all) => (all.some((r) => r.companyId === companyId) ? all.map((r) => (r.companyId === companyId ? result.row! : r)) : [...all, result.row!]));
      if (historyOpen.has(companyId)) loadHistory(companyId);
      toast("Undone: the call is open again.", { tone: "info", duration: 4000 });
    });
  }

  function press(row: SheetCompanyRow, contact: SheetRow, outcome: CallOutcome) {
    if (pending) return;
    setSaveError(undefined);
    const target: Dialog = { companyId: row.companyId, contactId: contact.contactId, outcome };
    // On the Pipeline sheet No answer also asks the next action (suggested: call again the next working day).
    if (needsFollowUp(outcome) || pipeline) {
      // Hold the contact now, so nobody else opens it while the window is filled in.
      startTransition(async () => {
        if (await hold(row.companyId, contact.contactId)) setDialog(target);
      });
      return;
    }
    // No answer saves at once, with the note typed in the row.
    startTransition(async () => {
      if (!(await hold(row.companyId, contact.contactId))) return;
      const result = await actions.log({ outcome, contactId: contact.contactId, note: notes[row.companyId]?.trim() || null });
      if (!result.ok) {
        setRowError((e) => ({ ...e, [row.companyId]: result.error }));
        return;
      }
      setRowError((e) => ({ ...e, [row.companyId]: "" }));
      afterSaved(result, row, contact);
    });
  }

  /** A WhatsApp or mail sent outside the portal: one line in the history, nothing else changes. */
  function logTouch(row: SheetCompanyRow, contact: SheetRow, channel: TouchChannel, note: string, done: () => void) {
    const touch = actions.touch;
    if (!touch) return;
    startTransition(async () => {
      const result = await touch({ contactId: contact.contactId, channel, note: note.trim() || null });
      if (!result.ok) {
        setRowError((e) => ({ ...e, [row.companyId]: result.error }));
        return;
      }
      setRowError((e) => ({ ...e, [row.companyId]: "" }));
      replaceRow(result.row);
      if (historyOpen.has(row.companyId)) loadHistory(row.companyId);
      else setHistory((h) => omit(h, row.companyId));
      toast(`Logged: ${channel === "whatsapp" ? "WhatsApp" : "mail"} to ${contact.contact}`, { duration: 4000 });
      done();
    });
  }

  // A change to a contact: the row is loaded again, so every column follows.
  function changeContact(row: SheetCompanyRow, contactId: string, change: () => Promise<{ ok: true } | { ok: false; error: string }>, done?: () => void) {
    startTransition(async () => {
      if (!(await holdAny(row.companyId, contactId))) return;
      const result = await change();
      if (!result.ok) {
        setRowError((e) => ({ ...e, [row.companyId]: result.error }));
        return;
      }
      setRowError((e) => ({ ...e, [row.companyId]: "" }));
      const fresh = await actions.reload(row.companyId);
      if (fresh.ok) replaceRow(fresh.row);
      done?.();
    });
  }


  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          aria-label="Search the call list"
          placeholder="Search company, contact, role, note"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setVisible(PAGE);
          }}
          className="h-9 min-w-48 flex-1 rounded-xl border border-border bg-white px-3 text-sm sm:max-w-80"
        />
        <Button
          size="sm"
          variant="secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(sheetToTsv(shown.flatMap((r) => r.contacts)));
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          <Copy aria-hidden="true" />
          {copied ? "Copied" : "Copy for Excel"}
        </Button>
        <span className="text-xs text-muted tabular-nums">
          {shown.length} of {rows.length} companies
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <div role="group" aria-label="Filter" className="flex flex-wrap gap-1.5">
          {filters.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={filter === f.value}
              onClick={() => {
                setFilter(f.value);
                setVisible(PAGE);
              }}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-medium ${
                filter === f.value ? "border-brand-700 bg-brand-700 text-white" : "border-border bg-white text-brand-800 hover:bg-brand-50"
              }`}
            >
              {f.label}
              <span className={`text-xs tabular-nums ${filter === f.value ? "text-white/80" : "text-muted"}`}>{counts[f.value]}</span>
            </button>
          ))}
        </div>
        <div className="relative ml-auto">
          <Button size="sm" variant="secondary" onClick={() => setChoosing((v) => !v)} aria-expanded={choosing}>
            <Columns3 aria-hidden="true" />
            Columns
          </Button>
          {choosing && (
            <div className="absolute right-0 z-20 mt-1 w-56 space-y-1 rounded-xl border border-border bg-white p-2 shadow-lg">
              {sheetColumns
                .filter((c) => !("fixed" in c && c.fixed) && (c.key !== "stage" || hasStage))
                .map((c) => (
                  <label key={c.key} className="flex min-h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm hover:bg-brand-50">
                    <input type="checkbox" className="size-4 accent-brand-600" checked={!hidden.has(c.key)} onChange={() => toggleColumn(c.key)} />
                    {c.label}
                  </label>
                ))}
            </div>
          )}
        </div>
      </div>

      <div className="max-h-[calc(100dvh-20rem)] min-h-80 overflow-auto rounded-2xl border border-border bg-card shadow-xs">
        <table className="w-max min-w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-surface text-left text-xs font-semibold tracking-wide text-brand-900 uppercase">
            <tr>
              {visibleColumns.map((c) => (
                <th key={c.key} scope="col" className="border-b border-border px-3 py-2 whitespace-nowrap">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={visibleColumns.length} className="px-3 py-8 text-center text-muted">
                  Nobody on this list matches.
                </td>
              </tr>
            )}
            {shown.slice(0, visible).map((r, index, page) => {
              const isOpen = open.has(r.companyId);
              const lead = r.contacts.find((c) => c.contactId === r.leadContactId) ?? r.contacts[0];
              const dial = lead ? callNumbers({ phone: lead.ownPhone, phoneWrong: lead.phoneWrong }, r.generalPhone, (n) => dialHref(n, dialTemplate)).dial : null;
              const group = dueGroup(r.nextActionDate, today);
              const groupStarts = pipeline && (index === 0 || dueGroup(page[index - 1].nextActionDate, today) !== group);
              const groupInfo = dueGroups.find((g) => g.value === group)!;
              return (
                <Fragment key={r.companyId}>
                  {groupStarts && (
                    <tr className="border-b border-border bg-surface/80">
                      <th colSpan={visibleColumns.length} scope="colgroup" className="px-3 py-1.5 text-left">
                        <span className="sticky left-3 inline-flex items-center gap-2 text-sm font-semibold text-brand-900">
                          <Badge tone={groupInfo.tone}>{groupInfo.label}</Badge>
                          <span className="text-xs font-normal text-muted">
                            {shown.filter((x) => dueGroup(x.nextActionDate, today) === group).length} companies
                          </span>
                        </span>
                      </th>
                    </tr>
                  )}
                  <tr className={`border-b border-border/70 align-top ${r.callable ? "" : "text-muted"} ${isOpen ? "bg-brand-50/40" : ""}`}>
                    <td className="max-w-64 px-3 py-2">
                      <div className="flex items-start gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggle(r)}
                          aria-expanded={isOpen}
                          aria-label={`${isOpen ? "Fold in" : "Fold out"} the contacts of ${r.company}`}
                          className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md text-brand-700 hover:bg-brand-50"
                        >
                          <ChevronRight className={`size-4 transition ${isOpen ? "rotate-90" : ""}`} aria-hidden="true" />
                        </button>
                        <div className="min-w-0">
                          {leadLinks ? (
                            <Link href={`/dashboard/leads/${r.companyId}`} className="font-medium text-brand-800 hover:underline">
                              {r.company}
                            </Link>
                          ) : (
                            <span className="font-medium text-ink">{r.company}</span>
                          )}
                          <span className="block text-xs text-muted">
                            {r.contacts.length} {r.contacts.length === 1 ? "contact" : "contacts"}
                            {(held[r.companyId]?.length ?? 0) > 0 && <span className="ml-1.5 font-medium text-emerald-700">Held for you</span>}
                          </span>
                          {r.redFlags.length > 0 && (
                            <span className="mt-0.5 flex items-center gap-1 text-xs text-danger" title={r.redFlags.join(" ")}>
                              <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                              <span className="line-clamp-2">{r.redFlags.join(" ")}</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {lead && dial ? (
                        <>
                          <a
                            href={dial.href}
                            {...(dialsInBrowser(dial.href) ? { target: "_blank", rel: "noreferrer" } : {})}
                            onClick={() => void hold(r.companyId, lead.contactId)}
                            className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline"
                          >
                            <Phone className="size-3.5" aria-hidden="true" />
                            {dial.number}
                          </a>
                          <span className="block text-xs text-muted">
                            {lead.contact}
                            {dial.kind === "general" ? ", general number" : ""}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-muted">
                          No number
                          {lead && <span className="block">{lead.contact}</span>}
                        </span>
                      )}
                    </td>
                    {show("stage") && (
                      <td className="px-3 py-2 text-xs whitespace-nowrap">
                        {r.stage ? <Badge tone={isCloseToMoney(r.stage) ? "success" : "brand"}>{stageLabel(r.stage)}</Badge> : null}
                      </td>
                    )}
                    {show("last_outcome") && (
                      <td className="px-3 py-2 text-xs whitespace-nowrap">
                        {r.lastOutcome ? (
                          <>
                            <Badge tone={lastOutcomeTone(r.lastOutcome)}>{outcomeName(r.lastOutcome)}</Badge>
                            {r.lastOutcomeAt && <span className="mt-0.5 block text-muted">{formatDate(r.lastOutcomeAt)}</span>}
                          </>
                        ) : (
                          <span className="text-muted">Not called</span>
                        )}
                      </td>
                    )}
                    {show("last_note") && (
                      <td className="max-w-64 px-3 py-2 text-xs whitespace-pre-line">
                        <span className="line-clamp-3">{r.lastNote ?? ""}</span>
                      </td>
                    )}
                    {show("roles") && <td className="max-w-64 px-3 py-2 text-xs">{r.roles.join(", ")}</td>}
                    {show("vacancies") && <td className="px-3 py-2 text-right tabular-nums">{r.vacancyCount}</td>}
                    {show("next_action") && (
                      <td className="max-w-64 px-3 py-2 text-xs">
                        {r.nextAction || r.nextActionDate ? (
                          <>
                            {r.nextActionDate && <span className={`block whitespace-nowrap ${dueTone[group]}`}>{formatDate(r.nextActionDate)}</span>}
                            {r.nextAction && <span className="line-clamp-2">{r.nextAction}</span>}
                          </>
                        ) : r.callbackAt ? (
                          <span className={`whitespace-nowrap ${dueTone[dueGroup(r.callbackAt, today)]}`}>Call back {formatDate(r.callbackAt)}</span>
                        ) : pipeline ? (
                          <span className="text-danger">None set</span>
                        ) : null}
                      </td>
                    )}
                    {show("opening_line") && <td className="max-w-80 px-3 py-2 text-xs whitespace-pre-line">{r.openingLine ?? ""}</td>}
                    {show("links") && (
                      <td className="max-w-56 px-3 py-2 text-xs">
                        <ul className="space-y-0.5">
                          {r.links.map((l) => (
                            <li key={`${l.label}-${l.url}`}>
                              <a href={l.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-600 hover:underline">
                                <span className="max-w-44 truncate">{l.label}</span>
                                <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                              </a>
                            </li>
                          ))}
                        </ul>
                      </td>
                    )}
                    <td className="min-w-52 px-3 py-2">
                      <Textarea
                        rows={1}
                        maxLength={5000}
                        aria-label={`Note for ${r.company}`}
                        placeholder="Note, saved with the next outcome"
                        value={notes[r.companyId] ?? ""}
                        onChange={(e) => setNotes((n) => ({ ...n, [r.companyId]: e.target.value }))}
                        className="min-h-9 text-xs"
                      />
                    </td>
                    {show("status") && (
                      <td className="px-3 py-2 text-xs whitespace-nowrap">{r.callable ? <Badge tone="success">Can call now</Badge> : <Badge>Not now</Badge>}</td>
                    )}
                    {show("attempts") && <td className="px-3 py-2 text-right tabular-nums">{r.attempts}</td>}
                    {show("callback") && (
                      <td className="px-3 py-2 text-xs whitespace-nowrap">{r.callbackAt ? formatDate(r.callbackAt) : null}</td>
                    )}
                    {show("last_by") && <td className="px-3 py-2 text-xs whitespace-nowrap">{r.lastBy ?? ""}</td>}
                    {show("days_open") && <td className="px-3 py-2 text-right tabular-nums">{r.daysOpen ?? ""}</td>}
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-border bg-brand-50/20">
                      <td colSpan={visibleColumns.length} className="p-0">
                        {/* Sticky to the left edge, so the contacts stay in view while the sheet scrolls sideways. */}
                        <div className="sticky left-0 w-[min(100%,72rem)] space-y-3 px-4 py-3">
                          <ContactsPanel
                            row={r}
                            dialTemplate={dialTemplate}
                            outcomes={outcomes}
                            pending={pending}
                            error={rowError[r.companyId]}
                            held={held[r.companyId]}
                            actions={actions.contacts}
                            onPress={(contact, outcome) => press(r, contact, outcome)}
                            onTouch={actions.touch ? (contact, channel, note, done) => logTouch(r, contact, channel, note, done) : undefined}
                            onHold={(contactId) => void hold(r.companyId, contactId)}
                            onChange={(contactId, change, done) => changeContact(r, contactId, change, done)}
                          />
                          <HistoryPanel
                            open={historyOpen.has(r.companyId)}
                            state={history[r.companyId]}
                            onToggle={() => toggleHistory(r.companyId)}
                          />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown.length > visible && (
        <div className="flex justify-center">
          <Button variant="secondary" size="sm" onClick={() => setVisible((v) => v + PAGE)}>
            Show more ({shown.length - visible} left)
          </Button>
        </div>
      )}
      <p className="text-xs text-muted">
        {callHref ? (
          <>
            Open a company to see its contacts and pick an outcome: the same windows and rules as the{" "}
            <Link href={callHref} className="font-medium text-brand-600 hover:underline">
              call screen
            </Link>
            .
          </>
        ) : (
          "Open a company to see its contacts and pick an outcome. After every outcome you set the next action of the company in the same window."
        )}{" "}
        A company you open or call is held for you, so nobody else calls it for 30 minutes.
      </p>

      <OutcomeDialog
        bookingLinks={booking?.links.map((l) => ({ id: l.id, label: l.label }))}
        outcome={dialog?.outcome ?? null}
        outcomeLabel={outcomes.find((o) => o.value === dialog?.outcome)?.label ?? labelOf(callOutcomes, dialog?.outcome ?? "no_answer")}
        contactName={dialogContact?.contact ?? ""}
        companyName={dialogRow?.company ?? ""}
        options={options}
        initialNote={dialogRow ? (notes[dialogRow.companyId] ?? "") : ""}
        placement="side"
        pipeline={pipeline && dialogRow ? { stage: dialogRow.stage } : undefined}
        pending={pending}
        error={saveError}
        onSave={save}
        onClose={() => setDialog(null)}
      />
      <BookingModal
        open={agenda !== null}
        url={agenda?.url ?? null}
        title={agenda?.title ?? "Agenda"}
        description="Book a time with them. The meeting counts once Cal.com confirms the booking; refresh the row after that."
        onClose={() => setAgenda(null)}
      />
    </div>
  );
}

function omit<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _removed, ...rest } = record;
  void _removed;
  return rest;
}

/** The contacts of one company, each with number, status, outcome buttons and the contact actions. */
function ContactsPanel({
  row,
  dialTemplate,
  outcomes,
  pending,
  error,
  held,
  actions,
  onPress,
  onHold,
  onChange,
  onTouch,
}: {
  row: SheetCompanyRow;
  dialTemplate: string | null;
  outcomes: OutcomeButton[];
  pending: boolean;
  error?: string;
  held?: string[];
  actions: ContactActions;
  onPress: (contact: SheetRow, outcome: CallOutcome) => void;
  onHold: (contactId: string) => void;
  onChange: (contactId: string, change: () => Promise<{ ok: true } | { ok: false; error: string }>, done?: () => void) => void;
  /** Log a WhatsApp or mail sent outside the portal; without it the buttons are not shown. */
  onTouch?: (contact: SheetRow, channel: TouchChannel, note: string, done: () => void) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // The message being logged: which contact and channel, with its note.
  const [touching, setTouching] = useState<{ contactId: string; channel: TouchChannel; note: string } | null>(null);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-brand-900">Contacts</h3>
        <Button size="sm" variant="secondary" onClick={() => setAdding((v) => !v)} aria-expanded={adding} disabled={pending}>
          <UserPlus aria-hidden="true" />
          Add contact
        </Button>
      </div>
      {error && (
        <p role="alert" className="rounded-lg bg-danger-bg px-3 py-1.5 text-sm text-danger">
          {error}
        </p>
      )}
      {adding && (
        <PersonForm
          idPrefix={`sheet-add-${row.companyId}`}
          initial={emptyPerson}
          submitLabel="Add contact"
          pending={pending}
          onCancel={() => setAdding(false)}
          onSubmit={(v) =>
            onChange(
              row.leadContactId,
              async () => {
                const r = await actions.add(row.companyId, v);
                return r.ok ? { ok: true } : r;
              },
              () => setAdding(false),
            )
          }
        />
      )}
      <ul className="space-y-2">
        {row.contacts.map((c) => {
          const { dial, generalDial } = callNumbers({ phone: c.ownPhone, phoneWrong: c.phoneWrong }, c.generalPhone, (n) => dialHref(n, dialTemplate));
          return (
            <li key={c.contactId} className="space-y-2 rounded-xl border border-border bg-white p-3">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                <div className="min-w-0">
                  <p className="font-medium text-ink">
                    {c.contact}
                    {c.title && <span className="font-normal text-muted"> · {c.title}</span>}
                  </p>
                  <p className="text-xs text-muted">
                    <Badge>{labelOf(contactStatuses, c.status)}</Badge>
                    {c.callable ? <span className="ml-1.5 font-medium text-emerald-700">Can call now</span> : <span className="ml-1.5">Not now</span>}
                    {held?.includes(c.contactId) && <span className="ml-1.5 font-medium text-emerald-700">Held for you</span>}
                    {c.email && <> · {c.email}</>}
                  </p>
                </div>
                <div className="text-right text-xs text-muted">
                  <p>
                    {c.attempts === 0 ? "Not called" : `${c.attempts} ${c.attempts === 1 ? "attempt" : "attempts"}`}
                    {c.lastAttemptAt ? `, last ${formatDateTime(c.lastAttemptAt)}` : ""}
                  </p>
                  {c.lastOutcome && <p>Last outcome: {outcomeName(c.lastOutcome)}</p>}
                  {c.callbackAt && <p>Call back {formatDate(c.callbackAt)}</p>}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-sm">
                {dial ? (
                  <a
                    href={dial.href}
                    {...(dialsInBrowser(dial.href) ? { target: "_blank", rel: "noreferrer" } : {})}
                    onClick={() => onHold(c.contactId)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-3 py-1.5 font-medium text-white hover:bg-brand-800"
                  >
                    <Phone className="size-4" aria-hidden="true" />
                    {dial.number}
                    <span className="text-xs font-normal text-brand-100/80">{dial.kind === "contact" ? "mobile" : "general"}</span>
                  </a>
                ) : (
                  <span className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-800">No number to call</span>
                )}
                {generalDial && (
                  <a
                    href={generalDial.href}
                    {...(dialsInBrowser(generalDial.href) ? { target: "_blank", rel: "noreferrer" } : {})}
                    onClick={() => onHold(c.contactId)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-brand-50"
                  >
                    <Phone className="size-3.5 text-brand-600" aria-hidden="true" />
                    {generalDial.number} <span className="text-muted">general</span>
                  </a>
                )}
                <Button size="sm" variant="ghost" onClick={() => setEditing(editing === c.contactId ? null : c.contactId)} aria-expanded={editing === c.contactId} disabled={pending}>
                  <Pencil aria-hidden="true" />
                  Edit
                </Button>
                {onTouch && c.ownPhone && phoneKey(c.ownPhone) && (
                  <a
                    href={`https://wa.me/${phoneKey(c.ownPhone)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-brand-50"
                  >
                    <MessageCircle className="size-3.5 text-emerald-700" aria-hidden="true" />
                    Open WhatsApp
                  </a>
                )}
                {onTouch &&
                  (["whatsapp", "mail"] as const).map((channel) => (
                    <Button
                      key={channel}
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      aria-expanded={touching?.contactId === c.contactId && touching.channel === channel}
                      onClick={() =>
                        setTouching((t) => (t?.contactId === c.contactId && t.channel === channel ? null : { contactId: c.contactId, channel, note: "" }))
                      }
                    >
                      {channel === "whatsapp" ? <MessageCircle aria-hidden="true" /> : <Mail aria-hidden="true" />}
                      {channel === "whatsapp" ? "WhatsApp sent" : "Mail sent"}
                    </Button>
                  ))}
                {c.ownPhone && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() =>
                      onChange(c.contactId, async () => {
                        const r = await actions.markPhone(c.contactId, !c.phoneWrong);
                        return r.ok ? { ok: true } : r;
                      })
                    }
                  >
                    <PhoneOff aria-hidden="true" />
                    {c.phoneWrong ? "Number is fine" : "Number is wrong"}
                  </Button>
                )}
              </div>
              {onTouch && touching?.contactId === c.contactId && (
                <form
                  className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-surface/60 p-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const t = touching;
                    onTouch(c, t.channel, t.note, () => setTouching(null));
                  }}
                >
                  <label className="min-w-60 flex-1 text-xs font-medium text-ink">
                    {touching.channel === "whatsapp" ? "What did you send on WhatsApp?" : "What did you mail?"} (optional)
                    <Textarea
                      rows={1}
                      maxLength={5000}
                      value={touching.note}
                      onChange={(e) => setTouching({ ...touching, note: e.target.value })}
                      className="mt-1 min-h-9 text-xs"
                      placeholder="For example: sent the profiles, asked for a call on Friday"
                    />
                  </label>
                  <Button size="sm" type="submit" disabled={pending}>
                    Log it
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setTouching(null)} disabled={pending}>
                    Cancel
                  </Button>
                </form>
              )}
              {c.phoneWrong && c.ownPhone && (
                <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
                  The mobile number {c.ownPhone} is marked as wrong, so the call button uses the general number.
                </p>
              )}
              {editing === c.contactId && (
                <PersonForm
                  idPrefix={`sheet-edit-${c.contactId}`}
                  initial={initialOf({
                    id: c.contactId,
                    name: c.contact,
                    firstName: c.firstName,
                    lastName: c.lastName,
                    title: c.title,
                    phone: c.ownPhone,
                    phoneWrong: c.phoneWrong,
                    email: c.email,
                  })}
                  submitLabel="Save contact"
                  pending={pending}
                  onCancel={() => setEditing(null)}
                  onSubmit={(v) =>
                    onChange(
                      c.contactId,
                      async () => {
                        const r = await actions.edit(c.contactId, v);
                        return r.ok ? { ok: true } : r;
                      },
                      () => setEditing(null),
                    )
                  }
                />
              )}

              <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Outcome for ${c.contact}`}>
                {outcomes.map((o) => {
                  const tone = callOutcomes.find((x) => x.value === o.value)?.tone ?? "neutral";
                  return (
                    <button
                      key={o.value}
                      type="button"
                      disabled={pending}
                      title={o.description ?? undefined}
                      onClick={() => onPress(c, o.value)}
                      className={`min-h-8 rounded-lg border px-2.5 py-1 text-xs font-semibold transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-60 ${outcomeToneClasses[tone]}`}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The contact moments of the company, folded out on demand. */
function HistoryPanel({
  open,
  state,
  onToggle,
}: {
  open: boolean;
  state?: { items?: CallTimelineItem[]; error?: string; loading?: boolean };
  onToggle: () => void;
}) {
  return (
    <div className="space-y-2">
      <button type="button" onClick={onToggle} aria-expanded={open} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-800 hover:underline">
        <History className="size-4" aria-hidden="true" />
        History
        <ChevronRight className={`size-4 transition ${open ? "rotate-90" : ""}`} aria-hidden="true" />
      </button>
      {open && (
        <div className="rounded-xl border border-border bg-white p-3">
          {state?.loading && !state.items ? (
            <p className="flex items-center gap-2 text-sm text-muted">
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              Loading the history
            </p>
          ) : state?.error ? (
            <p className="text-sm text-danger">{state.error}</p>
          ) : !state?.items || state.items.length === 0 ? (
            <p className="text-sm text-muted">Nothing yet: no call, mail or meeting is known.</p>
          ) : (
            <ol className="space-y-2">
              {state.items.map((item) => (
                <li key={item.id} className="rounded-lg border border-border px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="font-medium text-ink">{item.summary}</span>
                    <span className="text-xs text-muted">{formatDateTime(item.date)}</span>
                  </div>
                  {(item.contactName || item.who) && (
                    <p className="text-xs text-muted">{[item.contactName, item.who && `by ${item.who}`].filter(Boolean).join(" · ")}</p>
                  )}
                  {item.notes && <p className="mt-1 text-sm whitespace-pre-line text-ink/80">{item.notes}</p>}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
