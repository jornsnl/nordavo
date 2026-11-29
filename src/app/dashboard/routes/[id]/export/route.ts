import { connection } from "next/server";
import { requireModule } from "@/lib/auth";
import { chunk, fullName, linkedinUrl, toCsv } from "@/lib/gtm/lists";
import { createClient } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The API gives at most 1000 rows per request: read in pages.
const PAGE = 1000;

async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; offset < 50_000; offset += PAGE) {
    const { data, error } = await page(offset, offset + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

const HEADER = [
  "Company",
  "Domain",
  "Website",
  "City",
  "Company phone",
  "Company LinkedIn",
  "Contact",
  "Title",
  "Phone",
  "Phone type",
  "Email",
  "LinkedIn",
  "In the route since",
];

/**
 * The companies of one route as CSV, for Excel or to send to Max:
 *   GET /dashboard/routes/<id>/export
 * One row per contact; a company without contacts gets one row. Read with
 * the session of the signed-in team member, so RLS applies.
 */
export async function GET(_request: Request, ctx: RouteContext<"/dashboard/routes/[id]/export">) {
  await connection();
  await requireModule("sales");
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return new Response("Unknown route", { status: 404 });

  const supabase = await createClient();
  const { data: route } = await supabase.from("sales_routes").select("id, name").eq("id", id).maybeSingle();
  if (!route) return new Response("Unknown route", { status: 404 });

  const failed = () => new Response("Could not load the companies of the route", { status: 500 });
  let members: { company_id: string; since: string | null }[];
  try {
    members = await fetchAll((a, b) =>
      supabase.from("sales_route_companies").select("company_id, since").eq("route_id", id).order("company_id").range(a, b),
    );
  } catch {
    return failed();
  }
  const since = new Map(members.map((m) => [m.company_id, m.since]));
  const ids = [...since.keys()];

  type Company = { id: string; name: string; domain: string; website: string | null; city: string | null; general_phone: string | null; linkedin_url: string | null };
  type Contact = {
    company_id: string;
    first_name: string | null;
    last_name: string | null;
    full_name: string | null;
    title: string | null;
    phone: string | null;
    phone_type: string | null;
    email: string | null;
    linkedin_url: string | null;
    is_primary: boolean;
  };
  const companies: Company[] = [];
  const contacts: Contact[] = [];
  // In parts, so the list of ids stays within the length of a URL.
  try {
    for (const part of chunk(ids, 150)) {
      const [c, p] = await Promise.all([
        fetchAll((a, b) =>
          supabase.from("companies").select("id, name, domain, website, city, general_phone, linkedin_url").in("id", part).order("id").range(a, b),
        ),
        fetchAll((a, b) =>
          supabase
            .from("contacts")
            .select("company_id, first_name, last_name, full_name, title, phone, phone_type, email, linkedin_url, is_primary")
            .in("company_id", part)
            .order("id")
            .range(a, b),
        ),
      ]);
      companies.push(...c);
      contacts.push(...(p as Contact[]));
    }
  } catch {
    return failed();
  }

  const byCompany = new Map<string, Contact[]>();
  for (const p of contacts) {
    const list = byCompany.get(p.company_id) ?? [];
    list.push(p);
    byCompany.set(p.company_id, list);
  }
  companies.sort((a, b) => a.name.localeCompare(b.name, "nl"));

  const rows: (string | null)[][] = [];
  for (const c of companies) {
    const company = [c.name, c.domain, c.website, c.city, c.general_phone, linkedinUrl(c.linkedin_url)];
    const sinceDate = since.get(c.id)?.slice(0, 10) ?? null;
    // The primary contact first.
    const people = (byCompany.get(c.id) ?? []).sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
    if (people.length === 0) rows.push([...company, null, null, null, null, null, null, sinceDate]);
    for (const p of people) {
      rows.push([
        ...company,
        p.full_name || fullName(p.first_name, p.last_name) || null,
        p.title,
        p.phone,
        p.phone_type,
        p.email,
        linkedinUrl(p.linkedin_url),
        sinceDate,
      ]);
    }
  }

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(new Date());
  const slug = route.name.normalize("NFKD").replace(/[^\w-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "route";
  // A BOM so Excel reads the file as UTF-8.
  return new Response(`﻿${toCsv(HEADER, rows)}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="route-${slug.slice(0, 80)}-${today}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
