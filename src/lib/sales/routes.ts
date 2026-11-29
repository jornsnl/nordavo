// Running routes: the outreach that runs now. Pure, safe for client
// components: the page, the server actions, the MCP tools and the tests share
// these rules.
//
// Deel B (27 november 2026, 20261127010000_sales_routes.sql) made a hand kept
// table. Since 29 november 2026 (20261129020000_sales_routes_linked.sql) a
// route can be linked to exactly one campaign (Instantly or Seleqt), portal
// sequence or call list. A linked route takes its counts from the link, a
// campaign route follows the campaign status, and when it ends (ends_on passed
// or the campaign finished) its leads without a reply get the choice of
// after_end (sales_finish_routes, job sales-routes-finish). A route without a
// link stays handwork: the end date does nothing.

import { z } from "zod";

export const ROUTE_CHANNELS = ["call", "mail", "linkedin", "other"] as const;
export type RouteChannel = (typeof ROUTE_CHANNELS)[number];
export const ROUTE_STATUSES = ["planned", "running", "paused", "done"] as const;
export type RouteStatus = (typeof ROUTE_STATUSES)[number];
export type RouteSource = "handmatig" | "claude" | "system";
export const ROUTE_AFTER_END = ["cooled_down", "free", "next_route"] as const;
export type RouteAfterEnd = (typeof ROUTE_AFTER_END)[number];
export type RouteLinkKind = "campaign" | "sequence" | "call_list";

export const routeChannelLabels: Record<RouteChannel, string> = {
  call: "Calling",
  mail: "Mail",
  linkedin: "LinkedIn",
  other: "Other",
};

export const routeStatusLabels: Record<RouteStatus, string> = {
  planned: "Planned",
  running: "Running",
  paused: "Paused",
  done: "Done",
};

export const routeAfterEndLabels: Record<RouteAfterEnd, string> = {
  cooled_down: "Cooled down",
  free: "Free",
  next_route: "Next route",
};

/** What each choice does to the leads without a reply, for tooltips and the MCP. */
export const routeAfterEndHelp: Record<RouteAfterEnd, string> = {
  cooled_down: "Bucket free and lead status cooled down; ready again after a week",
  free: "Bucket free and lead status ready, at once",
  next_route: "Into the campaign, sequence or call list of the next route; cooled down when that is not possible",
};

export const routeLinkLabels: Record<RouteLinkKind, string> = {
  campaign: "Campaign",
  sequence: "Sequence",
  call_list: "Call list",
};

export type SalesRouteRow = {
  id: string;
  name: string;
  channel: RouteChannel | null;
  status: RouteStatus | null;
  started_on: string | null;
  ends_on: string | null;
  company_count: number | null;
  owner_text: string | null;
  /** Stand van zaken: where the route stands, long text. */
  status_note: string | null;
  /** The next action, short, with its date. */
  next_action: string | null;
  next_action_on: string | null;
  campaign_id: string | null;
  sequence_id: string | null;
  view_id: string | null;
  after_end: RouteAfterEnd;
  next_route_id: string | null;
  /** Set by the daily run when the route ended (sales_finish_routes). */
  finished_at: string | null;
  finish_result: RouteFinishResult | null;
  created_at: string;
  created_by: string | null;
  created_source: RouteSource;
  updated_at: string;
  updated_by: string | null;
  updated_source: RouteSource;
};

export type RouteFinishResult = {
  finished_on: string;
  after_end: RouteAfterEnd;
  next_route_id: string | null;
  moved: number;
  cooled_down: number;
  freed: number;
  skipped: { company_id: string; name: string; reason: string }[];
  fallbacks: { company_id: string; name: string; reason: string }[];
};

/** A row of public.sales_routes_overview: the route plus what comes from the link. */
export type RouteOverviewRow = SalesRouteRow & {
  link_kind: RouteLinkKind | null;
  link_name: string | null;
  /** The status of the campaign or sequence itself. */
  link_status: string | null;
  link_provider: string | null;
  /** A campaign route follows the campaign; a finished route is done; else the status by hand. */
  effective_status: RouteStatus | null;
  /** Companies: from the link, or company_count by hand without a link. */
  lead_count: number | null;
  /** Only for a linked route. */
  running_count: number | null;
  reply_count: number | null;
  next_route_name: string | null;
};

/** The fields a person or Claude fills in. */
export type RouteFields = Pick<
  SalesRouteRow,
  | "name"
  | "channel"
  | "status"
  | "started_on"
  | "ends_on"
  | "company_count"
  | "owner_text"
  | "status_note"
  | "next_action"
  | "next_action_on"
  | "campaign_id"
  | "sequence_id"
  | "view_id"
  | "after_end"
  | "next_route_id"
>;

/** Only an admin (or Claude through the MCP) sets these. The database refuses others (sales_routes_guard). */
export const ROUTE_LINK_FIELDS = ["campaign_id", "sequence_id", "view_id"] as const;

/** Shown for an empty end date. */
export const NO_END_DATE = "nog niet duidelijk";

const date = z.iso.date({ error: "Use a date like 2026-12-31." });
const optionalText = (max: number) =>
  z
    .string()
    .max(max, { error: `Use at most ${max} characters.` })
    .transform((v) => (v.trim() === "" ? null : v.trim()))
    .nullable();
const optionalId = z.guid({ error: "Unknown id." }).nullable();

/** Every field but the name may be left empty (null). The name is required. */
export const routeFieldSchemas = {
  name: z.string().trim().min(1, { error: "Give the route a name." }).max(200, { error: "Use at most 200 characters." }),
  channel: z.enum(ROUTE_CHANNELS).nullable(),
  status: z.enum(ROUTE_STATUSES).nullable(),
  started_on: date.nullable(),
  ends_on: date.nullable(),
  company_count: z.number().int().min(0).max(1_000_000).nullable(),
  owner_text: optionalText(200),
  status_note: optionalText(8000),
  next_action: optionalText(300),
  next_action_on: date.nullable(),
  campaign_id: optionalId,
  sequence_id: optionalId,
  view_id: optionalId,
  after_end: z.enum(ROUTE_AFTER_END),
  next_route_id: optionalId,
} as const;

export const newRouteSchema = z.object({
  name: routeFieldSchemas.name,
  channel: routeFieldSchemas.channel.optional(),
  status: routeFieldSchemas.status.optional(),
  started_on: routeFieldSchemas.started_on.optional(),
  ends_on: routeFieldSchemas.ends_on.optional(),
  company_count: routeFieldSchemas.company_count.optional(),
  owner_text: routeFieldSchemas.owner_text.optional(),
  status_note: routeFieldSchemas.status_note.optional(),
  next_action: routeFieldSchemas.next_action.optional(),
  next_action_on: routeFieldSchemas.next_action_on.optional(),
  campaign_id: routeFieldSchemas.campaign_id.optional(),
  sequence_id: routeFieldSchemas.sequence_id.optional(),
  view_id: routeFieldSchemas.view_id.optional(),
  after_end: routeFieldSchemas.after_end.optional(),
  next_route_id: routeFieldSchemas.next_route_id.optional(),
});

export const routePatchSchema = newRouteSchema.partial();
export type RoutePatch = z.infer<typeof routePatchSchema>;

type RuleFields = Partial<Pick<SalesRouteRow, "id" | "campaign_id" | "sequence_id" | "view_id" | "after_end" | "next_route_id">>;

/** How many links a route has (at most one is allowed). */
export function routeLinkCount(route: RuleFields): number {
  return ROUTE_LINK_FIELDS.filter((f) => Boolean(route[f])).length;
}

/** Whether a patch changes the link (admin and Claude only). */
export function changesLink(patch: Partial<RouteFields>, current?: Partial<SalesRouteRow>): boolean {
  return ROUTE_LINK_FIELDS.some((f) => f in patch && (patch[f] ?? null) !== (current?.[f] ?? null));
}

/**
 * The rules over several fields, on the route as it will be after the change
 * (the current row with the patch on top). Null when fine, else the message.
 */
export function routeRuleError(route: RuleFields): string | null {
  if (routeLinkCount(route) > 1) return "A route links to at most one: a campaign, a sequence or a call list.";
  if (route.after_end === "next_route" && !route.next_route_id) return "Pick the next route.";
  if (route.next_route_id && route.id && route.next_route_id === route.id) return "A route cannot follow itself.";
  return null;
}

/** The route with the patch on top, for routeRuleError. */
export function mergeRoute<T extends Partial<SalesRouteRow>>(current: T | null | undefined, patch: Partial<RouteFields>): RuleFields {
  return { after_end: "cooled_down", ...(current ?? {}), ...patch } as RuleFields;
}

/** A next action whose date passed (before today), on a route that is not done: highlighted in the table. */
export function nextActionOverdue(
  route: Pick<SalesRouteRow, "next_action_on" | "status"> & { effective_status?: RouteStatus | null },
  today: string,
): boolean {
  const status = route.effective_status !== undefined ? route.effective_status : route.status;
  return Boolean(route.next_action_on) && status !== "done" && (route.next_action_on as string) < today;
}

/** Running first, then planned, paused, no status, and done last. */
const statusOrder: Record<RouteStatus | "none", number> = { running: 0, planned: 1, paused: 2, none: 3, done: 4 };

type Sortable = Pick<SalesRouteRow, "status" | "ends_on" | "name"> & { effective_status?: RouteStatus | null };

/** The status that counts: the effective one of the overview when there is one. */
export function routeStatus(row: Sortable): RouteStatus | null {
  return row.effective_status !== undefined ? row.effective_status : row.status;
}

/**
 * The standard order: by status (running on top), then by end date (soonest
 * first, no end date after the dated ones), then by name.
 */
export function sortRoutes<T extends Sortable>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const s = statusOrder[routeStatus(a) ?? "none"] - statusOrder[routeStatus(b) ?? "none"];
    if (s !== 0) return s;
    if (a.ends_on !== b.ends_on) {
      if (a.ends_on === null) return 1;
      if (b.ends_on === null) return -1;
      return a.ends_on < b.ends_on ? -1 : 1;
    }
    return a.name.localeCompare(b.name, "nl");
  });
}

/** The default view hides done routes; "show done" shows them too. */
export function visibleRoutes<T extends Sortable>(rows: T[], showDone: boolean): T[] {
  return sortRoutes(showDone ? rows : rows.filter((r) => routeStatus(r) !== "done"));
}

/** "Campaign: Q4 CTO's" for the table and the MCP. */
export function routeLinkText(row: Pick<RouteOverviewRow, "link_kind" | "link_name">): string | null {
  if (!row.link_kind) return null;
  return `${routeLinkLabels[row.link_kind]}: ${row.link_name ?? "unknown"}`;
}

/** The value of the link select: "campaign:<id>", "sequence:<id>", "call_list:<id>" or "". */
export function linkValue(row: Pick<SalesRouteRow, "campaign_id" | "sequence_id" | "view_id">): string {
  if (row.campaign_id) return `campaign:${row.campaign_id}`;
  if (row.sequence_id) return `sequence:${row.sequence_id}`;
  if (row.view_id) return `call_list:${row.view_id}`;
  return "";
}

/** The lead page text for a campaign, sequence or route that got a reply: Julius takes it over by hand. */
export const REPLY_WAITING = "Replied, waiting for you";

/**
 * Whether a reply in a campaign or sequence still waits for a person: there
 * is a reply, and the company did not move on since (not in the pipeline, not
 * declined, not out). Nothing is automated after a reply; this is only shown.
 */
export function replyWaiting(
  entry: { repliedAt: string | null },
  company: { pipeline_stage: string | null; lead_status: string | null; bucket?: string | null },
): boolean {
  if (!entry.repliedAt) return false;
  if (company.pipeline_stage) return false;
  if (company.lead_status && ["nee_geen_interesse", "nu_niet", "no_go", "do_not_contact"].includes(company.lead_status)) return false;
  return !company.bucket || !["pipeline", "parked", "no_go"].includes(company.bucket);
}

/** The patch for a value of the link select: the chosen link, the others empty. */
export function linkPatch(value: string): Pick<RouteFields, "campaign_id" | "sequence_id" | "view_id"> {
  const [kind, id] = value.split(":");
  return {
    campaign_id: kind === "campaign" && id ? id : null,
    sequence_id: kind === "sequence" && id ? id : null,
    view_id: kind === "call_list" && id ? id : null,
  };
}
