"use client";

import { useState, useTransition } from "react";
import { CheckCheck } from "lucide-react";
import { processRouteAction } from "@/app/dashboard/routes/actions";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { routeAfterEndHelp, routeAfterEndLabels, type RouteFinishResult, type RouteOverviewRow } from "@/lib/sales/routes";
import type { ProcessRouteResult } from "@/lib/sales/routes-database";

// The processing step (30 november 2026): when a route ends nothing moves by
// itself. Only when a person marks it processed do the companies without a
// reply get what After the end says, and the route is done. Replies that
// still wait block it; "Process anyway" goes on regardless (p_force).

export function ProcessRouteButton({
  row,
  prominent,
  onProcessed,
}: {
  row: RouteOverviewRow;
  /** The route waits to be processed: a primary button instead of a quiet one. */
  prominent: boolean;
  onProcessed: (row: RouteOverviewRow | undefined, result: ProcessRouteResult) => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openReplies, setOpenReplies] = useState(false);
  const [pending, startTransition] = useTransition();

  function close() {
    setOpen(false);
    setError(null);
    setOpenReplies(false);
  }

  function run(force: boolean) {
    setError(null);
    startTransition(async () => {
      const result = await processRouteAction(row.id, force);
      if (result.ok) {
        close();
        onProcessed(result.row, result.result);
      } else {
        setError(result.error);
        setOpenReplies(result.openReplies === true);
      }
    });
  }

  const waiting = row.open_reply_count ?? 0;
  const next = row.after_end === "next_route" ? (row.next_route_name ?? "the next route") : null;
  return (
    <>
      <Button size="sm" variant={prominent ? "primary" : "secondary"} onClick={() => setOpen(true)}>
        <CheckCheck aria-hidden="true" />
        Mark as processed
      </Button>
      <Modal open={open} onClose={close} title={`Mark ${row.name} as processed?`} description="Do this when the whole batch is handled.">
        <div className="space-y-4 text-sm">
          <p className="text-ink">
            The companies without a reply get <span className="font-semibold">{routeAfterEndLabels[row.after_end]}</span>
            {next ? ` (${next})` : ""}: {routeAfterEndHelp[row.after_end].toLowerCase()}.
          </p>
          <p className="text-muted">
            Companies with a reply stay where they are; replies are yours to follow up. The outreach for this route stops, and the route
            becomes done. This cannot be undone. To choose something else, change After the end first.
          </p>
          {waiting > 0 && !error && (
            <p className="rounded-xl border border-amber-600/20 bg-amber-50 px-3 py-2 text-amber-800">
              {waiting === 1 ? "1 reply still waits" : `${waiting} replies still wait`} for you in this route.
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-xl border border-danger/20 bg-danger-bg px-3 py-2 text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={close} disabled={pending}>
              Cancel
            </Button>
            {openReplies ? (
              <Button variant="danger" onClick={() => run(true)} disabled={pending}>
                {pending ? "Processing" : "Process anyway"}
              </Button>
            ) : (
              <Button onClick={() => run(false)} disabled={pending}>
                {pending ? "Processing" : "Mark as processed"}
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}

/** What processing (or the old end of a linked route) did, from finish_result. */
export function RouteFinishSummary({ result }: { result: RouteFinishResult }) {
  const parts = [
    `${result.moved} moved on`,
    `${result.cooled_down} cooled down`,
    `${result.freed} free`,
    ...(result.left !== undefined ? [`${result.left} left as they are`] : []),
    `${result.skipped.length} skipped`,
  ];
  return (
    <div className="space-y-1 text-sm">
      <p className="text-ink">
        Processed on {result.finished_on}: {parts.join(", ")}.
        {result.forced && result.open_replies ? ` Processed anyway, with ${result.open_replies} open ${result.open_replies === 1 ? "reply" : "replies"}.` : ""}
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
  );
}
