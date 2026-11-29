import { test } from "node:test";
import assert from "node:assert/strict";
import {
  changesLink,
  linkPatch,
  linkValue,
  mergeRoute,
  newRouteSchema,
  nextActionOverdue,
  replyWaiting,
  routeLinkCount,
  routePatchSchema,
  routeRuleError,
  sortRoutes,
  visibleRoutes,
} from "@/lib/sales/routes";

// Running routes (deel B, and linked since 29 november 2026): standard order,
// the done filter, the fields, the link and the choice after the end.

const r = (name: string, status: string | null, ends_on: string | null) =>
  ({ name, status, ends_on }) as { name: string; status: "planned" | "running" | "paused" | "done" | null; ends_on: string | null };

test("running first, then planned, paused, no status, done; then the end date, empty last", () => {
  const rows = [
    r("Klaar", "done", "2026-01-01"),
    r("Gepland", "planned", null),
    r("Loopt later", "running", "2026-12-31"),
    r("Leeg", null, null),
    r("Loopt open", "running", null),
    r("Loopt eerst", "running", "2026-12-01"),
    r("Pauze", "paused", "2026-12-05"),
  ];
  assert.deepEqual(
    sortRoutes(rows).map((x) => x.name),
    ["Loopt eerst", "Loopt later", "Loopt open", "Gepland", "Pauze", "Leeg", "Klaar"],
  );
});

test("done routes hide by default and show with show done", () => {
  const rows = [r("A", "done", null), r("B", "running", null)];
  assert.deepEqual(visibleRoutes(rows, false).map((x) => x.name), ["B"]);
  assert.deepEqual(visibleRoutes(rows, true).map((x) => x.name), ["B", "A"]);
});

test("a route with only a name is valid; the other fields stay empty", () => {
  const parsed = newRouteSchema.parse({ name: "  Bellijst Noord50  " });
  assert.deepEqual(parsed, { name: "Bellijst Noord50" });
  assert.equal(newRouteSchema.safeParse({ name: "  " }).success, false);
});

test("an end date can be set and cleared again", () => {
  assert.deepEqual(routePatchSchema.parse({ ends_on: "2026-12-31" }), { ends_on: "2026-12-31" });
  assert.deepEqual(routePatchSchema.parse({ ends_on: null }), { ends_on: null });
  assert.equal(routePatchSchema.safeParse({ ends_on: "31-12-2026" }).success, false);
  assert.deepEqual(routePatchSchema.parse({ status_note: "  " }), { status_note: null });
  assert.equal(routePatchSchema.safeParse({ status: "bezig" }).success, false);
  assert.equal(routePatchSchema.safeParse({ company_count: -1 }).success, false);
});

const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";
const C = "00000000-0000-4000-8000-000000000003";

test("the notes: a long status note, a short next action with a date", () => {
  assert.deepEqual(routePatchSchema.parse({ status_note: "  Loopt goed  ", next_action: " Bellen ", next_action_on: "2026-12-01" }), {
    status_note: "Loopt goed",
    next_action: "Bellen",
    next_action_on: "2026-12-01",
  });
  assert.equal(routePatchSchema.safeParse({ status_note: "x".repeat(8000) }).success, true);
  assert.equal(routePatchSchema.safeParse({ status_note: "x".repeat(8001) }).success, false);
  assert.equal(routePatchSchema.safeParse({ next_action: "x".repeat(301) }).success, false);
  assert.equal(routePatchSchema.safeParse({ next_action_on: "1-12-2026" }).success, false);
  assert.deepEqual(routePatchSchema.parse({ next_action_on: null }), { next_action_on: null });
  // The old single note is gone.
  assert.equal("note" in routePatchSchema.parse({ note: "oud" }), false);
});

test("the link: ids or null, at most one", () => {
  assert.deepEqual(routePatchSchema.parse({ campaign_id: A }), { campaign_id: A });
  assert.deepEqual(routePatchSchema.parse({ campaign_id: null }), { campaign_id: null });
  assert.equal(routePatchSchema.safeParse({ view_id: "bellijst" }).success, false);
  assert.equal(routeLinkCount({ campaign_id: A }), 1);
  assert.equal(routeLinkCount({}), 0);
  assert.match(routeRuleError({ campaign_id: A, sequence_id: B }) ?? "", /at most one/);
  assert.equal(routeRuleError({ campaign_id: A, sequence_id: null }), null);
  // On the merged row: linking a sequence while the campaign stays is refused, clearing it is fine.
  const current = { id: C, campaign_id: A, sequence_id: null, view_id: null, after_end: "cooled_down" as const, next_route_id: null };
  assert.match(routeRuleError(mergeRoute(current, { sequence_id: B })) ?? "", /at most one/);
  assert.equal(routeRuleError(mergeRoute(current, { sequence_id: B, campaign_id: null })), null);
  // A route without a link stays possible.
  assert.equal(routeRuleError(mergeRoute(null, { name: "Excel bellen" } as never)), null);
});

test("changing the link is noticed (admin and Claude only)", () => {
  const current = { campaign_id: A, sequence_id: null, view_id: null };
  assert.equal(changesLink({ status_note: "x" }, current), false);
  assert.equal(changesLink({ campaign_id: A }, current), false);
  assert.equal(changesLink({ campaign_id: null }, current), true);
  assert.equal(changesLink({ view_id: B }, current), true);
  assert.equal(changesLink({ campaign_id: null, sequence_id: null, view_id: null }, { campaign_id: null, sequence_id: null, view_id: null }), false);
});

test("the link select: one value, the patch clears the others", () => {
  assert.equal(linkValue({ campaign_id: null, sequence_id: B, view_id: null }), `sequence:${B}`);
  assert.equal(linkValue({ campaign_id: null, sequence_id: null, view_id: null }), "");
  assert.deepEqual(linkPatch(`call_list:${C}`), { campaign_id: null, sequence_id: null, view_id: C });
  assert.deepEqual(linkPatch(""), { campaign_id: null, sequence_id: null, view_id: null });
  assert.equal(routeLinkCount(linkPatch(`campaign:${A}`)), 1);
});

test("after the end: cooled down by default, next route needs a route and not itself", () => {
  assert.equal(newRouteSchema.parse({ name: "R" }).after_end, undefined);
  assert.equal(mergeRoute(null, {}).after_end, "cooled_down");
  assert.equal(routePatchSchema.safeParse({ after_end: "later" }).success, false);
  for (const after_end of ["cooled_down", "free"] as const) assert.equal(routeRuleError({ after_end }), null);
  assert.equal(routeRuleError({ after_end: "next_route" }), "Pick the next route.");
  assert.equal(routeRuleError({ after_end: "next_route", next_route_id: B, id: A }), null);
  assert.equal(routeRuleError({ after_end: "next_route", next_route_id: A, id: A }), "A route cannot follow itself.");
  // Clearing the next route while next_route stays is refused on the merged row.
  const current = { id: A, after_end: "next_route" as const, next_route_id: B };
  assert.equal(routeRuleError(mergeRoute(current, { next_route_id: null })), "Pick the next route.");
  assert.equal(routeRuleError(mergeRoute(current, { after_end: "free", next_route_id: null })), null);
});

test("a next action with a date in the past is overdue, unless the route is done", () => {
  const today = "2026-11-29";
  assert.equal(nextActionOverdue({ next_action_on: "2026-11-28", status: "running" }, today), true);
  assert.equal(nextActionOverdue({ next_action_on: "2026-11-29", status: "running" }, today), false);
  assert.equal(nextActionOverdue({ next_action_on: null, status: "running" }, today), false);
  assert.equal(nextActionOverdue({ next_action_on: "2026-11-01", status: "done" }, today), false);
  // The effective status counts: a campaign that finished makes the route done.
  assert.equal(nextActionOverdue({ next_action_on: "2026-11-01", status: "running", effective_status: "done" }, today), false);
});

test("the order and the done filter use the effective status of a linked route", () => {
  const rows = [
    { ...r("Campagne klaar", "running", null), effective_status: "done" as const },
    { ...r("Campagne loopt", "planned", null), effective_status: "running" as const },
  ];
  assert.deepEqual(visibleRoutes(rows, false).map((x) => x.name), ["Campagne loopt"]);
  assert.deepEqual(sortRoutes(rows).map((x) => x.name), ["Campagne loopt", "Campagne klaar"]);
});

test("a reply waits for you until the company moved on", () => {
  const open = { pipeline_stage: null, lead_status: "in_sequence", bucket: "mail_campaign" };
  assert.equal(replyWaiting({ repliedAt: "2026-11-20" }, open), true);
  assert.equal(replyWaiting({ repliedAt: null }, open), false);
  assert.equal(replyWaiting({ repliedAt: "2026-11-20" }, { ...open, pipeline_stage: "interested" }), false);
  assert.equal(replyWaiting({ repliedAt: "2026-11-20" }, { ...open, lead_status: "nee_geen_interesse" }), false);
  assert.equal(replyWaiting({ repliedAt: "2026-11-20" }, { ...open, bucket: "parked" }), false);
});
