"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition, type FormEvent, type TextareaHTMLAttributes } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bot, ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { addRouteAction, deleteRouteAction, updateRouteAction } from "@/app/dashboard/routes/actions";
import { RouteCompanies } from "@/components/sales/routes-companies";
import { ProcessRouteButton, RouteFinishSummary } from "@/components/sales/routes-process";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { pickable, type ChoiceOption } from "@/lib/sales/choices";
import {
  NO_END_DATE,
  ROUTE_AFTER_END,
  ROUTE_PICKABLE_STATUSES,
  linkPatch,
  linkValue,
  nextActionOverdue,
  routeAfterEndHelp,
  routeAfterEndLabels,
  routeCanProcess,
  routeLinkText,
  routeStatusLabels,
  routeTypeLabel,
  sortRoutes,
  type RouteFields,
  type RouteOverviewRow,
  type RouteStatus,
} from "@/lib/sales/routes";

// Routes: everything that runs in outreach, one table edited in place (the
// one place: no tabs, every campaign and sequence gets its own route). Text,
// number and date cells save when you leave them, the selects at once. Each
// route has a type (Settings, Sales lists, Route types). A route linked to a
// campaign, sequence or call list (admins only) takes its companies and
// counts from the link and, for a campaign, its status, and links to its
// page; until members are registered for the link it shows a number by
// hand. Any other route has companies of its own (pasted in the open panel)
// or a number by hand.
// When a route ends it waits on To process; Mark as processed is the only
// way to Done. The arrow by the name opens the whole route at full width:
// the long notes, its companies and the processing. Rows Claude added or
// changed show a small mark; the page reloads its data when you come back to
// the tab, so a change through the MCP shows without a manual refresh.

type LinkOption = { id: string; name: string; detail: string | null };
export type RouteLinkOptions = { campaigns: LinkOption[]; sequences: LinkOption[]; callLists: LinkOption[] };

const cell =
  "w-full rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-sm text-ink hover:border-border focus:border-brand-500 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:hover:border-transparent";
const box = "w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink focus:border-brand-500 focus:outline-none";
const COLUMNS = 15;

const statusTone: Record<RouteStatus, "neutral" | "success" | "warning"> = {
  planned: "neutral",
  running: "success",
  paused: "neutral",
  to_process: "warning",
  done: "neutral",
};

export function RoutesTable({
  initialRows,
  linkOptions,
  routeTypes,
  canLink,
  today,
}: {
  initialRows: RouteOverviewRow[];
  linkOptions: RouteLinkOptions;
  /** The route types of Settings, Sales lists: built in and your own. */
  routeTypes: ChoiceOption[];
  /** Admins set the link; the database refuses others too. */
  canLink: boolean;
  /** Today in Amsterdam, YYYY-MM-DD: a next action before it is overdue. */
  today: string;
}) {
  const router = useRouter();
  const [rows, setRows] = useState(initialRows);
  const [showDone, setShowDone] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  // Routes processed here stay in view (with their summary) even when done ones are hidden.
  const [kept, setKept] = useState<Set<string>>(() => new Set());
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Bumped when the server brings rows that differ from what is on screen
  // (a change by Claude or a colleague), so the cells show the new values.
  // Our own saves come back the same and keep the focus where it is.
  const [version, setVersion] = useState(0);
  const [serverRows, setServerRows] = useState(initialRows);
  if (serverRows !== initialRows) {
    setServerRows(initialRows);
    if (!sameRows(rows, initialRows)) {
      setRows(initialRows);
      setVersion((v) => v + 1);
    }
  }

  // Back on the tab: pick up what Claude (or a colleague) changed meanwhile.
  useEffect(() => {
    const onFocus = () => router.refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [router]);

  const shown = useMemo(
    () => doneNewestFirst(sortRoutes(rows.filter((r) => showDone || r.effective_status !== "done" || kept.has(r.id)))),
    [rows, showDone, kept],
  );
  const doneCount = rows.filter((r) => r.effective_status === "done").length;
  const overdueCount = rows.filter((r) => nextActionOverdue(r, today)).length;
  const toProcessCount = rows.filter((r) => r.effective_status === "to_process").length;

  function replace(row: RouteOverviewRow) {
    setRows((prev) => prev.map((r) => (r.id === row.id ? row : r)));
  }

  function save(row: RouteOverviewRow, patch: Partial<RouteFields>) {
    const keys = Object.keys(patch) as (keyof RouteFields)[];
    if (keys.length === 0 || keys.every((k) => (row[k] ?? null) === (patch[k] ?? null))) return;
    setError(null);
    replace({ ...row, ...patch });
    startTransition(async () => {
      const result = await updateRouteAction(row.id, patch);
      if (result.ok && result.row) replace(result.row);
      else {
        replace(row);
        setError(result.ok ? null : result.error);
        setVersion((v) => v + 1);
      }
    });
  }

  function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await addRouteAction({ name });
      if (result.ok && result.row) {
        const row = result.row;
        setRows((prev) => [...prev, row]);
        setName("");
      } else setError(result.ok ? null : result.error);
    });
  }

  function remove(row: RouteOverviewRow) {
    if (!window.confirm(`Delete the route "${row.name}"?`)) return;
    setError(null);
    startTransition(async () => {
      const result = await deleteRouteAction(row.id);
      if (result.ok) setRows((prev) => prev.filter((r) => r.id !== row.id));
      else setError(result.error);
    });
  }

  function processed(row: RouteOverviewRow, fresh: RouteOverviewRow | undefined) {
    if (fresh) replace(fresh);
    else router.refresh();
    setKept((prev) => new Set(prev).add(row.id));
    // Open the panel, where the summary shows.
    setOpen((prev) => new Set(prev).add(row.id));
  }

  function toggle(id: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <form onSubmit={add} className="flex min-w-64 flex-1 items-center gap-2 sm:max-w-md">
          <label htmlFor="new-route" className="sr-only">
            Name of the new route
          </label>
          <input
            id="new-route"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="New route, for example Max: numbers Groningen"
            maxLength={200}
            className="h-9 w-full rounded-xl border border-border bg-white px-3 text-sm"
          />
          <Button size="sm" type="submit" disabled={pending || name.trim() === ""}>
            <Plus aria-hidden="true" />
            Add
          </Button>
        </form>
        <label className="inline-flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} className="size-4 rounded border-border" />
          Show done too{doneCount > 0 ? ` (${doneCount})` : ""}
        </label>
        {toProcessCount > 0 && <Badge tone="warning">{toProcessCount === 1 ? "1 route to process" : `${toProcessCount} routes to process`}</Badge>}
        {overdueCount > 0 && <Badge tone="danger">{overdueCount === 1 ? "1 next action overdue" : `${overdueCount} next actions overdue`}</Badge>}
        <span className="text-xs text-muted" aria-live="polite">
          {pending ? "Saving" : `${shown.length} routes`}
        </span>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-danger/20 bg-danger-bg px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-xs">
        <table className="w-full min-w-[172rem] table-fixed text-left text-sm">
          <colgroup>
            <col className="w-64" />
            <col className="w-44" />
            <col className="w-44" />
            <col className="w-40" />
            <col className="w-40" />
            <col className="w-64" />
            <col className="w-24" />
            <col className="w-20" />
            <col className="w-20" />
            <col className="w-24" />
            <col className="w-52" />
            <col className="w-[30rem]" />
            <col className="w-[32rem]" />
            <col className="w-44" />
            <col className="w-12" />
          </colgroup>
          <thead className="border-b border-border bg-surface/60 text-xs font-semibold tracking-wide text-muted uppercase">
            <tr>
              <th scope="col" className="sticky left-0 z-10 bg-surface px-3 py-3">Name</th>
              <th scope="col" className="px-3 py-3" title="Where the route runs: Settings, Sales lists, Route types">Type</th>
              <th scope="col" className="px-3 py-3">Status</th>
              <th scope="col" className="px-3 py-3">Started on</th>
              <th scope="col" className="px-3 py-3">Ends on</th>
              <th scope="col" className="px-3 py-3">Linked to</th>
              <th scope="col" className="px-3 py-3 text-right" title="Companies in the route">Leads</th>
              <th scope="col" className="px-3 py-3 text-right" title="Still running: queued or active">Running</th>
              <th scope="col" className="px-3 py-3 text-right" title="Companies that replied">Replies</th>
              <th scope="col" className="px-3 py-3 text-right" title="Replies that still wait for you: they block processing">Open replies</th>
              <th scope="col" className="px-3 py-3" title="What the companies without a reply get when you mark the route processed">After the end</th>
              <th scope="col" className="px-3 py-3">Status note</th>
              <th scope="col" className="px-3 py-3">Next action</th>
              <th scope="col" className="px-3 py-3">Who</th>
              <th scope="col" className="px-3 py-3"><span className="sr-only">Delete</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {shown.length === 0 && (
              <tr>
                <td colSpan={COLUMNS} className="px-4 py-8 text-left text-muted">
                  No routes. Add one above.
                </td>
              </tr>
            )}
            {shown.map((row) => (
              <Fragment key={`${row.id}:${version}`}>
                <RouteRow
                  row={row}
                  routes={rows}
                  linkOptions={linkOptions}
                  routeTypes={routeTypes}
                  canLink={canLink}
                  today={today}
                  expanded={open.has(row.id)}
                  onToggle={() => toggle(row.id)}
                  onSave={(patch) => save(row, patch)}
                  onDelete={() => remove(row)}
                  onProcessed={(fresh) => processed(row, fresh)}
                />
                {open.has(row.id) && (
                  <RouteDetails
                    row={row}
                    today={today}
                    onSave={(patch) => save(row, patch)}
                    onChanged={replace}
                    onProcessed={(fresh) => processed(row, fresh)}
                  />
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function sameRows(a: RouteOverviewRow[], b: RouteOverviewRow[]): boolean {
  if (a.length !== b.length) return false;
  const byId = new Map(a.map((r) => [r.id, r]));
  return b.every((r) => {
    const other = byId.get(r.id);
    return other !== undefined && JSON.stringify(other) === JSON.stringify(r);
  });
}

const text = (value: string) => (value.trim() === "" ? null : value.trim());

/** A textarea that grows with its text (up to maxRem, then it scrolls). */
function AutoTextarea({ maxRem, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { maxRem?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    const max = maxRem ? maxRem * 16 : Infinity;
    el.style.height = `${Math.min(el.scrollHeight + 2, max)}px`;
    el.style.overflowY = el.scrollHeight + 2 > max ? "auto" : "hidden";
  };
  useLayoutEffect(fit);
  return (
    <textarea
      ref={ref}
      {...props}
      onInput={(e) => {
        fit();
        props.onInput?.(e);
      }}
    />
  );
}

function RouteRow({
  row,
  routes,
  linkOptions,
  routeTypes,
  canLink,
  today,
  expanded,
  onToggle,
  onSave,
  onDelete,
  onProcessed,
}: {
  row: RouteOverviewRow;
  routes: RouteOverviewRow[];
  linkOptions: RouteLinkOptions;
  routeTypes: ChoiceOption[];
  canLink: boolean;
  today: string;
  expanded: boolean;
  onToggle: () => void;
  onSave: (patch: Partial<RouteFields>) => void;
  onDelete: () => void;
  onProcessed: (row: RouteOverviewRow | undefined) => void;
}) {
  const done = row.effective_status === "done";
  const overdue = nextActionOverdue(row, today);
  const openReplies = row.open_reply_count ?? 0;
  return (
    <tr className={`align-top ${done ? "text-muted" : ""}`}>
      <td className="sticky left-0 z-10 bg-card px-1 py-1">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-label={expanded ? `Close ${row.name}` : `Open ${row.name} at full width`}
            title={expanded ? "Close" : "Open the whole route"}
            className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink"
          >
            {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
          <input
            aria-label="Name"
            defaultValue={row.name}
            maxLength={200}
            required
            onBlur={(e) => {
              const value = e.target.value.trim();
              if (value === "") e.target.value = row.name;
              else onSave({ name: value });
            }}
            className={`${cell} font-medium`}
          />
          {(row.updated_source === "claude" || row.created_source === "claude") && (
            <span title={row.updated_source === "claude" ? "Last changed by Claude" : "Added by Claude"}>
              <Bot className="size-4 shrink-0 text-muted" aria-label="Claude" />
            </span>
          )}
        </div>
      </td>
      <td className="px-1 py-1">
        <TypeSelect row={row} options={routeTypes} onSave={onSave} />
      </td>
      <td className="px-1 py-1">
        <StatusCell row={row} onSave={onSave} onProcessed={onProcessed} />
      </td>
      <td className="px-1 py-1">
        <input
          type="date"
          aria-label="Started on"
          defaultValue={row.started_on ?? ""}
          onBlur={(e) => onSave({ started_on: e.target.value || null })}
          className={cell}
        />
      </td>
      <td className="px-1 py-1">
        <input
          type="date"
          aria-label="Ends on"
          title={row.ends_on ? undefined : NO_END_DATE}
          defaultValue={row.ends_on ?? ""}
          onBlur={(e) => onSave({ ends_on: e.target.value || null })}
          className={`${cell} ${row.ends_on ? "" : "text-muted"}`}
        />
        {!row.ends_on && <span className="block px-2 text-xs text-muted">{NO_END_DATE}</span>}
      </td>
      <td className="px-1 py-1">
        <LinkCell row={row} options={linkOptions} canLink={canLink} onSave={onSave} />
      </td>
      <td className="px-1 py-1 text-right tabular-nums">
        {row.counted_by_hand ? (
          <>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              aria-label="Number of companies, by hand"
              title={
                row.link_kind
                  ? "By hand: no members are registered for the link yet. The number from the link replaces it once they are."
                  : "By hand: this route has no link and no companies of its own yet. Add them in the open panel."
              }
              defaultValue={row.company_count ?? ""}
              onBlur={(e) => {
                const raw = e.target.value.trim();
                const value = raw === "" ? null : Number(raw);
                if (value !== null && (!Number.isInteger(value) || value < 0)) {
                  e.target.value = row.company_count?.toString() ?? "";
                  return;
                }
                onSave({ company_count: value });
              }}
              className={`${cell} text-right tabular-nums`}
            />
            <span className="block px-2 text-xs text-muted">by hand</span>
          </>
        ) : (
          <span className="block px-2 py-1.5" title={row.link_kind ? "From the link" : "Companies of its own"}>
            {row.company_total ?? row.lead_count ?? 0}
          </span>
        )}
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">
        {row.running_count !== null && !row.counted_by_hand ? row.running_count : <span className="text-muted">-</span>}
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">
        {row.counted_by_hand ? (
          <span className="text-muted">-</span>
        ) : (
          <span className={row.reply_count ? "font-semibold text-ink" : undefined}>{row.reply_count ?? 0}</span>
        )}
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">
        {openReplies > 0 ? (
          <span title="Replies that still wait for you: handle them before you process the route">
            <Badge tone="warning">{openReplies}</Badge>
          </span>
        ) : (
          <span className="text-muted">{row.counted_by_hand ? "-" : 0}</span>
        )}
      </td>
      <td className="px-1 py-1">
        <AfterEndCell row={row} routes={routes} onSave={onSave} />
      </td>
      <td className="px-1 py-1">
        <AutoTextarea
          key={row.status_note ?? ""}
          aria-label="Status note"
          placeholder="Stand van zaken"
          defaultValue={row.status_note ?? ""}
          maxLength={8000}
          rows={3}
          maxRem={16}
          onBlur={(e) => onSave({ status_note: text(e.target.value) })}
          className={`${cell} min-h-20 resize-y leading-snug`}
        />
      </td>
      <td className="px-1 py-1">
        <NextActionFields row={row} overdue={overdue} onSave={onSave} />
      </td>
      <td className="px-1 py-1">
        <input
          aria-label="Who"
          defaultValue={row.owner_text ?? ""}
          maxLength={200}
          onBlur={(e) => onSave({ owner_text: text(e.target.value) })}
          className={cell}
        />
      </td>
      <td className="px-1 py-1 text-right">
        <button
          type="button"
          onClick={onDelete}
          className="rounded-lg p-2 text-muted hover:bg-danger-bg hover:text-danger"
          aria-label={`Delete ${row.name}`}
        >
          <Trash2 className="size-4" />
        </button>
      </td>
    </tr>
  );
}

/** The route type: the list of Settings (hidden types only when this route has one). */
function TypeSelect({ row, options, onSave }: { row: RouteOverviewRow; options: ChoiceOption[]; onSave: (patch: Partial<RouteFields>) => void }) {
  const current = row.route_type ?? "";
  const shown = pickable(options, current);
  const known = current === "" || shown.some((o) => o.value === current);
  const description = options.find((o) => o.value === current)?.description ?? undefined;
  return (
    <select
      aria-label="Type"
      title={description}
      defaultValue={current}
      onChange={(e) => onSave({ route_type: e.target.value || null })}
      className={cell}
    >
      <option value="">None</option>
      {/* A type that was deleted in Settings stays readable on the route. */}
      {!known && <option value={current}>{routeTypeLabel(current, options)}</option>}
      {shown.map((o) => (
        <option key={o.value} value={o.value} title={o.description ?? undefined}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/**
 * Done and stopped routes show their status as a badge (done comes only from
 * processing); a campaign route follows the campaign; else a select. A route
 * on To process gets the prominent Mark as processed.
 */
function StatusCell({
  row,
  onSave,
  onProcessed,
}: {
  row: RouteOverviewRow;
  onSave: (patch: Partial<RouteFields>) => void;
  onProcessed: (row: RouteOverviewRow | undefined) => void;
}) {
  const status = row.effective_status;
  const stopped = status === "done" || (status === "to_process" && row.stopped_at !== null);
  const followsCampaign = !stopped && row.link_kind === "campaign";
  return (
    <div className="space-y-1.5">
      {stopped && status ? (
        <span className="block px-2 py-1.5">
          <Badge tone={statusTone[status]}>{routeStatusLabels[status]}</Badge>
          <span className="mt-0.5 block text-xs text-muted">
            {status === "done"
              ? `processed${row.finished_at ? ` on ${row.finished_at.slice(0, 10)}` : ""}`
              : `stopped${row.stopped_at ? ` on ${row.stopped_at.slice(0, 10)}` : ""}`}
          </span>
        </span>
      ) : followsCampaign ? (
        <span className="block px-2 py-1.5" title="Follows the status of the campaign">
          {status ? routeStatusLabels[status] : "None"}
          <span className="block text-xs text-muted">from the campaign</span>
        </span>
      ) : (
        <select
          aria-label="Status"
          defaultValue={row.status ?? ""}
          onChange={(e) => onSave({ status: (e.target.value || null) as RouteFields["status"] })}
          className={`${cell} ${status === "to_process" ? "font-semibold text-amber-800" : ""}`}
        >
          <option value="">None</option>
          {ROUTE_PICKABLE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {routeStatusLabels[s]}
            </option>
          ))}
        </select>
      )}
      {status === "to_process" && routeCanProcess(row) && (
        <div className="px-1">
          <ProcessRouteButton row={row} prominent onProcessed={(fresh) => onProcessed(fresh)} />
        </div>
      )}
    </div>
  );
}

function NextActionFields({
  row,
  overdue,
  onSave,
  wide = false,
}: {
  row: RouteOverviewRow;
  overdue: boolean;
  onSave: (patch: Partial<RouteFields>) => void;
  wide?: boolean;
}) {
  return (
    <div className={`flex items-start gap-1 rounded-lg ${overdue ? "bg-danger-bg ring-1 ring-danger/30" : ""}`}>
      <AutoTextarea
        key={row.next_action ?? ""}
        aria-label="Next action"
        placeholder="Next action"
        defaultValue={row.next_action ?? ""}
        maxLength={300}
        rows={wide ? 2 : 1}
        maxRem={10}
        onBlur={(e) => onSave({ next_action: text(e.target.value) })}
        className={`${wide ? box : cell} min-w-0 flex-1 resize-none leading-snug`}
      />
      <div className="w-36 shrink-0">
        <input
          key={row.next_action_on ?? ""}
          type="date"
          aria-label="Date of the next action"
          defaultValue={row.next_action_on ?? ""}
          onBlur={(e) => onSave({ next_action_on: e.target.value || null })}
          className={`${wide ? box : cell} ${overdue ? "font-semibold text-danger" : ""}`}
        />
        {overdue && <span className="block px-2 text-xs font-medium text-danger">Overdue</span>}
      </div>
    </div>
  );
}

function LinkCell({
  row,
  options,
  canLink,
  onSave,
}: {
  row: RouteOverviewRow;
  options: RouteLinkOptions;
  canLink: boolean;
  onSave: (patch: Partial<RouteFields>) => void;
}) {
  const label = routeLinkText(row);
  const href = routeLinkHref(row);
  if (!canLink) {
    return (
      <span className={`block px-2 py-1.5 ${label ? "" : "text-muted"}`} title={label ? undefined : "Only an admin links a route"}>
        {label && href ? (
          <Link href={href} className="font-medium text-brand-700 hover:text-brand-900 hover:underline">
            {label}
          </Link>
        ) : (
          (label ?? "None (by hand)")
        )}
        {row.link_status && <span className="block text-xs text-muted">{row.link_status}</span>}
      </span>
    );
  }
  const current = linkValue(row);
  const known =
    current === "" ||
    options.campaigns.some((o) => `campaign:${o.id}` === current) ||
    options.sequences.some((o) => `sequence:${o.id}` === current) ||
    options.callLists.some((o) => `call_list:${o.id}` === current);
  return (
    <>
      <select aria-label="Linked to" defaultValue={current} onChange={(e) => onSave(linkPatch(e.target.value))} className={cell}>
        <option value="">None (by hand)</option>
        {!known && <option value={current}>{label}</option>}
        {options.campaigns.length > 0 && (
          <optgroup label="Campaigns">
            {options.campaigns.map((o) => (
              <option key={o.id} value={`campaign:${o.id}`}>
                {o.name}
                {o.detail ? ` (${o.detail})` : ""}
              </option>
            ))}
          </optgroup>
        )}
        {options.sequences.length > 0 && (
          <optgroup label="Sequences">
            {options.sequences.map((o) => (
              <option key={o.id} value={`sequence:${o.id}`}>
                {o.name}
                {o.detail ? ` (${o.detail})` : ""}
              </option>
            ))}
          </optgroup>
        )}
        {options.callLists.length > 0 && (
          <optgroup label="Call lists">
            {options.callLists.map((o) => (
              <option key={o.id} value={`call_list:${o.id}`}>
                {o.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {(href || row.link_status) && (
        <span className="flex flex-wrap gap-x-2 px-2 text-xs text-muted">
          {href && (
            <Link href={href} className="font-semibold text-brand-600 hover:text-brand-800 hover:underline">
              {openLinkText(row)}
            </Link>
          )}
          {row.link_status && <span>{row.link_status}</span>}
        </span>
      )}
    </>
  );
}

function AfterEndCell({
  row,
  routes,
  onSave,
}: {
  row: RouteOverviewRow;
  routes: RouteOverviewRow[];
  onSave: (patch: Partial<RouteFields>) => void;
}) {
  // Picking Next route waits for the route before it saves.
  const [choice, setChoice] = useState(row.after_end);
  // Every other route that is not done; one without a link takes them as companies of its own.
  const others = routes.filter((r) => r.id !== row.id && r.effective_status !== "done");
  const done = row.finished_at !== null;
  return (
    <div className="space-y-1" title={`${routeAfterEndHelp[choice]}. Happens when you mark the route processed.`}>
      <select
        aria-label="After the end"
        value={choice}
        onChange={(e) => {
          const value = e.target.value as RouteFields["after_end"];
          setChoice(value);
          if (value !== "next_route") onSave({ after_end: value, next_route_id: null });
          else if (row.next_route_id) onSave({ after_end: value });
        }}
        disabled={done}
        className={cell}
      >
        {ROUTE_AFTER_END.map((a) => (
          <option key={a} value={a}>
            {routeAfterEndLabels[a]}
          </option>
        ))}
      </select>
      {choice === "next_route" && (
        <select
          aria-label="Next route"
          defaultValue={row.next_route_id ?? ""}
          onChange={(e) => e.target.value && onSave({ after_end: "next_route", next_route_id: e.target.value })}
          disabled={done}
          className={`${cell} ${row.next_route_id ? "" : "text-danger"}`}
        >
          <option value="" disabled>
            Pick the route
          </option>
          {row.next_route_id && !others.some((r) => r.id === row.next_route_id) && (
            <option value={row.next_route_id}>{row.next_route_name ?? "Unknown route"}</option>
          )}
          {others.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
              {r.link_kind ? "" : " (own companies)"}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/** The whole route at full width, under its row: the long notes, its companies and the processing. */
function RouteDetails({
  row,
  today,
  onSave,
  onChanged,
  onProcessed,
}: {
  row: RouteOverviewRow;
  today: string;
  onSave: (patch: Partial<RouteFields>) => void;
  onChanged: (row: RouteOverviewRow) => void;
  onProcessed: (row: RouteOverviewRow | undefined) => void;
}) {
  const result = row.finish_result;
  const linkText = routeLinkText(row);
  const linkHref = routeLinkHref(row);
  const status = row.effective_status;
  const openReplies = row.open_reply_count ?? 0;
  return (
    <tr className="bg-surface/40">
      <td colSpan={COLUMNS} className="px-0 py-0">
        <div className="sticky left-0 w-full max-w-[min(100vw_-_3rem,80rem)] space-y-4 px-4 py-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold text-ink">{row.name}</span>
            {status && <Badge tone={statusTone[status]}>{routeStatusLabels[status]}</Badge>}
            {linkText && linkHref ? (
              <Link href={linkHref} className="font-medium text-brand-700 hover:text-brand-900 hover:underline">
                {linkText}
              </Link>
            ) : (
              <span className="text-muted">{linkText ?? "No link: its own companies, or a number by hand"}</span>
            )}
            {!row.counted_by_hand && (
              <span className="text-muted">
                · {row.company_total} {row.company_total === 1 ? "company" : "companies"}
                {row.running_count !== null ? `, ${row.running_count} running` : ""}, {row.reply_count ?? 0} replied
              </span>
            )}
            {row.counted_by_hand && row.link_kind && (
              <span className="text-muted">· {row.company_count ?? 0} by hand: no members registered for the link yet</span>
            )}
            {openReplies > 0 && <Badge tone="warning">{openReplies === 1 ? "1 open reply" : `${openReplies} open replies`}</Badge>}
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-semibold tracking-wide text-muted uppercase">Status note (stand van zaken)</span>
            <AutoTextarea
              key={row.status_note ?? ""}
              defaultValue={row.status_note ?? ""}
              maxLength={8000}
              rows={8}
              onBlur={(e) => onSave({ status_note: text(e.target.value) })}
              className={`${box} min-h-40 resize-y leading-relaxed`}
            />
          </label>
          <div className="space-y-1">
            <span className="text-xs font-semibold tracking-wide text-muted uppercase">Next action and date</span>
            <NextActionFields row={row} overdue={nextActionOverdue(row, today)} onSave={onSave} wide />
          </div>
          <RouteCompanies row={row} onChanged={onChanged} />
          <div className="space-y-2">
            <span className="text-xs font-semibold tracking-wide text-muted uppercase">Processing</span>
            {routeCanProcess(row) ? (
              <>
                <p className="max-w-3xl text-sm text-muted">
                  {status === "to_process"
                    ? "The outreach stopped. Handle the whole batch, then mark the route as processed."
                    : "When the route ends it waits on To process; nothing moves by itself."}{" "}
                  Then the companies without a reply get{" "}
                  <span className="font-medium text-ink">{routeAfterEndLabels[row.after_end]}</span>
                  {row.after_end === "next_route" && row.next_route_name ? ` (${row.next_route_name})` : ""}:{" "}
                  {routeAfterEndHelp[row.after_end].toLowerCase()}. Companies with a reply stay where they are.
                </p>
                <ProcessRouteButton row={row} prominent={status === "to_process"} onProcessed={onProcessed} />
              </>
            ) : (
              <p className="text-sm text-muted">Processed: the route is done.</p>
            )}
            {result && <RouteFinishSummary result={result} />}
          </div>
        </div>
      </td>
    </tr>
  );
}

/** Where the link of a route opens: the campaign, the sequence, or the call list in the contacts table. */
function routeLinkHref(row: Pick<RouteOverviewRow, "campaign_id" | "sequence_id" | "view_id">): string | null {
  if (row.campaign_id) return `/dashboard/sequences/campaigns/${row.campaign_id}`;
  if (row.sequence_id) return `/dashboard/sequences/${row.sequence_id}`;
  if (row.view_id) return `/dashboard/contacts?view=${row.view_id}`;
  return null;
}

function openLinkText(row: Pick<RouteOverviewRow, "campaign_id" | "sequence_id">): string {
  if (row.campaign_id) return "Open the campaign";
  if (row.sequence_id) return "Open the sequence";
  return "Open the call list";
}

/**
 * Done routes (old finished campaigns and sequences become done routes too)
 * last, the most recently processed first; the rest keeps the order of
 * sortRoutes.
 */
function doneNewestFirst(rows: RouteOverviewRow[]): RouteOverviewRow[] {
  const open = rows.filter((r) => r.effective_status !== "done");
  const done = rows
    .filter((r) => r.effective_status === "done")
    .sort((a, b) => (b.finished_at ?? b.ends_on ?? "").localeCompare(a.finished_at ?? a.ends_on ?? ""));
  return [...open, ...done];
}
