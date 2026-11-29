// Routes: the outreach that runs now, in one place (Sequences and Running
// routes merged, 30 november 2026, 20261130000000_routes_merged.sql). Pure,
// safe for client components: the page, the server actions, the MCP tools and
// the tests share these rules.
//
// A route is one batch of companies in one place, of a route type (a choice
// list with built in types and your own). A linked route takes its companies
// from its campaign, sequence or call list; any other route has companies of
// its own (sales_route_members). When it ends (end date passed or campaign
// finished) the daily job stops the outreach and the route waits on status
// to_process. Only when it is marked processed (sales_process_route) do the
// companies without a reply get after_end, and the route is done.
//
// History:
// Deel B (27 november 2026, 20261127010000_sales_routes.sql) made a hand kept
// table. Since 29 november 2026 (20261129020000_sales_routes_linked.sql) a
// route can be linked to exactly one campaign (Instantly or Seleqt), portal
// sequence or call list. A linked route takes its counts from the link, a
// campaign route follows the campaign status, and when it ends (ends_on passed
// or the campaign finished) its leads without a reply get the choice of
// after_end (sales_finish_routes, job sales-routes-finish). A route without a
// link stays handwork: the end date does nothing.

import { z } from "zod";

/** The built in route types; Settings, Sales lists adds your own (list_key route_type). */
export const ROUTE_TYPES = ["instantly", "seleqt", "own_call", "max_numbers", "max_call", "excel", "sequence", "other"] as const;
export type BuiltinRouteType = (typeof ROUTE_TYPES)[number];
/** A built in type or one of your own (a short value like "partner_intro"). */
export type RouteType = string;
export const ROUTE_STATUSES = ["planned", "running", "paused", "to_process", "done"] as const;
export type RouteStatus = (typeof ROUTE_STATUSES)[number];
/** The statuses a person picks; done comes only from processing. */
export const ROUTE_PICKABLE_STATUSES = ["planned", "running", "paused", "to_process"] as const;
export type RouteSource = "handmatig" | "claude" | "system";
export const ROUTE_AFTER_END = ["cooled_down", "free", "next_route", "leave"] as const;
export type RouteAfterEnd = (typeof ROUTE_AFTER_END)[number];
export type RouteLinkKind = "campaign" | "sequence" | "call_list";

export const routeTypeChoices: { value: BuiltinRouteType; label: string; tone: "neutral" | "brand" | "accent" | "success" | "warning" | "danger"; description: string }[] = [
  { value: "instantly", label: "Instantly (mail)", tone: "brand", description: "A mail campaign in Instantly" },
  { value: "seleqt", label: "Seleqt (LinkedIn)", tone: "brand", description: "A LinkedIn campaign in Seleqt" },
  { value: "own_call", label: "Calling myself", tone: "accent", description: "You call them yourself" },
  { value: "max_numbers", label: "Max: find numbers", tone: "warning", description: "A CSV to Max to find phone numbers; the list comes back" },
  { value: "max_call", label: "Max: calling", tone: "accent", description: "Max or Noord50 calls them" },
  { value: "excel", label: "Excel or CSV", tone: "neutral", description: "Kept in a file outside the portal" },
  { value: "sequence", label: "Portal sequence", tone: "neutral", description: "A sequence of the portal" },
  { value: "other", label: "Other", tone: "neutral", description: "Anything else" },
];

export const routeTypeLabels: Record<BuiltinRouteType, string> = Object.fromEntries(
  routeTypeChoices.map((c) => [c.value, c.label]),
) as Record<BuiltinRouteType, string>;

export const routeStatusLabels: Record<RouteStatus, string> = {
  planned: "Planned",
  running: "Running",
  paused: "Paused",
  to_process: "To process",
  done: "Done",
};

export const routeAfterEndLabels: Record<RouteAfterEnd, string> = {
  cooled_down: "Cooled down",
  free: "Free",
  next_route: "Next route",
  leave: "Leave as they are",
};

/** What each choice does to the leads without a reply, for tooltips and the MCP. */
export const routeAfterEndHelp: Record<RouteAfterEnd, string> = {
  cooled_down: "Bucket free and lead status cooled down; ready again after a week",
  free: "Bucket free and lead status ready, at once",
  next_route: "Into the next route (its campaign, sequence or call list, or its own companies); cooled down when that is not possible",
  leave: "Nothing happens to them; you decide later",
};

export const routeLinkLabels: Record<RouteLinkKind, string> = {
  campaign: "Campaign",
  sequence: "Sequence",
  call_list: "Call list",
};

export type SalesRouteRow = {
  id: string;
  name: string;
  route_type: RouteType | null;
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
  /** When the outreach stopped (end date passed or campaign finished): waits to be processed. */
  stopped_at: string | null;
  /** Set when the route was marked processed (sales_process_route). */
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
  /** after_end leave: left as they were. */
  left?: number;
  /** Open replies when it was processed (forced when more than 0). */
  open_replies?: number;
  forced?: boolean;
  processed_by?: string | null;
  processed_source?: RouteSource;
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
  /** Done once processed; to_process once stopped; a campaign route follows the campaign; else the status by hand. */
  effective_status: RouteStatus | null;
  /** Companies: from the link or its own, else company_count by hand (counted_by_hand). */
  lead_count: number | null;
  /** Companies from the link or its own (0 when kept by hand). */
  company_total: number;
  /** No link and no companies of its own: lead_count is the number by hand. */
  counted_by_hand: boolean;
  /** Null when counted by hand. */
  running_count: number | null;
  reply_count: number | null;
  /** Replies that still wait for a person: these block processing unless forced. */
  open_reply_count: number | null;
  next_route_name: string | null;
};

/** The fields a person or Claude fills in. */
export type RouteFields = Pick<
  SalesRouteRow,
  | "name"
  | "route_type"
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
  route_type: z
    .string()
    .regex(/^[a-z0-9_]{1,40}$/, { error: "Pick a route type from the list." })
    .nullable(),
  status: z.enum(ROUTE_PICKABLE_STATUSES, { error: "Mark the route as processed to make it done." }).nullable(),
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
  route_type: routeFieldSchemas.route_type.optional(),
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

/** To process first (you are at turn), then running, planned, paused, no status, and done last. */
const statusOrder: Record<RouteStatus | "none", number> = { to_process: 0, running: 1, planned: 2, paused: 3, none: 4, done: 5 };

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

/** The label of a route type: built in, from the list (Settings), or the value itself. */
export function routeTypeLabel(value: string | null | undefined, options?: { value: string; label: string }[]): string {
  if (!value) return "";
  return options?.find((o) => o.value === value)?.label ?? routeTypeLabels[value as BuiltinRouteType] ?? value;
}

/** Whether companies can be added to the route itself: not linked and not done. */
export function routeTakesCompanies(route: Pick<SalesRouteRow, "campaign_id" | "sequence_id" | "view_id" | "finished_at">): boolean {
  return routeLinkCount(route) === 0 && !route.finished_at;
}

/** Whether a route can be marked processed: not done yet. */
export function routeCanProcess(route: Pick<SalesRouteRow, "finished_at">): boolean {
  return !route.finished_at;
}

/** Lines of pasted text (domains, URLs, mail addresses, names) to clean, unique lookup keys. */
export function parseCompanyLines(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\n,;\t]+/)) {
    let v = raw.trim().toLowerCase();
    if (!v) continue;
    v = v.replace(/^mailto:/, "");
    if (v.includes("@")) v = v.split("@").pop() ?? v;
    v = v.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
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
