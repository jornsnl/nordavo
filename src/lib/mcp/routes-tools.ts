import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { normalizeDomain } from "@/lib/gtm/normalize";
import { amsterdamDate, check, fail, idSchema, limitSchema, offsetSchema, ok, recordUrl, type McpToolContext } from "@/lib/mcp/shared";
import { effectiveModules } from "@/lib/modules";
import {
  NO_END_DATE,
  ROUTE_AFTER_END,
  ROUTE_PICKABLE_STATUSES,
  mergeRoute,
  nextActionOverdue,
  parseCompanyLines,
  routeAfterEndHelp,
  routeFieldSchemas,
  routeLinkText,
  routeRuleError,
  routeTakesCompanies,
  routeTypeChoices,
  routeTypeLabel,
  visibleRoutes,
  type RouteFields,
  type RouteOverviewRow,
} from "@/lib/sales/routes";

/**
 * MCP tools of Routes (/dashboard/routes): Sequences and Running routes in
 * one place (20261130000000_routes_merged.sql). The same fields as the table;
 * every change is stored with the token owner and source claude.
 *
 * A route has a route type (built in or one of Settings, Sales lists). Claude
 * may link a route to one campaign, sequence or call list (in the portal only
 * an admin may); a linked route takes its companies from the link. Any other
 * route has companies of its own (add_route_companies, through
 * sales_add_route_members): a company in an open route of its own is occupied.
 * When a route ends (ends_on passed or its campaign finished) the daily job
 * sales-routes-finish stops the outreach and puts it on to_process. Only
 * process_route (sales_process_route) gives the companies without a reply
 * after_end and makes the route done.
 */

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const DELETE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

export const ROUTES_READ_TOOLS = ["list_routes", "list_route_companies"] as const;
export const ROUTES_WRITE_TOOLS = [
  "add_route",
  "update_route",
  "delete_route",
  "add_route_companies",
  "remove_route_companies",
  "process_route",
] as const;

const hasSales = (ctx: Pick<McpToolContext, "role" | "modules">) => effectiveModules(ctx.role, ctx.modules).includes("sales");

const afterEndText = ROUTE_AFTER_END.map((a) => `${a} (${routeAfterEndHelp[a].toLowerCase()})`).join(", ");
const typeText = routeTypeChoices.map((c) => `${c.value} (${c.description.toLowerCase()})`).join(", ");

const fields = {
  route_type: routeFieldSchemas.route_type.describe(
    `Route type. Built in: ${typeText}. Extra types come from Settings, Sales lists (list_routes returns route_types with every type you may use). null clears it. Linking fills an empty type.`,
  ),
  status: routeFieldSchemas.status.describe(
    `Status: ${ROUTE_PICKABLE_STATUSES.join(", ")}. null clears it. done comes only from process_route. A campaign route shows the campaign status instead (effective_status); a stopped route is to_process.`,
  ),
  started_on: routeFieldSchemas.started_on.describe("Started on, YYYY-MM-DD. null clears it."),
  ends_on: routeFieldSchemas.ends_on.describe(
    `Ends on, YYYY-MM-DD. null clears it (shown as "${NO_END_DATE}"). The day after this date the daily job stops the route and puts it on to_process; nothing moves until it is processed.`,
  ),
  company_count: routeFieldSchemas.company_count.describe(
    "Number of companies by hand, only used for a route without a link and without companies of its own. null clears it.",
  ),
  owner_text: routeFieldSchemas.owner_text.describe("Who runs it, free text (for example Max or the caller). null or empty clears it."),
  status_note: routeFieldSchemas.status_note.describe("Status note (stand van zaken), long free text. null or empty clears it."),
  next_action: routeFieldSchemas.next_action.describe("The next action, short free text. null or empty clears it."),
  next_action_on: routeFieldSchemas.next_action_on.describe("Date of the next action, YYYY-MM-DD. null clears it. A date in the past is overdue."),
  campaign_id: routeFieldSchemas.campaign_id.describe(
    "Link to a campaign in Instantly or Seleqt (list_campaigns). At most one of campaign_id, sequence_id and view_id; null clears it. A route with companies of its own cannot be linked: remove them first.",
  ),
  sequence_id: routeFieldSchemas.sequence_id.describe("Link to a portal sequence (list_sequences). At most one link; null clears it."),
  view_id: routeFieldSchemas.view_id.describe("Link to a call list (list_call_lists). At most one link; null clears it."),
  after_end: routeFieldSchemas.after_end.describe(
    `What the companies without a reply get when the route is processed: ${afterEndText}. Default cooled_down.`,
  ),
  next_route_id: routeFieldSchemas.next_route_id.describe(
    "The route the companies go to with after_end next_route (list_routes): a linked route or a route without a link (they become its own companies). null clears it.",
  ),
};

const writable = {
  route_type: fields.route_type.optional(),
  status: fields.status.optional(),
  started_on: fields.started_on.optional(),
  ends_on: fields.ends_on.optional(),
  company_count: fields.company_count.optional(),
  owner_text: fields.owner_text.optional(),
  status_note: fields.status_note.optional(),
  next_action: fields.next_action.optional(),
  next_action_on: fields.next_action_on.optional(),
  campaign_id: fields.campaign_id.optional(),
  sequence_id: fields.sequence_id.optional(),
  view_id: fields.view_id.optional(),
  after_end: fields.after_end.optional(),
  next_route_id: fields.next_route_id.optional(),
};

type TypeOption = { value: string; label: string; description: string | null; builtin: boolean };

function present(row: RouteOverviewRow, today: string, types?: TypeOption[]) {
  return {
    ...row,
    route_type_label: routeTypeLabel(row.route_type, types) || null,
    ends_on_text: row.ends_on ?? NO_END_DATE,
    link: routeLinkText(row),
    takes_companies: routeTakesCompanies(row),
    next_action_overdue: nextActionOverdue(row, today),
  };
}

function writeError(message: string): string {
  if (/sales_routes_one_link/.test(message)) return "A route links to at most one: a campaign, a sequence or a call list. Clear the other with null.";
  if (/sales_routes_route_type_format/.test(message)) return "Pick a route type from the list (list_routes, route_types).";
  if (/foreign key/i.test(message)) return "That campaign, sequence, call list or route does not exist.";
  return message;
}

const RPC_SOURCE = "claude" as const;

export function registerRoutesTools(server: McpServer, ctx: McpToolContext) {
  if (!hasSales(ctx)) return;
  const { db } = ctx;
  const url = (type: string, id: string) => recordUrl(ctx.siteUrl, type, id);

  /** Built in types plus the extra ones of Settings, Sales lists; hidden ones left out. */
  async function routeTypes(): Promise<TypeOption[]> {
    const { data } = await db
      .from("sales_choice_options")
      .select("value, label, description, hidden, builtin, position")
      .eq("list_key", "route_type")
      .order("position");
    const stored = new Map((data ?? []).map((o) => [o.value, o]));
    const out: TypeOption[] = [];
    for (const c of routeTypeChoices) {
      const s = stored.get(c.value);
      if (s?.hidden) continue;
      out.push({ value: c.value, label: s?.label || c.label, description: s?.description ?? c.description, builtin: true });
    }
    for (const o of data ?? []) {
      if (o.hidden || out.some((t) => t.value === o.value) || routeTypeChoices.some((c) => c.value === o.value)) continue;
      out.push({ value: o.value, label: o.label, description: o.description, builtin: false });
    }
    return out;
  }

  async function load(id: string) {
    const [{ data }, types] = await Promise.all([db.from("sales_routes_overview").select("*").eq("id", id).maybeSingle(), routeTypes()]);
    return data ? present(data, amsterdamDate(), types) : null;
  }

  server.registerTool(
    "list_routes",
    {
      title: "Routes",
      description:
        "Routes (Sales, Routes: Sequences and Running routes in one place). A route is one batch of companies in one place: a campaign in Instantly or Seleqt, calling yourself, at Max to find numbers or to call, an Excel or CSV file, a portal sequence or anything else. Per route: name, route_type with route_type_label (built in types or your own from Settings, Sales lists; route_types lists them all), status and effective_status (to_process first: stopped and waiting to be processed; then running, planned, paused; done once processed; a campaign route follows the campaign), started_on, ends_on (null: not clear yet), the link (link_kind campaign, sequence or call_list, link_name, link_status, campaign_id, sequence_id, view_id; null: no link), takes_companies (no link and not done: it has companies of its own, see list_route_companies), lead_count (companies; counted_by_hand true: the number by hand, company_count), company_total (companies from the link or its own), running_count, reply_count and open_reply_count (replies that still wait for a person; they block process_route), after_end and next_route_id with next_route_name (what the companies without a reply get when the route is processed), stopped_at (when the outreach stopped), finished_at and finish_result (what processing did), status_note (stand van zaken), next_action with next_action_on (next_action_overdue true when the date passed), owner_text (who), and who changed it last (updated_source handmatig, claude or system). Sorted on effective status and then ends_on. Done routes only with include_done. For where one company is, use get_occupancy or list_companies.",
      inputSchema: {
        include_done: z.boolean().default(false).describe("true: also routes that are done (processed)."),
      },
      annotations: READ_ONLY,
    },
    async ({ include_done }) => {
      const [result, types] = await Promise.all([db.from("sales_routes_overview").select("*").limit(1000), routeTypes()]);
      const rows = check(result, "routes") as RouteOverviewRow[];
      const today = amsterdamDate();
      const shown = visibleRoutes(rows, include_done);
      return ok({
        total: shown.length,
        to_process: shown.filter((r) => r.effective_status === "to_process").length,
        route_types: types,
        routes: shown.map((r) => present(r, today, types)),
      });
    },
  );

  server.registerTool(
    "list_route_companies",
    {
      title: "Companies of a route",
      description:
        "The companies of one route (list_routes for the id): from its campaign, sequence or call list, or its own for a route without a link. Per company id, name, domain, lead_status, bucket, since (when it came in), via (route: its own; campaign, sequence or call_list: from the link) and replied (a reply since it came in). Newest first; page with offset and limit (max 100).",
      inputSchema: { route_id: idSchema, limit: limitSchema, offset: offsetSchema },
      annotations: READ_ONLY,
    },
    async ({ route_id, limit, offset }) => {
      const { data: route } = await db.from("sales_routes").select("id, name").eq("id", route_id).maybeSingle();
      if (!route) return fail("Route not found.");
      const { data, error, count } = await db
        .from("sales_route_companies")
        .select("company_id, since, via", { count: "exact" })
        .eq("route_id", route_id)
        .order("since", { ascending: false, nullsFirst: false })
        .order("company_id")
        .range(offset, offset + limit - 1);
      if (error) return fail(`Could not load the companies: ${error.message}`);
      const rows = data ?? [];
      const ids = rows.map((r) => r.company_id);
      const [companies, replies] = ids.length
        ? await Promise.all([
            db.from("companies").select("id, name, domain, lead_status, bucket").in("id", ids),
            db
              .from("activities")
              .select("company_id, date, type, outcome")
              .in("company_id", ids)
              .or("type.eq.reply,outcome.in.(reply_positief,reply_neutraal,reply_negatief)"),
          ])
        : [{ data: [], error: null }, { data: [], error: null }];
      const byId = new Map(check(companies, "companies").map((c) => [c.id, c]));
      const replyDates = new Map<string, string[]>();
      for (const a of check(replies, "replies")) {
        if (!a.company_id) continue;
        replyDates.set(a.company_id, [...(replyDates.get(a.company_id) ?? []), a.date]);
      }
      return ok({
        route: route.name,
        total: count ?? rows.length,
        offset,
        companies: rows.map((r) => {
          const c = byId.get(r.company_id);
          const since = r.since ? Date.parse(r.since) : -Infinity;
          return {
            id: r.company_id,
            name: c?.name ?? null,
            domain: c?.domain ?? null,
            lead_status: c?.lead_status ?? null,
            bucket: c?.bucket ?? null,
            since: r.since,
            via: r.via,
            replied: (replyDates.get(r.company_id) ?? []).some((d) => Date.parse(d) >= since),
            company_url: url("company", r.company_id),
          };
        }),
      });
    },
  );

  if (ctx.access !== "write") return;

  server.registerTool(
    "add_route",
    {
      title: "Add a route",
      description:
        "Adds a route to Sales, Routes. Every campaign (upsert_campaign) and every sequence gets its own route automatically, so never add a route for a campaign or sequence: use update_route on its route (list_routes, link campaign_id). Only name is required; every other field may stay empty. Give a route_type (built in or one from Settings, Sales lists). Link it to at most one campaign (campaign_id), sequence (sequence_id) or call list (view_id) so the companies, counts and end follow the link; without a link add its companies with add_route_companies. after_end (default cooled_down) and next_route_id say what the companies without a reply get when the route is processed. Changes nothing else now. Only when the user or a scheduled task asked for it.",
      inputSchema: {
        name: routeFieldSchemas.name.describe("Name of the route, free text."),
        ...writable,
      },
      annotations: WRITE,
    },
    async (input) => {
      const rule = routeRuleError(mergeRoute(null, input as Partial<RouteFields>));
      if (rule) return fail(rule);
      const { data, error } = await db
        .from("sales_routes")
        .insert({ ...input, created_by: ctx.userId, updated_by: ctx.userId, created_source: "claude", updated_source: "claude" })
        .select("id")
        .single();
      if (error || !data) return fail(`Could not add the route: ${writeError(error?.message ?? "no row")}`);
      return ok({ route: await load(data.id) });
    },
  );

  server.registerTool(
    "update_route",
    {
      title: "Change a route",
      description:
        `Changes the fields you give of one route in Sales, Routes (use list_routes for the id). Fields you leave out stay as they are; null clears a field, for example ends_on null when the end is not clear any more, or campaign_id null to unlink. Status is one of ${ROUTE_PICKABLE_STATUSES.join(", ")}: done comes only from process_route. At most one link (campaign_id, sequence_id or view_id): clear the old one with null when you link another; a route with companies of its own cannot be linked. after_end next_route needs next_route_id. Returns the route with its counts. Changes nothing else in the portal now; the daily job stops an ended route, process_route moves its companies.`,
      inputSchema: {
        id: idSchema,
        name: routeFieldSchemas.name.optional(),
        ...writable,
      },
      annotations: WRITE,
    },
    async ({ id, ...patch }) => {
      if (Object.keys(patch).length === 0) return fail("Give at least one field to change.");
      const { data: current } = await db.from("sales_routes").select("*").eq("id", id).maybeSingle();
      if (!current) return fail("Route not found.");
      const rule = routeRuleError(mergeRoute(current, patch as Partial<RouteFields>));
      if (rule) return fail(rule);
      const { data, error } = await db
        .from("sales_routes")
        .update({ ...patch, updated_by: ctx.userId, updated_source: "claude" })
        .eq("id", id)
        .select("id")
        .maybeSingle();
      if (error) return fail(`Could not change the route: ${writeError(error.message)}`);
      if (!data) return fail("Route not found.");
      return ok({ route: await load(id) });
    },
  );

  server.registerTool(
    "delete_route",
    {
      title: "Delete a route",
      description:
        "Deletes one route from Sales, Routes. The row goes, with its own companies (they become free of it); the campaign, sequence or call list it was linked to and its companies stay as they are. Only when the user asked for it; for a route that ended, prefer process_route.",
      inputSchema: { id: idSchema },
      annotations: DELETE,
    },
    async ({ id }) => {
      const { data, error } = await db.from("sales_routes").delete().eq("id", id).select("id, name");
      if (error) return fail(`Could not delete the route: ${error.message}`);
      if (!data?.length) return fail("Route not found.");
      return ok({ deleted: data[0] });
    },
  );

  /** The route, if it takes companies of its own; else the message. */
  async function ownRoute(id: string) {
    const { data } = await db.from("sales_routes").select("id, name, campaign_id, sequence_id, view_id, finished_at").eq("id", id).maybeSingle();
    if (!data) return { error: "Route not found." } as const;
    if (data.finished_at) return { error: `The route ${data.name} is done.` } as const;
    if (!routeTakesCompanies(data)) {
      return { error: `The route ${data.name} takes its companies from its campaign, sequence or call list; change those there.` } as const;
    }
    return { route: data } as const;
  }

  server.registerTool(
    "add_route_companies",
    {
      title: "Add companies to a route",
      description:
        "Adds companies to a route without a link (its own companies, for example a list for Max, an Excel file or calling yourself). Give company_ids and/or domains (a domain, URL or mail address; merged domains are found too). A company in an open route of its own is occupied: check_outreach and get_occupancy then name the route. Skipped with the reason: already in the route, do not contact, no go, own contact, and unless force: in another open route, in a running campaign or sequence, on a call list. Each company added gets a line in Activities. Returns added, skipped (with reason) and not_found (domains not in the portal). Only when the user asked for it; use force only when the user said so.",
      inputSchema: {
        route_id: idSchema,
        company_ids: z.array(idSchema).max(2000).optional().describe("Company ids (list_companies, search)."),
        domains: z
          .array(z.string().trim().min(1).max(320))
          .max(2000)
          .optional()
          .describe("Domains, URLs or mail addresses; looked up on domain and merged (alias) domains."),
        force: z.boolean().default(false).describe("true: also add companies that are in another open route, a running campaign or sequence, or on a call list."),
      },
      annotations: WRITE,
    },
    async ({ route_id, company_ids, domains, force }) => {
      if (!company_ids?.length && !domains?.length) return fail("Give company_ids or domains.");
      const found = await ownRoute(route_id);
      if ("error" in found) return fail(found.error as string);

      const keys = [...new Set(parseCompanyLines((domains ?? []).join("\n")).map((d) => normalizeDomain(d)).filter((d): d is string => Boolean(d)))];
      const ids = new Set(company_ids ?? []);
      const notFound: string[] = [];
      if (keys.length) {
        const [direct, alias] = await Promise.all([
          db.from("companies").select("id, domain").in("domain", keys),
          db.from("companies").select("id, alias_domains").overlaps("alias_domains", keys),
        ]);
        const hit = new Map<string, string>();
        for (const c of check(direct, "companies")) if (c.domain) hit.set(c.domain, c.id);
        for (const c of check(alias, "companies")) for (const d of c.alias_domains ?? []) if (!hit.has(d)) hit.set(d, c.id);
        for (const k of keys) {
          const id = hit.get(k);
          if (id) ids.add(id);
          else notFound.push(k);
        }
      }
      if (ids.size === 0) return ok({ added: 0, skipped: [], not_found: notFound });

      const { data, error } = await db.rpc("sales_add_route_members", {
        p_route: route_id,
        p_companies: [...ids],
        p_force: force,
        p_source: RPC_SOURCE,
        p_actor: ctx.userId,
      });
      if (error) return fail(`Could not add the companies: ${error.message}`);
      return ok({ route: found.route.name, added: data?.added ?? 0, skipped: data?.skipped ?? [], not_found: notFound });
    },
  );

  server.registerTool(
    "remove_route_companies",
    {
      title: "Take companies out of a route",
      description:
        "Takes companies out of a route without a link (its own companies), each with a line in Activities. Nothing else changes for the company (bucket and lead status stay). Only when the user asked for it.",
      inputSchema: {
        route_id: idSchema,
        company_ids: z.array(idSchema).min(1).max(2000).describe("Company ids (list_route_companies)."),
      },
      annotations: WRITE,
    },
    async ({ route_id, company_ids }) => {
      const found = await ownRoute(route_id);
      if ("error" in found) return fail(found.error as string);
      const { data, error } = await db.rpc("sales_remove_route_members", {
        p_route: route_id,
        p_companies: company_ids,
        p_source: RPC_SOURCE,
        p_actor: ctx.userId,
      });
      if (error) return fail(`Could not take the companies out: ${error.message}`);
      return ok({ route: found.route.name, removed: data?.removed ?? 0 });
    },
  );

  server.registerTool(
    "process_route",
    {
      title: "Mark a route as processed",
      description:
        `Marks one route as processed (Mark as processed in Sales, Routes): a route that still runs is stopped first, then the companies without a reply get after_end (${afterEndText}) and the route is done. Companies with a reply, in the pipeline, parked, no go or do not contact stay as they are. Open replies (replies that still wait for a person, open_reply_count in list_routes) block it: then tell the user which replies wait (list_route_companies, list_replies_to_review) and only use force true when the user says to go on anyway. Only when the user asked to process this route; never on your own after the daily job.`,
      inputSchema: {
        route_id: idSchema,
        force: z.boolean().default(false).describe("true: process even though replies still wait for a person. Only when the user said so."),
      },
      annotations: WRITE,
    },
    async ({ route_id, force }) => {
      const { data, error } = await db.rpc("sales_process_route", {
        p_route: route_id,
        p_force: force,
        p_source: RPC_SOURCE,
        p_actor: ctx.userId,
      });
      if (error) {
        if (error.hint === "open_replies") {
          return fail(
            `${error.message}. Handle those replies first, or ask the user whether to go on anyway (process_route with force true). The companies without a reply have not moved.`,
          );
        }
        return fail(`Could not process the route: ${error.message}`);
      }
      return ok({ result: data, route: await load(route_id) });
    },
  );
}
