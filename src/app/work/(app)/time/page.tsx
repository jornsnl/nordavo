import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Clock, Download, Users } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { ListSkeleton } from "@/components/ui/skeleton";
import { TimeEntryActions, TimeEntryForm } from "@/components/work/time-forms";
import { deleteTimeAction, logTimeAction, updateTimeAction } from "@/app/work/time-actions";
import { requireWorkUser } from "@/lib/work/data";
import { addDays, dayLabel, formatMinutes, isDay, monthLabel, monthStart, shiftMonth, todayIn, weekDays, weekStart } from "@/lib/work/hours";
import { listMyWeek, listTimeAdminWorkspaces, listTimeProjects } from "@/lib/work/time-data";

export const metadata: Metadata = { title: "My time" };

type Search = { week?: string | string[] };

export default function MyTimePage({ searchParams }: { searchParams: Promise<Search> }) {
  return (
    <>
      <PageHeader
        eyebrow="Work"
        title="My time"
        description="Log what you worked on. Type the hours (1,5 or 1:30) or a start and end time."
      />
      <Suspense fallback={<ListSkeleton rows={6} />}>
        <MyTime searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function MyTime({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const user = await requireWorkUser();
  const today = todayIn(user.timeZone);
  const asked = Array.isArray(params.week) ? params.week[0] : params.week;
  const monday = weekStart(isDay(asked) ? asked : today);
  const [projects, entries, adminWorkspaces] = await Promise.all([listTimeProjects(), listMyWeek(monday), listTimeAdminWorkspaces()]);
  const options = projects.map((p) => ({ id: p.id, label: p.label }));
  const days = weekDays(monday);
  const weekTotal = entries.reduce((sum, e) => sum + e.minutes, 0);
  const isThisWeek = monday === weekStart(today);
  // The month of the week on screen, and the month before (handy at the start of a month).
  const shownMonth = monthStart(monday)!;
  const exportMonths = [shownMonth, shiftMonth(shownMonth, -1)];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {exportMonths.map((m) => (
          <ButtonLink key={m} href={`/work/time/export?month=${m.slice(0, 7)}`} variant="secondary" size="sm" prefetch={false}>
            <Download aria-hidden="true" />
            Export my hours, {monthLabel(m)}
          </ButtonLink>
        ))}
        {adminWorkspaces.map((w) => (
          <ButtonLink key={w.id} href={`/work/w/${w.slug}/time`} variant="secondary" size="sm">
            <Users aria-hidden="true" />
            Team hours {adminWorkspaces.length > 1 ? w.name : ""}
          </ButtonLink>
        ))}
      </div>

      <Card>
        <CardBody className="py-5">
          {options.length === 0 ? (
            <p className="text-sm text-muted">You need access to a project in a shared workspace before you can log time.</p>
          ) : (
            <TimeEntryForm action={logTimeAction} projects={options} today={today} />
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <Clock className="size-4 text-brand-600" aria-hidden="true" />
              Week of {dayLabel(monday)}
            </span>
          }
          description={`Total ${formatMinutes(weekTotal)} hours`}
          actions={
            <>
              <ButtonLink href={`/work/time?week=${addDays(monday, -7)}`} variant="ghost" size="sm" aria-label="Previous week">
                <ChevronLeft aria-hidden="true" />
              </ButtonLink>
              {!isThisWeek && (
                <ButtonLink href="/work/time" variant="secondary" size="sm">
                  This week
                </ButtonLink>
              )}
              <ButtonLink href={`/work/time?week=${addDays(monday, 7)}`} variant="ghost" size="sm" aria-label="Next week">
                <ChevronRight aria-hidden="true" />
              </ButtonLink>
            </>
          }
        />
        <ul className="divide-y divide-border">
          {days.map((day) => {
            const list = entries.filter((e) => e.day === day);
            const total = list.reduce((sum, e) => sum + e.minutes, 0);
            if (list.length === 0 && day > today) return null;
            return (
              <li key={day} className="px-4 py-3 sm:px-5">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className={`text-sm font-semibold ${day === today ? "text-brand-700" : "text-ink"}`}>
                    {dayLabel(day)}
                    {day === today && <span className="ml-2 text-xs font-normal text-muted">today</span>}
                  </h3>
                  <span className="font-mono text-sm tabular-nums text-ink">{total > 0 ? formatMinutes(total) : "–"}</span>
                </div>
                {list.length > 0 && (
                  <ul className="mt-2 space-y-2">
                    {list.map((e) => (
                      <li key={e.id} className="flex items-start gap-3 rounded-xl bg-slate-50 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm whitespace-pre-line text-ink">{e.description}</p>
                          <p className="mt-0.5 text-xs text-muted">
                            {e.projectName}
                            {e.taskId && e.taskTitle && (
                              <>
                                {" · "}
                                <Link href={`/work/tasks/${e.taskId}`} className="underline hover:no-underline">
                                  {e.taskTitle}
                                </Link>
                              </>
                            )}
                            {e.start && e.end && ` · ${e.start} to ${e.end}`}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-sm tabular-nums text-ink">{formatMinutes(e.minutes)}</span>
                        <TimeEntryActions
                          entryId={e.id}
                          locked={e.locked}
                          values={e}
                          projects={projects
                            .filter((o) => o.workspaceId === e.workspaceId)
                            .map((o) => ({ id: o.id, label: o.label }))
                            .concat(e.projectId && !options.some((o) => o.id === e.projectId) ? [{ id: e.projectId, label: e.projectName }] : [])}
                          today={today}
                          updateAction={updateTimeAction.bind(null, e.id)}
                          deleteAction={deleteTimeAction.bind(null, e.id)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
