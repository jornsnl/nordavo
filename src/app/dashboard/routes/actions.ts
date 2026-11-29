"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireModule } from "@/lib/auth";
import {
  changesLink,
  mergeRoute,
  newRouteSchema,
  routePatchSchema,
  routeRuleError,
  type RouteOverviewRow,
} from "@/lib/sales/routes";
import { createClient } from "@/lib/supabase/server";

// Running routes: add, change and delete rows straight in the table.
// Changes in the portal are logged on the row with source handmatig; Claude
// writes with source claude (src/lib/mcp/routes-tools.ts). The link to a
// campaign, sequence or call list is for admins only (the database checks it
// too, sales_routes_guard). The saved row comes back from the overview, with
// the counts of the link.

type Result = { ok: true; row?: RouteOverviewRow } | { ok: false; error: string };

const PATH = "/dashboard/routes";
const ADMIN_ONLY = "Only an admin can link a route to a campaign, sequence or call list.";

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Check the value.";
}

function saveError(message: string | undefined, fallback: string): string {
  if (!message) return fallback;
  if (/not a call list/i.test(message)) return "That saved view is not a call list.";
  if (/sales_routes_one_link/.test(message)) return "A route links to at most one: a campaign, a sequence or a call list.";
  if (/Only an admin/i.test(message)) return ADMIN_ONLY;
  if (/foreign key/i.test(message)) return "That campaign, sequence, call list or route does not exist.";
  return fallback;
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

export async function deleteRouteAction(id: string): Promise<Result> {
  await requireModule("sales");
  if (!z.guid().safeParse(id).success) return { ok: false, error: "Unknown route." };
  const supabase = await createClient();
  const { error } = await supabase.from("sales_routes").delete().eq("id", id);
  if (error) return { ok: false, error: "Could not delete the route." };
  revalidatePath(PATH);
  return { ok: true };
}
