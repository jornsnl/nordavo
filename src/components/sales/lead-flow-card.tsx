import "server-only";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import { loadOccupancy } from "@/lib/sales/flow-data";
import { REPLY_WAITING, replyWaiting } from "@/lib/sales/routes";
import { bucketOption, isFree, occupancyText } from "@/lib/sales/triage";
import { createClient } from "@/lib/supabase/server";
import { LeadFlowControls } from "./lead-flow-controls";

/**
 * Where a lead is on the lead page (feedback Julius, round 4): its bucket or
 * flow, the campaigns, call lists and sequences it is or was in (channel,
 * since, until, replied), whether it is free, why this lead (the line on the call screen) and
 * the follow toggle. "Send to" moves it to another destination. An entry that
 * belongs to a running route names the route; a reply that nobody picked up
 * yet shows "Replied, waiting for you" (Julius takes replies over by hand).
 */
export async function LeadFlowCard({ companyId }: { companyId: string }) {
  const db = await createClient();
  const [{ data: company, error }, occupancy] = await Promise.all([
    db
      .from("companies")
      .select("id, prio_reason, followed_at, bucket, bucket_until, bucket_reason, bucket_changed_at, bucket_view_id, source_list, lead_status, pipeline_stage")
      .eq("id", companyId)
      .maybeSingle(),
    loadOccupancy(db, [companyId]),
  ]);
  if (error || !company) return null;
  const occ = occupancy.get(companyId) ?? [];
  const bucket = bucketOption(company.bucket);
  const free = isFree(company.bucket, occ);
  const routes = await routesFor(db, occ, company.bucket_view_id);

  return (
    <Card>
      <CardHeader
        title="Where this lead is"
        description={`Came in with ${company.source_list ?? "no list"}. In ${bucket.label} since ${formatDate(company.bucket_changed_at)}.`}
      />
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={bucket.tone}>{bucket.label}</Badge>
          <Badge tone={free ? "success" : "warning"}>{free ? "Free" : "Occupied"}</Badge>
          {company.bucket_until && <span className="text-sm text-muted">until {formatDate(company.bucket_until)}</span>}
          {company.bucket_reason && <span className="text-sm text-muted">{company.bucket_reason}</span>}
        </div>

        {occ.length > 0 && (
          <ul className="divide-y divide-border text-sm">
            {occ.map((o, i) => {
              const route = o.refId ? routes.get(`${o.kind}:${o.refId}`) : undefined;
              const waiting = replyWaiting(o, company);
              return (
                <li key={`${o.kind}-${o.label}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={o.active || waiting ? "font-medium text-ink" : "text-muted"}>{occupancyText(o)}</span>
                    {route && <span className="text-xs text-muted">Route: {route}</span>}
                    {waiting && <Badge tone="warning">{REPLY_WAITING}</Badge>}
                  </span>
                  <span className="text-xs text-muted">
                    since {formatDate(o.since)}
                    {o.repliedAt ? ` · replied ${formatDate(o.repliedAt)}` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        <LeadFlowControls
          companyId={company.id}
          prioReason={company.prio_reason}
          followed={Boolean(company.followed_at)}
        />
      </CardBody>
    </Card>
  );
}

/** The running routes linked to the campaigns, sequences and call list of this lead, by "kind:ref". */
async function routesFor(
  db: Awaited<ReturnType<typeof createClient>>,
  occ: { kind: string; refId?: string | null }[],
  viewId: string | null,
): Promise<Map<string, string>> {
  const campaigns = occ.filter((o) => o.kind === "campaign" && o.refId).map((o) => o.refId as string);
  const sequences = occ.filter((o) => o.kind === "sequence" && o.refId).map((o) => o.refId as string);
  const filters = [
    campaigns.length ? `campaign_id.in.(${campaigns.join(",")})` : null,
    sequences.length ? `sequence_id.in.(${sequences.join(",")})` : null,
    viewId ? `view_id.eq.${viewId}` : null,
  ].filter(Boolean);
  const out = new Map<string, string>();
  if (filters.length === 0) return out;
  const { data } = await db.from("sales_routes").select("name, campaign_id, sequence_id, view_id").or(filters.join(",")).limit(50);
  for (const r of data ?? []) {
    if (r.campaign_id) out.set(`campaign:${r.campaign_id}`, r.name);
    if (r.sequence_id) out.set(`sequence:${r.sequence_id}`, r.name);
    if (r.view_id) out.set(`call_list:${r.view_id}`, r.name);
  }
  return out;
}
