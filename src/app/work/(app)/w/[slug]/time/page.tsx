import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCheck, ChevronLeft, ChevronRight, Clock, Download, RotateCcw } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyState } from "@/components/dashboard/empty-state";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ListSkeleton } from "@/components/ui/skeleton";
import { ActionButton, RateForm } from "@/components/work/time-forms";
import { approveMonthAction, reopenMonthAction, setRateAction } from "@/app/work/time-actions";
import { getWorkspace, listMembers, requireWorkUser } from "@/lib/work/data";
import { dayLabel, formatMinutes, formatMoney, monthLabel, monthStart, shiftMonth, todayIn } from "@/lib/work/hours";
import { getMonthReport, listMonthEntries, listRates } from "@/lib/work/time-data";

export const metadata: Metadata = { title: "Team hours" };

type Search = { month?: string | string[]; person?: string | string[] };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default function TeamTimePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Search> }) {
  return (
    <Suspense fallback={<ListSkeleton rows={6} />}>
      <TeamTime params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function TeamTime({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Search> }) {
  const { slug } = await params;
  const search = await searchParams;
  const user = await requireWorkUser();
  const workspace = await getWorkspace(slug);
  if (workspace.kind !== "shared") notFound();
  const isAdmin = workspace.role === "admin";
  const today = todayIn(user.timeZone);
  const month = monthStart(first(search.month)) ?? monthStart(today)!;
  const monthParam = month.slice(0, 7);
  const person = first(search.person);

  const [report, rates, members] = await Promise.all([
    getMonthReport(workspace.id, month),
    isAdmin ? listRates(workspace.id) : Promise.resolve([]),
    isAdmin ? listMembers(workspace.id) : Promise.resolve([]),
  ]);
  const selected = report.people.find((p) => p.user_id === person) ?? null;
  const entries = selected ? await listMonthEntries(workspace.id, month, selected.user_id) : [];
  const total = report.people.reduce((sum, p) => sum + p.minutes, 0);
  const base = `/work/w/${slug}/time`;
  const href = (m: string, p?: string | null) => `${base}?month=${m.slice(0, 7)}${p ? `&person=${p}` : ""}`;
  const names = new Map(members.map((m) => [m.id, m.name]));

  return (
    <>
      <PageHeader
        eyebrow={workspace.name}
        title="Team hours"
        description={
          isAdmin
            ? "Hours per person and project. Freelancers with an hourly rate get approved per month; the team just logs."
            : "Your hours in this workspace per month."
        }
        actions={
          <>
            <ButtonLink href="/work/time" variant="secondary">
              <Clock aria-hidden="true" />
              My time
            </ButtonLink>
            {isAdmin && (
              <ButtonLink href={`${base}/export?month=${monthParam}`} variant="secondary" prefetch={false}>
                <Download aria-hidden="true" />
                Export CSV
              </ButtonLink>
            )}
          </>
        }
      />

      <div className="space-y-5">
        <Card>
          <CardHeader
            title={monthLabel(month)}
            description={`Total ${formatMinutes(total)} hours`}
            actions={
              <>
                <ButtonLink href={href(shiftMonth(month, -1))} variant="ghost" size="sm" aria-label="Previous month">
                  <ChevronLeft aria-hidden="true" />
                </ButtonLink>
                <ButtonLink href={href(shiftMonth(month, 1))} variant="ghost" size="sm" aria-label="Next month">
                  <ChevronRight aria-hidden="true" />
                </ButtonLink>
              </>
            }
          />
          {report.people.length === 0 ? (
            <CardBody>
              <EmptyState icon={Clock} title="No hours this month" description="Hours logged in this workspace show up here." />
            </CardBody>
          ) : (
            <ul className="divide-y divide-border">
              {report.people.map((p) => {
                const approved = p.approval;
                const amount = approved ? approved.amount : p.amount;
                const currency = approved ? approved.currency : p.currency ?? p.rate?.currency ?? null;
                return (
                  <li key={p.user_id} className="px-4 py-3 sm:px-5">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <Link href={href(month, p.user_id)} className="min-w-40 flex-1 font-medium text-brand-900 hover:underline">
                        {p.person.name}
                      </Link>
                      <span className="font-mono text-sm tabular-nums">{formatMinutes(p.minutes)} h</span>
                      {p.has_rate && (
                        <>
                          <span className="text-sm text-muted">
                            {p.rate ? `${formatMoney(p.rate.hourly_rate, p.rate.currency)}/h` : "No rate"}
                          </span>
                          {currency && <span className="text-sm font-semibold tabular-nums">{formatMoney(amount, currency)}</span>}
                          {approved ? (
                            <Badge tone="success">Approved {dayLabel(approved.approved_at.slice(0, 10))}</Badge>
                          ) : p.unrated_minutes > 0 ? (
                            <Badge tone="warning">{formatMinutes(p.unrated_minutes)} h without a rate</Badge>
                          ) : (
                            <Badge tone="neutral">Open</Badge>
                          )}
                          {isAdmin &&
                            (approved ? (
                              <ActionButton
                                action={reopenMonthAction.bind(null, workspace.id, p.user_id, monthParam)}
                                label="Reopen"
                                icon={<RotateCcw aria-hidden="true" />}
                                confirm={`Reopen ${monthLabel(month)} for ${p.person.name}? The entries can be changed again.`}
                              />
                            ) : (
                              p.minutes > 0 && (
                                <ActionButton
                                  action={approveMonthAction.bind(null, workspace.id, p.user_id, monthParam)}
                                  label="Approve month"
                                  icon={<CheckCheck aria-hidden="true" />}
                                  variant="primary"
                                  confirm={`Approve ${formatMinutes(p.minutes)} hours of ${p.person.name} for ${monthLabel(month)}? The month gets locked.`}
                                />
                              )
                            ))}
                        </>
                      )}
                    </div>
                    {p.projects.length > 0 && (
                      <p className="mt-1 text-xs text-muted">
                        {p.projects
                          .map((pr) => `${pr.project_id ? report.projectNames.get(pr.project_id) ?? "Project" : "No project"} ${formatMinutes(pr.minutes)}`)
                          .join(" · ")}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {selected && (
          <Card>
            <CardHeader
              title={`${selected.person.name}, ${monthLabel(month)}`}
              description={`${entries.length} entries, ${formatMinutes(selected.minutes)} hours. Start and end times are in ${selected.person.name}'s own time zone.`}
              actions={
                <ButtonLink href={href(month)} variant="ghost" size="sm">
                  Close
                </ButtonLink>
              }
            />
            <ul className="divide-y divide-border">
              {entries.map((e) => (
                <li key={e.id} className="flex items-start gap-3 px-4 py-2.5 sm:px-5">
                  <span className="w-24 shrink-0 text-sm text-muted">{dayLabel(e.day)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm whitespace-pre-line text-ink">{e.description}</p>
                    <p className="text-xs text-muted">
                      {e.projectName}
                      {e.taskTitle && ` · ${e.taskTitle}`}
                      {e.start && e.end && ` · ${e.start} to ${e.end}`}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-sm tabular-nums">{formatMinutes(e.minutes)}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {isAdmin && (
          <Card>
            <CardHeader
              title="Hourly rates"
              description="Only for freelancers. People with a rate get the monthly approval; only admins and the person see the rate."
            />
            <CardBody className="space-y-5">
              <RateForm
                action={setRateAction.bind(null, workspace.id)}
                people={members.filter((m) => !m.deactivatedAt).map((m) => ({ id: m.id, name: m.name }))}
                today={today}
              />
              {rates.length > 0 && (
                <ul className="divide-y divide-border rounded-xl border border-border text-sm">
                  {rates.map((r) => (
                    <li key={`${r.user_id}-${r.valid_from}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                      <span className="flex-1 font-medium">{names.get(r.user_id) ?? "Someone"}</span>
                      <span className="tabular-nums">{formatMoney(Number(r.hourly_rate), r.currency)}/h</span>
                      <span className="text-muted">from {dayLabel(r.valid_from)} {r.valid_from.slice(0, 4)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        )}
      </div>
    </>
  );
}
