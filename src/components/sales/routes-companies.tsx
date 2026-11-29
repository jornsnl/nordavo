"use client";

import { useState, useTransition } from "react";
import { Download, Minus, Plus } from "lucide-react";
import { addCompaniesAction, removeCompaniesAction } from "@/app/dashboard/routes/actions";
import { Button } from "@/components/ui/button";
import { routeLinkText, routeTakesCompanies, type RouteOverviewRow } from "@/lib/sales/routes";

// The companies of one route, in the open route panel: how many, a CSV of
// them with their contacts (for Excel or to send to Max), and for a route
// without a link that is not done a paste box to add or remove companies by
// domain, website or mail address. A linked route takes its companies from
// its campaign, sequence or call list.

type Outcome =
  | { kind: "added"; added: number; skipped: { name: string; reason: string }[]; notFound: string[] }
  | { kind: "removed"; removed: number; notInRoute: number; notFound: string[] };

export function RouteCompanies({ row, onChanged }: { row: RouteOverviewRow; onChanged: (row: RouteOverviewRow) => void }) {
  const [text, setText] = useState("");
  const [force, setForce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [pending, startTransition] = useTransition();
  const editable = routeTakesCompanies(row);
  const total = row.company_total ?? 0;

  function add() {
    setError(null);
    setOutcome(null);
    startTransition(async () => {
      const result = await addCompaniesAction(row.id, { text, force });
      if (!result.ok) return setError(result.error);
      setOutcome({ kind: "added", added: result.added, skipped: result.skipped, notFound: result.notFound });
      if (result.added > 0) setText("");
      if (result.row) onChanged(result.row);
    });
  }

  function remove() {
    setError(null);
    setOutcome(null);
    startTransition(async () => {
      const result = await removeCompaniesAction(row.id, { text });
      if (!result.ok) return setError(result.error);
      setOutcome({ kind: "removed", removed: result.removed, notInRoute: result.notInRoute, notFound: result.notFound });
      if (result.removed > 0) setText("");
      if (result.row) onChanged(result.row);
    });
  }

  return (
    <div className="space-y-2">
      <span className="text-xs font-semibold tracking-wide text-muted uppercase">Companies</span>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-ink">
          {row.counted_by_hand ? (
            <>
              {row.company_count ?? 0} {row.company_count === 1 ? "company" : "companies"}{" "}
              <span className="text-muted">(by hand: no companies in the portal yet)</span>
            </>
          ) : (
            <>
              <span className="font-semibold tabular-nums">{total}</span> {total === 1 ? "company" : "companies"}
              <span className="text-muted">{row.link_kind ? ` from the link (${routeLinkText(row)})` : " of its own"}</span>
            </>
          )}
        </span>
        {total > 0 && (
          <a
            href={`/dashboard/routes/${row.id}/export`}
            download
            className="inline-flex items-center gap-1.5 font-semibold text-brand-600 hover:text-brand-800 pointer-coarse:min-h-11"
          >
            <Download className="size-4" aria-hidden="true" />
            Download CSV
          </a>
        )}
      </div>
      {editable ? (
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="text-sm text-ink">Add companies</span>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              placeholder={"One per line: a domain, website or mail address\nacme.nl\nhttps://www.example.com\njan@bedrijf.nl"}
              className="w-full max-w-xl rounded-lg border border-border bg-white px-3 py-2 font-mono text-sm text-ink focus:border-brand-500 focus:outline-none"
            />
          </label>
          <label className="inline-flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} className="size-4 rounded border-border" />
            Also add occupied companies
            <span className="text-muted">(in another route, a campaign, a sequence or on a call list)</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={add} disabled={pending || text.trim() === ""}>
              <Plus aria-hidden="true" />
              {pending ? "Working" : "Add"}
            </Button>
            <Button size="sm" variant="secondary" onClick={remove} disabled={pending || text.trim() === ""}>
              <Minus aria-hidden="true" />
              Remove
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted">
          {row.finished_at
            ? "The route is done: its companies no longer change."
            : "The companies come from the link. Add or remove them in the campaign, sequence or call list."}
        </p>
      )}
      {error && (
        <p role="alert" className="max-w-xl rounded-xl border border-danger/20 bg-danger-bg px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      {outcome && <OutcomeText outcome={outcome} />}
    </div>
  );
}

function OutcomeText({ outcome }: { outcome: Outcome }) {
  return (
    <div className="max-w-xl space-y-1 text-sm" aria-live="polite">
      <p className="text-ink">
        {outcome.kind === "added"
          ? `${outcome.added} added${outcome.skipped.length ? `, ${outcome.skipped.length} skipped` : ""}.`
          : `${outcome.removed} removed${outcome.notInRoute ? `, ${outcome.notInRoute} were not in the route` : ""}.`}
        {outcome.notFound.length > 0 ? ` ${outcome.notFound.length} not found.` : ""}
      </p>
      {outcome.kind === "added" && outcome.skipped.length > 0 && (
        <ul className="list-inside list-disc text-muted">
          {outcome.skipped.map((s, i) => (
            <li key={`${s.name}:${i}`}>
              {s.name}: {s.reason}
            </li>
          ))}
        </ul>
      )}
      {outcome.notFound.length > 0 && (
        <p className="text-muted">
          Not found (use the domain of the company): <span className="font-mono text-xs">{outcome.notFound.join(", ")}</span>
        </p>
      )}
    </div>
  );
}
