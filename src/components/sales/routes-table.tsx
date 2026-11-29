"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition, type FormEvent, type TextareaHTMLAttributes } from "react";
import { useRouter } from "next/navigation";
import { Bot, ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { addRouteAction, deleteRouteAction, updateRouteAction } from "@/app/dashboard/routes/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  NO_END_DATE,
  ROUTE_AFTER_END,
  ROUTE_CHANNELS,
  ROUTE_STATUSES,
  linkPatch,
  linkValue,
  nextActionOverdue,
  routeAfterEndHelp,
  routeAfterEndLabels,
  routeChannelLabels,
  routeLinkText,
  routeStatusLabels,
  visibleRoutes,
  type RouteFields,
  type RouteOverviewRow,
} from "@/lib/sales/routes";

// Running routes: one table, edited in place. Text, number and date cells
// save when you leave them, the selects at once. A route linked to a
// campaign, sequence or call list (admins only) shows the counts of the link
// and, for a campaign, its status; a route without a link is kept by hand.
// The arrow by the name opens the whole route at full width, for reading and
// writing the long notes. Rows Claude added or changed show a small mark; the
// page reloads its data when you come back to the tab, so a change through
// the MCP shows without a manual refresh.

type LinkOption = { id: string; name: string; detail: string | null };
export type RouteLinkOptions = { campaigns: LinkOption[]; sequences: LinkOption[]; callLists: LinkOption[] };

const cell =
  "w-full rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-sm text-ink hover:border-border focus:border-brand-500 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:hover:border-transparent";
const box = "w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink focus:border-brand-500 focus:outline-none";
const COLUMNS = 14;

export function RoutesTable({
  initialRows,
  linkOptions,
  canLink,
  today,
}: {
  initialRows: RouteOverviewRow[];
  linkOptions: RouteLinkOptions;
  /** Admins set the link; the database refuses others too. */
  canLink: boolean;
  /** Today in Amsterdam, YYYY-MM-DD: a next action before it is overdue. */
  today: string;
}) {
  const router = useRouter();
  const [rows, setRows] = useState(initialRows);
  const [showDone, setShowDone] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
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

  const shown = useMemo(() => visibleRoutes(rows, showDone), [rows, showDone]);
  const doneCount = rows.filter((r) => r.effective_status === "done").length;
  const overdueCount = rows.filter((r) => nextActionOverdue(r, today)).length;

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
            placeholder="New route, for example Bellijst Noord50"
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
        <table className="w-full min-w-[164rem] table-fixed text-left text-sm">
          <colgroup>
            <col className="w-64" />
            <col className="w-32" />
            <col className="w-36" />
            <col className="w-40" />
            <col className="w-40" />
            <col className="w-64" />
            <col className="w-20" />
            <col className="w-20" />
            <col className="w-20" />
            <col className="w-52" />
            <col className="w-[30rem]" />
            <col className="w-[32rem]" />
            <col className="w-44" />
            <col className="w-12" />
          </colgroup>
          <thead className="border-b border-border bg-surface/60 text-xs font-semibold tracking-wide text-muted uppercase">
            <tr>
              <th scope="col" className="sticky left-0 z-10 bg-surface px-3 py-3">Name</th>
              <th scope="col" className="px-3 py-3">Channel</th>
              <th scope="col" className="px-3 py-3">Status</th>
              <th scope="col" className="px-3 py-3">Started on</th>
              <th scope="col" className="px-3 py-3">Ends on</th>
              <th scope="col" className="px-3 py-3">Linked to</th>
              <th scope="col" className="px-3 py-3 text-right" title="Companies in the route">Leads</th>
              <th scope="col" className="px-3 py-3 text-right" title="Still running: queued or active">Running</th>
              <th scope="col" className="px-3 py-3 text-right" title="Companies that replied">Replies</th>
              <th scope="col" className="px-3 py-3" title="What leads without a reply get when a linked route ends">After the end</th>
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
                  No running routes. Add one above.
                </td>
              </tr>
            )}
            {shown.map((row) => (
              <Fragment key={`${row.id}:${version}`}>
                <RouteRow
                  row={row}
                  routes={rows}
                  linkOptions={linkOptions}
                  canLink={canLink}
                  today={today}
                  expanded={open.has(row.id)}
                  onToggle={() => toggle(row.id)}
                  onSave={(patch) => save(row, patch)}
                  onDelete={() => remove(row)}
                />
                {open.has(row.id) && <RouteDetails row={row} today={today} onSave={(patch) => save(row, patch)} />}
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
  canLink,
  today,
  expanded,
  onToggle,
  onSave,
  onDelete,
}: {
  row: RouteOverviewRow;
  routes: RouteOverviewRow[];
  linkOptions: RouteLinkOptions;
  canLink: boolean;
  today: string;
  expanded: boolean;
  onToggle: () => void;
  onSave: (patch: Partial<RouteFields>) => void;
  onDelete: () => void;
}) {
  const done = row.effective_status === "done";
  const linked = row.link_kind !== null;
  const overdue = nextActionOverdue(row, today);
  const statusFollows = row.link_kind === "campaign" || row.finished_at !== null;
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
        <select
          aria-label="Channel"
          defaultValue={row.channel ?? ""}
          onChange={(e) => onSave({ channel: (e.target.value || null) as RouteFields["channel"] })}
          className={cell}
        >
          <option value="">None</option>
          {ROUTE_CHANNELS.map((c) => (
            <option key={c} value={c}>
              {routeChannelLabels[c]}
            </option>
          ))}
        </select>
      </td>
      <td className="px-1 py-1">
        {statusFollows ? (
          <span
            className="block px-2 py-1.5"
            title={row.finished_at ? "Ended by the daily run" : "Follows the status of the campaign"}
          >
            {row.effective_status ? routeStatusLabels[row.effective_status] : "None"}
            <span className="block text-xs text-muted">{row.finished_at ? "ended" : "from the campaign"}</span>
          </span>
        ) : (
          <select
            aria-label="Status"
            defaultValue={row.status ?? ""}
            onChange={(e) => onSave({ status: (e.target.value || null) as RouteFields["status"] })}
            className={cell}
          >
            <option value="">None</option>
            {ROUTE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {routeStatusLabels[s]}
              </option>
            ))}
          </select>
        )}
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
        {linked ? (
          <span className="block px-2 py-1.5" title="From the link">
            {row.lead_count ?? 0}
          </span>
        ) : (
          <input
            type="number"
            inputMode="numeric"
            min={0}
            aria-label="Number of companies"
            title="By hand: this route has no link"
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
        )}
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">{linked ? (row.running_count ?? 0) : <span className="text-muted">-</span>}</td>
      <td className="px-3 py-2.5 text-right tabular-nums">
        {linked ? (
          <span className={row.reply_count ? "font-semibold text-ink" : undefined} title={row.reply_count ? "Replied, waiting for you" : undefined}>
            {row.reply_count ?? 0}
          </span>
        ) : (
          <span className="text-muted">-</span>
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
  if (!canLink) {
    return (
      <span className={`block px-2 py-1.5 ${label ? "" : "text-muted"}`} title={label ? undefined : "Only an admin links a route"}>
        {label ?? "None (by hand)"}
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
      {row.link_status && <span className="block px-2 text-xs text-muted">{row.link_status}</span>}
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
  const others = routes.filter((r) => r.id !== row.id && r.effective_status !== "done");
  const linked = row.link_kind !== null;
  return (
    <div className="space-y-1" title={linked ? routeAfterEndHelp[choice] : "Only a linked route ends by itself; this one is kept by hand"}>
      <select
        aria-label="After the end"
        value={choice}
        onChange={(e) => {
          const value = e.target.value as RouteFields["after_end"];
          setChoice(value);
          if (value !== "next_route") onSave({ after_end: value, next_route_id: null });
          else if (row.next_route_id) onSave({ after_end: value });
        }}
        className={`${cell} ${linked ? "" : "text-muted"}`}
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
              {r.link_kind ? "" : " (no link)"}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/** The whole route at full width, under its row: the long notes and what happened at the end. */
function RouteDetails({
  row,
  today,
  onSave,
}: {
  row: RouteOverviewRow;
  today: string;
  onSave: (patch: Partial<RouteFields>) => void;
}) {
  const result = row.finish_result;
  const linkText = routeLinkText(row);
  return (
    <tr className="bg-surface/40">
      <td colSpan={COLUMNS} className="px-0 py-0">
        <div className="sticky left-0 w-full max-w-[min(100vw_-_3rem,80rem)] space-y-4 px-4 py-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold text-ink">{row.name}</span>
            {row.effective_status && <Badge tone={row.effective_status === "running" ? "success" : "neutral"}>{routeStatusLabels[row.effective_status]}</Badge>}
            <span className="text-muted">{linkText ?? "No link: kept by hand, the end date does nothing"}</span>
            {row.link_kind && (
              <span className="text-muted">
                · {row.lead_count ?? 0} leads, {row.running_count ?? 0} running, {row.reply_count ?? 0} replied
              </span>
            )}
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
          {row.link_kind && (
            <p className="text-sm text-muted">
              After the end: <span className="font-medium text-ink">{routeAfterEndLabels[row.after_end]}</span>
              {row.after_end === "next_route" && row.next_route_name ? ` (${row.next_route_name})` : ""}. {routeAfterEndHelp[row.after_end]}.
              Leads with a reply stay where they are; replies are yours to follow up.
            </p>
          )}
          {result && (
            <div className="space-y-1 text-sm">
              <p className="text-ink">
                Ended on {result.finished_on}: {result.moved} moved on, {result.cooled_down} cooled down, {result.freed} free,{" "}
                {result.skipped.length} left where they were.
              </p>
              {result.fallbacks.length > 0 && (
                <ul className="list-inside list-disc text-muted">
                  {result.fallbacks.map((f) => (
                    <li key={f.company_id}>
                      {f.name}: cooled down, the next route was not possible ({f.reason})
                    </li>
                  ))}
                </ul>
              )}
              {result.skipped.length > 0 && (
                <ul className="list-inside list-disc text-muted">
                  {result.skipped.map((s) => (
                    <li key={s.company_id}>
                      {s.name}: left as it was ({s.reason})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </td>
    </tr>
  );
}
