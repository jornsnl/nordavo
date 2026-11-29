import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/dashboard/page-header";
import { RoutesTable, type RouteLinkOptions } from "@/components/sales/routes-table";
import { ListSkeleton } from "@/components/ui/skeleton";
import { requireModule } from "@/lib/auth";
import type { RouteOverviewRow } from "@/lib/sales/routes";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Running routes",
};

export default function Page() {
  return (
    <>
      <PageHeader
        eyebrow="Sales"
        title="Running routes"
        description="What runs now in outreach: call lists, mail and LinkedIn campaigns and sequences. A route linked to a campaign, sequence or call list counts its leads, running leads and replies from it and ends by itself; a route without a link is kept by hand."
      />
      <Suspense fallback={<ListSkeleton rows={6} />}>
        <Routes />
      </Suspense>
    </>
  );
}

async function Routes() {
  const user = await requireModule("sales");
  const supabase = await createClient();
  const [routes, campaigns, sequences, callLists] = await Promise.all([
    supabase.from("sales_routes_overview").select("*").limit(1000),
    supabase.from("campaigns").select("id, name, provider, channel, status").order("name").limit(500),
    supabase.from("sequences").select("id, name, status").neq("status", "archived").order("name").limit(500),
    supabase.from("sales_views").select("id, name").eq("is_call_list", true).order("name").limit(500),
  ]);
  if (routes.error) {
    return <p className="rounded-xl border border-danger/20 bg-danger-bg px-3 py-2 text-sm text-danger">Could not load the routes.</p>;
  }
  const options: RouteLinkOptions = {
    campaigns: (campaigns.data ?? []).map((c) => ({ id: c.id, name: c.name, detail: `${c.provider}, ${c.channel}, ${c.status}` })),
    sequences: (sequences.data ?? []).map((s) => ({ id: s.id, name: s.name, detail: s.status })),
    callLists: (callLists.data ?? []).map((v) => ({ id: v.id, name: v.name, detail: null })),
  };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(new Date());
  return (
    <RoutesTable
      initialRows={(routes.data ?? []) as RouteOverviewRow[]}
      linkOptions={options}
      canLink={user.role === "admin"}
      today={today}
    />
  );
}
