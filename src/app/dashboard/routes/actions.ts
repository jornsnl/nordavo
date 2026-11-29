"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireModule } from "@/lib/auth";
import {
  changesLink,
  mergeRoute,
  newRouteSchema,
  parseCompanyLines,
  routePatchSchema,
  routeRuleError,
  type RouteOverviewRow,
} from "@/lib/sales/routes";
import type { ProcessRouteResult } from "@/lib/sales/routes-database";
import { createClient } from "@/lib/supabase/server";

// Routes: add, change and delete rows straight in the table, fill a route
// without a link with companies of its own, and mark a route processed.
// Changes in the portal are logged on the row with source handmatig; Claude
// writes with source claude (src/lib/mcp/routes-tools.ts). The link to a
// campaign, sequence or call list is for admins only (the database checks it
// too, sales_routes_guard). The saved row comes back from the overview, with
// the counts of the link or of its own companies.

type Result = { ok: true; row?: RouteOverviewRow } | { ok: false; error: string };

const PATH = "/dashboard/routes";
const ADMIN_ONLY = "Only an admin can link a route to a campaign, sequence or call list.";

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Check the value.";
}

function saveError(message: string | undefined, fallback: string): string {
  if (!message) return fallback;
  if (/not a call list/i.test(message)) return "That saved view is not a call list.";
  // Every campaign and sequence has its own route already; the message names it.
  if (/already has the route/i.test(message)) return message.replace(/^.*?(The (campaign|sequence) already has the route)/, "$1") + ".";
  if (/sales_routes_one_link/.test(message)) return "A route links to at most one: a campaign, a sequence or a call list.";
  if (/Only an admin/i.test(message)) return ADMIN_ONLY;
  if (/Mark the route as processed/i.test(message)) return "A route becomes done only when you mark it as processed.";
  if (/Only the daily run or processing ends a route/i.test(message)) return "A route becomes done only when you mark it as processed.";
  if (/Unknown route type/i.test(message)) return "Unknown route type: pick one from the list, or add it in Settings, Sales lists.";
  if (/has companies of its own/i.test(message)) return "This route has companies of its own. Remove them first, then link it.";
  if (/foreign key/i.test(message)) return "That campaign, sequence, call list or route does not exist.";
  return fallback;
}

/** The messages of the route functions (sales_add_route_members, sales_process_route), in plain words. */
function routeError(message: string | undefined, fallback: string): string {
  if (!message) return fallback;
  if (/Route not found/i.test(message)) return "This route no longer exists.";
  if (/already processed/i.test(message)) return "This route is already processed.";
  if (/The route .* is done/i.test(message)) return "This route is done: its companies no longer change.";
  if (/takes its companies from its campaign/i.test(message))
    return "This route takes its companies from its campaign, sequence or call list. Add them there.";
  if (/No access to sales/i.test(message)) return "You have no access to Sales.";
  if (/At most 5000/i.test(message)) return "At most 5000 companies at once.";
  if (/still wait for you/i.test(message)) return `${message}. Handle those replies first, or process anyway.`;
  return saveError(message, fallback);
}

type Db = Awaited<ReturnType<typeof createClient>>;

async function overviewRow(supabase: Db, id: string): Promise<RouteOverviewRow | null> {
  const { data } = await supabase.from("sales_routes_overview").select("*").eq("id", id).maybeSingle();
  return data ?? null;
}

export async function addRouteAction(input: unknown): Promise<Result> {
  const user = await requireModule("sales");
  const parsed = newRouteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  if (changesLink(parsed.data) && user.role !== "admin") return { ok: false, error: ADMIN_ONLY };
  const rule = routeRuleError(mergeRoute(null, parsed.data));
  if (rule) return { ok: false, error: rule };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sales_routes")
    .insert({ ...parsed.data, created_by: user.id, updated_by: user.id, created_source: "handmatig", updated_source: "handmatig" })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: saveError(error?.message, "Could not add the route.") };
  revalidatePath(PATH);
  return { ok: true, row: (await overviewRow(supabase, data.id)) ?? undefined };
}

export async function updateRouteAction(id: string, patch: unknown): Promise<Result> {
  const user = await requireModule("sales");
  if (!z.guid().safeParse(id).success) return { ok: false, error: "Unknown route." };
  const parsed = routePatchSchema.safeParse(patch);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const supabase = await createClient();
  const { data: current } = await supabase.from("sales_routes").select("*").eq("id", id).maybeSingle();
  if (!current) return { ok: false, error: "This route no longer exists." };
  if (changesLink(parsed.data, current) && user.role !== "admin") return { ok: false, error: ADMIN_ONLY };
  const rule = routeRuleError(mergeRoute(current, parsed.data));
  if (rule) return { ok: false, error: rule };
  const { data, error } = await supabase
    .from("sales_routes")
    .update({ ...parsed.data, updated_by: user.id, updated_source: "handmatig" })
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error) return { ok: false, error: saveError(error.message, "Could not save the change.") };
  if (!data) return { ok: false, error: "This route no longer exists." };
  revalidatePath(PATH);
  return { ok: true, row: (await overviewRow(supabase, id)) ?? undefined };
}

// ---------------------------------------------------------------------------
// Companies of a route of its own
// ---------------------------------------------------------------------------

export type AddCompaniesResult =
  | {
      ok: true;
      added: number;
      /** Found but not added, with the reason (occupied, do not contact, already in the route). */
      skipped: { name: string; reason: string }[];
      /** Lines that match no company. */
      notFound: string[];
      row?: RouteOverviewRow;
    }
  | { ok: false; error: string };

export type RemoveCompaniesResult =
  | { ok: true; removed: number; notInRoute: number; notFound: string[]; row?: RouteOverviewRow }
  | { ok: false; error: string };

const MAX_LINES = 2000;
// Only plain domains go into the query; anything else cannot be a domain and is not found.
const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

type Found = { ids: string[]; names: Map<string, string>; notFound: string[] };

/** Looks the pasted lines up by domain or alias domain. */
async function findCompanies(supabase: Db, text: string): Promise<Found | { error: string }> {
  const keys = parseCompanyLines(text);
  if (keys.length === 0) return { error: "Paste at least one domain, website or mail address." };
  if (keys.length > MAX_LINES) return { error: `At most ${MAX_LINES} lines at once.` };
  const domains = keys.filter((k) => DOMAIN_RE.test(k));
  const byKey = new Map<string, string>();
  const names = new Map<string, string>();
  for (let i = 0; i < domains.length; i += 100) {
    const part = domains.slice(i, i + 100);
    const { data, error } = await supabase
      .from("companies")
      .select("id, name, domain, alias_domains")
      .or(`domain.in.(${part.join(",")}),alias_domains.ov.{${part.join(",")}}`)
      .limit(1000);
    if (error) return { error: "Could not look the companies up." };
    for (const c of data ?? []) {
      names.set(c.id, c.name);
      for (const k of part) {
        if (byKey.has(k)) continue;
        if (c.domain?.toLowerCase() === k || (c.alias_domains ?? []).some((a) => a.toLowerCase() === k)) byKey.set(k, c.id);
      }
    }
  }
  return {
    ids: [...new Set(byKey.values())],
    names,
    notFound: keys.filter((k) => !byKey.has(k)),
  };
}

const companiesSchema = z.object({
  text: z.string().max(200_000, { error: "That is too much text at once." }),
  force: z.boolean().default(false),
});

/** Adds pasted companies to a route without a link (sales_add_route_members). Occupied ones only with force. */
export async function addCompaniesAction(id: string, input: unknown): Promise<AddCompaniesResult> {
  const user = await requireModule("sales");
  if (!z.guid().safeParse(id).success) return { ok: false, error: "Unknown route." };
  const parsed = companiesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const supabase = await createClient();
  const found = await findCompanies(supabase, parsed.data.text);
  if ("error" in found) return { ok: false, error: found.error };
  if (found.ids.length === 0) return { ok: true, added: 0, skipped: [], notFound: found.notFound };
  const { data, error } = await supabase.rpc("sales_add_route_members", {
    p_route: id,
    p_companies: found.ids,
    p_force: parsed.data.force,
    p_source: "handmatig",
    p_actor: user.id,
  });
  if (error || !data) return { ok: false, error: routeError(error?.message, "Could not add the companies.") };
  revalidatePath(PATH);
  return {
    ok: true,
    added: data.added,
    skipped: data.skipped.map((s) => ({ name: s.name ?? found.names.get(s.company_id) ?? "Unknown company", reason: s.reason })),
    notFound: found.notFound,
    row: (await overviewRow(supabase, id)) ?? undefined,
  };
}

/** Takes pasted companies out of a route without a link (sales_remove_route_members). */
export async function removeCompaniesAction(id: string, input: unknown): Promise<RemoveCompaniesResult> {
  const user = await requireModule("sales");
  if (!z.guid().safeParse(id).success) return { ok: false, error: "Unknown route." };
  const parsed = companiesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const supabase = await createClient();
  const found = await findCompanies(supabase, parsed.data.text);
  if ("error" in found) return { ok: false, error: found.error };
  if (found.ids.length === 0) return { ok: true, removed: 0, notInRoute: 0, notFound: found.notFound };
  const { data, error } = await supabase.rpc("sales_remove_route_members", {
    p_route: id,
    p_companies: found.ids,
    p_source: "handmatig",
    p_actor: user.id,
  });
  if (error || !data) return { ok: false, error: routeError(error?.message, "Could not remove the companies.") };
  revalidatePath(PATH);
  return {
    ok: true,
    removed: data.removed,
    notInRoute: found.ids.length - data.removed,
    notFound: found.notFound,
    row: (await overviewRow(supabase, id)) ?? undefined,
  };
}

// ---------------------------------------------------------------------------
// Processing: only now the companies without a reply get after_end
// ---------------------------------------------------------------------------

export type ProcessResult =
  | { ok: true; result: ProcessRouteResult; row?: RouteOverviewRow }
  /** openReplies: replies still wait; the same call with force processes anyway. */
  | { ok: false; error: string; openReplies?: boolean };

/** Marks a route processed (sales_process_route): after_end for the companies without a reply, and the route is done. */
export async function processRouteAction(id: string, force = false): Promise<ProcessResult> {
  const user = await requireModule("sales");
  if (!z.guid().safeParse(id).success) return { ok: false, error: "Unknown route." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("sales_process_route", {
    p_route: id,
    p_force: force === true,
    p_source: "handmatig",
    p_actor: user.id,
  });
  if (error || !data) {
    const openReplies = error?.hint === "open_replies";
    return { ok: false, error: routeError(error?.message, "Could not process the route."), openReplies };
  }
  revalidatePath(PATH);
  // The companies changed bucket or lead status.
  revalidatePath("/dashboard/leads");
  return { ok: true, result: data, row: (await overviewRow(supabase, id)) ?? undefined };
}

export async function deleteRouteAction(id: string): Promise<Result> {
  await requireModule("sales");
  if (!z.guid().safeParse(id).success) return { ok: false, error: "Unknown route." };
  const supabase = await createClient();
  const { error } = await supabase.from("sales_routes").delete().eq("id", id);
  if (error) return { ok: false, error: "Could not delete the route." };
  revalidatePath(PATH);
  return { ok: true };
}
