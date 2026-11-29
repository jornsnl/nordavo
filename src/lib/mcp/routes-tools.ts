import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { amsterdamDate, check, fail, idSchema, ok, type McpToolContext } from "@/lib/mcp/shared";
import { effectiveModules } from "@/lib/modules";
import {
  NO_END_DATE,
  ROUTE_AFTER_END,
  ROUTE_CHANNELS,
  ROUTE_STATUSES,
  mergeRoute,
  nextActionOverdue,
  routeAfterEndHelp,
  routeFieldSchemas,
  routeLinkText,
  routeRuleError,
  visibleRoutes,
  type RouteFields,
  type RouteOverviewRow,
} from "@/lib/sales/routes";

/**
 * MCP tools of Running routes (/dashboard/routes). The same fields as the
 * table; every change is stored with the token owner and source claude.
 * Claude may link a route to one campaign, sequence or call list (in the
 * portal only an admin may); a linked route counts its leads, running leads
 * and replies from the link, and when it ends (ends_on passed or the campaign
 * finished) the daily job sales-routes-finish gives its leads without a reply
 * the choice of after_end. An unlinked route is kept by hand.
 */

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const DELETE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

export const ROUTES_READ_TOOLS = ["list_routes"] as const;
export const ROUTES_WRITE_TOOLS = ["add_route", "update_route", "delete_route"] as const;

const hasSales = (ctx: Pick<McpToolContext, "role" | "modules">) => effectiveModules(ctx.role, ctx.modules).includes("sales");

const afterEndText = ROUTE_AFTER_END.map((a) => `${a} (${routeAfterEndHelp[a].toLowerCase()})`).join(", ");

const fields = {
  channel: routeFieldSchemas.channel.describe(`Channel: ${ROUTE_CHANNELS.join(", ")} (call is calling). null clears it. Linking fills an empty channel.`),
  status: routeFieldSchemas.status.describe(
    `Status: ${ROUTE_STATUSES.join(", ")}. null clears it. A campaign route shows the campaign status instead (effective_status).`,
  ),
  started_on: routeFieldSchemas.started_on.describe("Started on, YYYY-MM-DD. null clears it."),
  ends_on: routeFieldSchemas.ends_on.describe(
    `Ends on, YYYY-MM-DD. null clears it (shown as "${NO_END_DATE}"). For a linked route the day after this date the route ends and its leads without a reply get after_end; for an unlinked route it does nothing.`,
  ),
  company_count: routeFieldSchemas.company_count.describe("Number of companies by hand, only used for a route without a link. null clears it."),
  owner_text: routeFieldSchemas.owner_text.describe("Who runs it, free text (for example the caller). null or empty clears it."),
  status_note: routeFieldSchemas.status_note.describe("Status note (stand van zaken), long free text. null or empty clears it."),
  next_action: routeFieldSchemas.next_action.describe("The next action, short free text. null or empty clears it."),
  next_action_on: routeFieldSchemas.next_action_on.describe("Date of the next action, YYYY-MM-DD. null clears it. A date in the past is overdue."),
  campaign_id: routeFieldSchemas.campaign_id.describe(
    "Link to a campaign in Instantly or Seleqt (list_campaigns). At most one of campaign_id, sequence_id and view_id; null clears it.",
  ),
  sequence_id: routeFieldSchemas.sequence_id.describe("Link to a portal sequence (list_sequences). At most one link; null clears it."),
  view_id: routeFieldSchemas.view_id.describe("Link to a call list (list_call_lists). At most one link; null clears it."),
  after_end: routeFieldSchemas.after_end.describe(`What leads without a reply get when the linked route ends: ${afterEndText}. Default cooled_down.`),
  next_route_id: routeFieldSchemas.next_route_id.describe(
    "The route the leads go to with after_end next_route (list_routes; it needs its own link). null clears it.",
  ),
};

const writable = {
  channel: fields.channel.optional(),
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

function present(row: RouteOverviewRow, today: string) {
  return {
    ...row,
    ends_on_text: row.ends_on ?? NO_END_DATE,
    link: routeLinkText(row),
    next_action_overdue: nextActionOverdue(row, today),
  };
}

function writeError(message: string): string {
  if (/sales_routes_one_link/.test(message)) return "A route links to at most one: a campaign, a sequence or a call list. Clear the other with null.";
  if (/foreign key/i.test(message)) return "That campaign, sequence, call list or route does not exist.";
  return message;
}

export function registerRoutesTools(server: McpServer, ctx: McpToolContext) {
  if (!hasSales(ctx)) return;
  const { db } = ctx;

  async function load(id: string) {
    const { data } = await db.from("sales_routes_overview").select("*").eq("id", id).maybeSingle();
    return data ? present(data, amsterdamDate()) : null;
  }

  server.registerTool(
    "list_routes",
    {
      title: "Running routes",
      description:
        "Running routes (Sales, Running routes): per route name, channel (call, mail, linkedin, other), status and effective_status (a campaign route follows the campaign: draft planned, active running, paused paused, finished done; an ended route is done), started_on, ends_on (null: not clear yet), the link (link_kind campaign, sequence or call_list, link_name, link_status, campaign_id, sequence_id, view_id; null: kept by hand), lead_count (companies, from the link; company_count by hand without a link), running_count and reply_count (from the link), after_end and next_route_id (what leads without a reply get when the route ends), status_note (stand van zaken), next_action with next_action_on (next_action_overdue true when the date passed), owner_text (who), finished_at and finish_result (what the daily run did), and who changed it last (updated_source handmatig, claude or system). Sorted on effective status (running first) and then ends_on. Done routes only with include_done. For where one lead is, use get_occupancy or list_companies.",
      inputSchema: {
        include_done: z.boolean().default(false).describe("true: also routes that are done."),
      },
      annotations: READ_ONLY,
    },
    async ({ include_done }) => {
      const rows = check(await db.from("sales_routes_overview").select("*").limit(1000), "routes") as RouteOverviewRow[];
      const today = amsterdamDate();
      const shown = visibleRoutes(rows, include_done);
      return ok({ total: shown.length, routes: shown.map((r) => present(r, today)) });
    },
  );

  if (ctx.access !== "write") return;

  server.registerTool(
    "add_route",
    {
      title: "Add a running route",
      description:
        "Adds a route to Sales, Running routes. Only name is required; every other field may stay empty. Link it to at most one campaign (campaign_id), sequence (sequence_id) or call list (view_id) so the counts and the end follow the link; without a link the route is kept by hand. after_end (default cooled_down) and next_route_id say what leads without a reply get when a linked route ends. Changes nothing else now. Only when the user or a scheduled task asked for it.",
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
      title: "Change a running route",
      description:
        "Changes the fields you give of one route in Sales, Running routes (use list_routes for the id). Fields you leave out stay as they are; null clears a field, for example ends_on null when the end is not clear any more, or campaign_id null to unlink. At most one link (campaign_id, sequence_id or view_id): clear the old one with null when you link another. A new link starts an ended route again. after_end next_route needs next_route_id. Returns the route with the counts from the link. Changes nothing else in the portal now; the end of a linked route is done by the daily job.",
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
      title: "Delete a running route",
      description:
        "Deletes one route from Sales, Running routes. Only the row in the overview goes; the campaign, sequence or call list it was linked to and its leads stay as they are. Only when the user asked for it; for a route that ended, prefer update_route with status done.",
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
}
