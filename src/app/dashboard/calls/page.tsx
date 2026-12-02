import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowLeft, BarChart3, Flame, ListChecks, Phone, Route, Sheet } from "lucide-react";
import { EmptyState } from "@/components/dashboard/empty-state";
import { PageHeader } from "@/components/dashboard/page-header";
import { CallScreen } from "@/components/calls/call-screen";
import { CallSheet } from "@/components/calls/call-sheet";
import { ViewSwitch } from "@/components/calls/view-switch";
import { loadListSheet, loadPipelineSheet } from "@/lib/sales/call-sheet-data";
import { dueGroup, workStages } from "@/lib/sales/pipeline-work";
import { amsterdamDate } from "@/lib/sales/status";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { ListSkeleton } from "@/components/ui/skeleton";
import { requireModule } from "@/lib/auth";
import { loadBookingLinks } from "@/lib/sales/booking-data";
import { callOptions, loadOutcomeButtons } from "@/lib/sales/call-session";
import { loadViews } from "@/lib/sales/data";
import { countCallLists, type QueueScope } from "@/lib/sales/queue";
import { createClient } from "@/lib/supabase/server";
import {
  addTeamContact,
  cancelTeamBooking,
  claimTeamSheetContact,
  editTeamContact,
  finishTeamBooking,
  logTeamCall,
  logTeamSheetCall,
  logTeamSheetTouch,
  markTeamPhone,
  releaseTeamCall,
  reloadTeamSheetRow,
  skipTeamCall,
  startTeamBooking,
  startTeamCalls,
  teamBookingStatus,
  teamSheetHistory,
  undoTeamCall,
  undoTeamSheetCall,
} from "./actions";

export const metadata: Metadata = {
  title: "Calls",
};

export default function Page({ searchParams }: PageProps<"/dashboard/calls">) {
  return (
    <>
      <PageHeader
        eyebrow="Sales"
        title="Calls"
        description="Call your warm leads on the Pipeline sheet, or a call list and the sequence calls due today. Every outcome is saved at once."
      />
      <Suspense fallback={<ListSkeleton rows={4} />}>
        <Calls searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function Calls({ searchParams }: { searchParams: PageProps<"/dashboard/calls">["searchParams"] }) {
  const user = await requireModule("sales");
  const params = await searchParams;
  const list = typeof params.list === "string" ? params.list : undefined;
  const db = await createClient();
  const views = await loadViews(db, "contacts", { callListsOnly: true });

  if (list === "pipeline") {
    const [sheet, profile, outcomes, options, bookingLinks] = await Promise.all([
      loadPipelineSheet(db, user.id),
      db.from("profiles").select("dial_template").eq("id", user.id).maybeSingle(),
      loadOutcomeButtons(db),
      callOptions({ db, callerId: null, actorId: user.id }),
      loadBookingLinks(db),
    ]);
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/dashboard/calls" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted hover:text-brand-700">
            <ArrowLeft className="size-4" aria-hidden="true" />
            All lists
          </Link>
          <p className="font-display text-base font-semibold text-brand-900">Pipeline</p>
          <ButtonLink href="/dashboard/pipeline" variant="secondary" size="sm">
            Pipeline overview
          </ButtonLink>
        </div>
        {sheet.withoutContacts.length > 0 && (
          <p className="rounded-xl border border-amber-600/20 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            {sheet.withoutContacts.length} {sheet.withoutContacts.length === 1 ? "company in the pipeline has" : "companies in the pipeline have"} no contact
            person, so {sheet.withoutContacts.length === 1 ? "it is" : "they are"} not on this sheet:{" "}
            {sheet.withoutContacts.slice(0, 8).map((c, i) => (
              <span key={c.id}>
                {i > 0 && ", "}
                <Link href={`/dashboard/leads/${c.id}`} className="font-medium underline">
                  {c.name}
                </Link>
              </span>
            ))}
            {sheet.withoutContacts.length > 8 && ` and ${sheet.withoutContacts.length - 8} more`}.
          </p>
        )}
        <CallSheet
          kind="pipeline"
          rows={sheet.rows}
          dialTemplate={profile.error ? null : (profile.data?.dial_template ?? null)}
          leadLinks
          callHref={null}
          outcomes={outcomes}
          options={options}
          booking={bookingLinks.length > 0 ? { links: bookingLinks, callerId: null } : null}
          actions={{
            startBooking: startTeamBooking,
            claim: claimTeamSheetContact,
            release: releaseTeamCall,
            log: logTeamSheetCall.bind(null, "pipeline"),
            undo: undoTeamSheetCall.bind(null, "pipeline"),
            history: teamSheetHistory,
            reload: reloadTeamSheetRow.bind(null, "pipeline"),
            touch: logTeamSheetTouch.bind(null, "pipeline"),
            contacts: { edit: editTeamContact, markPhone: markTeamPhone, add: addTeamContact },
          }}
        />
      </div>
    );
  }

  const scope: QueueScope | null =
    list === "sequence"
      ? { kind: "sequence" }
      : list && uuid.test(list) && views.some((v) => v.id === list)
        ? { kind: "list", listId: list }
        : null;

  if (scope) {
    const name = scope.kind === "sequence" ? "Sequence calls due today" : views.find((v) => v.id === list)?.name;
    const asSheet = scope.kind === "list" && params.view === "sheet";
    if (asSheet && scope.kind === "list") {
      const [sheet, profile, outcomes, options, bookingLinks] = await Promise.all([
        loadListSheet(db, scope.listId, user.id),
        db.from("profiles").select("dial_template").eq("id", user.id).maybeSingle(),
        loadOutcomeButtons(db),
        callOptions({ db, callerId: null, actorId: user.id }),
        loadBookingLinks(db),
      ]);
      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link href="/dashboard/calls" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted hover:text-brand-700">
              <ArrowLeft className="size-4" aria-hidden="true" />
              All lists
            </Link>
            <p className="font-display text-base font-semibold text-brand-900">{name}</p>
            <ViewSwitch screenHref={`/dashboard/calls?list=${scope.listId}`} sheetHref={`/dashboard/calls?list=${scope.listId}&view=sheet`} active="sheet" />
          </div>
          <CallSheet
            rows={sheet?.rows ?? []}
            dialTemplate={profile.error ? null : (profile.data?.dial_template ?? null)}
            leadLinks
            callHref={`/dashboard/calls?list=${scope.listId}`}
            outcomes={outcomes}
            options={options}
            booking={bookingLinks.length > 0 ? { links: bookingLinks, callerId: null } : null}
            actions={{
              startBooking: startTeamBooking,
              claim: claimTeamSheetContact,
              release: releaseTeamCall,
              log: logTeamSheetCall.bind(null, scope.listId),
              undo: undoTeamSheetCall.bind(null, scope.listId),
              history: teamSheetHistory,
              reload: reloadTeamSheetRow.bind(null, scope.listId),
              touch: logTeamSheetTouch.bind(null, scope.listId),
              contacts: { edit: editTeamContact, markPhone: markTeamPhone, add: addTeamContact },
            }}
          />
        </div>
      );
    }
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/dashboard/calls"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted hover:text-brand-700"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            All lists
          </Link>
          <p className="font-display text-base font-semibold text-brand-900">{name}</p>
          {scope.kind === "list" && (
            <ViewSwitch screenHref={`/dashboard/calls?list=${scope.listId}`} sheetHref={`/dashboard/calls?list=${scope.listId}&view=sheet`} active="screen" />
          )}
        </div>
        <CallScreen
          key={list}
          emptyText={
            scope.kind === "sequence"
              ? "No sequence call steps are due today, or the contacts are open elsewhere, called today or not callable."
              : "Everyone on this list is called today, open with someone else, assigned to a caller, waiting for a call back or not callable."
          }
          actions={{
            start: startTeamCalls.bind(null, scope),
            log: logTeamCall.bind(null, scope),
            skip: skipTeamCall.bind(null, scope),
            release: releaseTeamCall,
            undo: undoTeamCall.bind(null, scope),
            booking: {
              start: startTeamBooking,
              status: teamBookingStatus,
              finish: finishTeamBooking.bind(null, scope),
              cancel: cancelTeamBooking,
            },
            contacts: { edit: editTeamContact, markPhone: markTeamPhone, add: addTeamContact },
          }}
        />
      </div>
    );
  }

  const [counts, pipelineCompanies] = await Promise.all([
    countCallLists(
      db,
      views.map((v) => ({ id: v.id, name: v.name, config: v.config })),
      user.id,
    ),
    db.from("companies").select("next_action_date").in("pipeline_stage", workStages).limit(5000),
  ]);
  const today = amsterdamDate();
  const pipelineDue = (pipelineCompanies.data ?? []).filter((c) => ["overdue", "today"].includes(dueGroup(c.next_action_date, today))).length;
  const pipelineTotal = pipelineCompanies.data?.length ?? 0;

  return (
    <div className="space-y-6">
      <Card>
        <CardBody className="flex flex-wrap items-center justify-between gap-4 py-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-brand-900">
              <Flame className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="font-medium text-ink">Pipeline</p>
              <p className="text-sm text-muted">
                {pipelineTotal === 0
                  ? "No warm leads in the pipeline"
                  : `${pipelineDue} due today or overdue · ${pipelineTotal} warm ${pipelineTotal === 1 ? "lead" : "leads"}`}
              </p>
            </div>
          </div>
          <ButtonLink href="/dashboard/calls?list=pipeline" variant={pipelineDue ? "primary" : "secondary"} className="max-sm:w-full">
            <Sheet aria-hidden="true" />
            Work the pipeline
          </ButtonLink>
        </CardBody>
      </Card>

      <Card>
        <CardBody className="flex flex-wrap items-center justify-between gap-4 py-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-100 text-brand-900">
              <Route className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="font-medium text-ink">Sequence calls due today</p>
              <p className="text-sm text-muted">
                {counts.sequenceDue === 0 ? "Nothing due" : `${counts.sequenceDue} to call`}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:*:flex-1">
            <ButtonLink href="/dashboard/calls/stats" variant="secondary">
              <BarChart3 aria-hidden="true" />
              Results per caller
            </ButtonLink>
            <ButtonLink href="/dashboard/calls?list=sequence" variant={counts.sequenceDue ? "primary" : "secondary"}>
              <Phone aria-hidden="true" />
              Start calling
            </ButtonLink>
          </div>
        </CardBody>
      </Card>

      {views.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title="No call lists yet"
          description="A call list is a saved view of the Contacts table. Save a view there and mark it as a call list on the Call lists page."
        />
      ) : (
        <section aria-labelledby="lists-heading" className="space-y-3">
          <h2 id="lists-heading" className="font-display text-lg font-semibold text-brand-900">
            Call lists
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {views.map((v) => {
              const c = counts.lists.get(v.id) ?? { total: 0, callable: 0 };
              return (
                <li key={v.id}>
                  <Card className="h-full">
                    <CardBody className="flex h-full flex-col justify-between gap-4 py-5">
                      <div>
                        <p className="font-medium text-ink">{v.name}</p>
                        <p className="text-sm text-muted">
                          {c.callable} to call now · {c.total} on the list
                        </p>
                      </div>
                      <div className="flex gap-2 *:flex-1">
                        <ButtonLink href={`/dashboard/calls?list=${v.id}&view=sheet`} variant="secondary">
                          <Sheet aria-hidden="true" />
                          Sheet
                        </ButtonLink>
                        <ButtonLink href={`/dashboard/calls?list=${v.id}`} variant={c.callable ? "primary" : "secondary"}>
                          <Phone aria-hidden="true" />
                          Start calling
                        </ButtonLink>
                      </div>
                    </CardBody>
                  </Card>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
