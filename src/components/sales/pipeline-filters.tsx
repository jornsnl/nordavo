"use client";

import { Phone, X } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import type { ColumnFilter } from "@/lib/sales/grid";
import { pipelineStages } from "@/lib/sales/labels";
import { closeToMoneyStages, dueGroups } from "@/lib/sales/pipeline-work";

// The fixed filter bar of the pipeline page (feedback Julius, december 2026):
// stage, owner, when the next action is due and open vacancies as buttons, so
// filtering needs no window. Each button writes the same column filter the
// table and the board already use (config.filters), so a saved view keeps it.
// The saved views of the pipeline stand above it as tabs.

const NO_OWNER = "__none__";

type Props = {
  filters: ColumnFilter[];
  owners: string[];
  views: { id: string; name: string }[];
  viewId: string | null;
  onSelectView: (id: string | null) => void;
  onSetFilter: (column: string, filter: ColumnFilter | null) => void;
  onClear: () => void;
};

function listOf(filter: ColumnFilter | undefined): string[] {
  if (!filter || filter.op !== "in") return [];
  return Array.isArray(filter.value) ? filter.value.map(String) : filter.value == null ? [] : [String(filter.value)];
}

function Chip({ active, onClick, children, title }: { active: boolean; onClick: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      title={title}
      className={`inline-flex h-8 items-center rounded-full border px-3 text-sm font-medium whitespace-nowrap ${
        active ? "border-brand-700 bg-brand-700 text-white" : "border-border bg-white text-brand-800 hover:bg-brand-50"
      }`}
    >
      {children}
    </button>
  );
}

export function PipelineQuickFilters({ filters, owners, views, viewId, onSelectView, onSetFilter, onClear }: Props) {
  const find = (column: string) => filters.find((f) => f.column === column);
  const stages = listOf(find("pipeline_stage"));
  const due = listOf(find("next_action_due"));
  const ownerFilter = find("owner_name");
  const owner = ownerFilter?.op === "empty" ? NO_OWNER : (listOf(ownerFilter)[0] ?? "");
  const vacancies = find("open_vacancies_count");
  const withVacancies = vacancies?.op === "gt" ? "yes" : vacancies?.op === "equals" ? "no" : "";
  const moneyOnly = stages.length === closeToMoneyStages.length && closeToMoneyStages.every((s) => stages.includes(s));

  const toggleIn = (column: string, current: string[], value: string) => {
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    onSetFilter(column, next.length > 0 ? { column, op: "in", value: next } : null);
  };

  const active = stages.length > 0 || due.length > 0 || owner !== "" || withVacancies !== "";

  return (
    <div className="space-y-2 rounded-2xl border border-border bg-white p-3">
      {views.length > 0 && (
        <div role="group" aria-label="Saved views" className="flex flex-wrap items-center gap-1.5 border-b border-border pb-2">
          <span className="mr-1 text-xs font-semibold tracking-wide text-muted uppercase">Views</span>
          <Chip active={viewId === null} onClick={() => onSelectView(null)}>
            All
          </Chip>
          {views.map((v) => (
            <Chip key={v.id} active={viewId === v.id} onClick={() => onSelectView(v.id)}>
              {v.name}
            </Chip>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Next action">
        <span className="mr-1 w-24 text-xs font-semibold tracking-wide text-muted uppercase">Next action</span>
        {dueGroups.map((g) => (
          <Chip key={g.value} active={due.includes(g.value)} onClick={() => toggleIn("next_action_due", due, g.value)}>
            {g.label}
          </Chip>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Stage">
        <span className="mr-1 w-24 text-xs font-semibold tracking-wide text-muted uppercase">Stage</span>
        <Chip
          active={moneyOnly}
          title="Agreed + starter fee paid, Profiles sent and Candidate interviews"
          onClick={() => onSetFilter("pipeline_stage", moneyOnly ? null : { column: "pipeline_stage", op: "in", value: [...closeToMoneyStages] })}
        >
          Close to money
        </Chip>
        {pipelineStages.map((s) => (
          <Chip key={s.value} active={stages.includes(s.value) && !moneyOnly} onClick={() => toggleIn("pipeline_stage", moneyOnly ? [] : stages, s.value)}>
            {s.label}
          </Chip>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 w-24 text-xs font-semibold tracking-wide text-muted uppercase">Owner</span>
        <label className="sr-only" htmlFor="pipeline-owner">
          Owner
        </label>
        <select
          id="pipeline-owner"
          value={owner}
          onChange={(e) => {
            const v = e.target.value;
            onSetFilter(
              "owner_name",
              v === "" ? null : v === NO_OWNER ? { column: "owner_name", op: "empty" } : { column: "owner_name", op: "in", value: [v] },
            );
          }}
          className="h-8 rounded-full border border-border bg-white px-3 text-sm font-medium text-brand-800"
        >
          <option value="">Everyone</option>
          {owners.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
          <option value={NO_OWNER}>No owner</option>
        </select>
        <span className="mr-1 ml-3 text-xs font-semibold tracking-wide text-muted uppercase">Vacancies</span>
        <Chip
          active={withVacancies === "yes"}
          onClick={() =>
            onSetFilter("open_vacancies_count", withVacancies === "yes" ? null : { column: "open_vacancies_count", op: "gt", value: 0 })
          }
        >
          Open vacancies
        </Chip>
        <Chip
          active={withVacancies === "no"}
          onClick={() =>
            onSetFilter("open_vacancies_count", withVacancies === "no" ? null : { column: "open_vacancies_count", op: "equals", value: "0" })
          }
        >
          None
        </Chip>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {active && (
            <button type="button" onClick={onClear} className="inline-flex h-8 items-center gap-1 rounded-full px-2 text-sm text-muted hover:text-brand-800">
              <X className="size-4" aria-hidden="true" />
              Clear filters
            </button>
          )}
          <ButtonLink href="/dashboard/calls?list=pipeline" size="sm">
            <Phone aria-hidden="true" />
            Work the pipeline
          </ButtonLink>
        </div>
      </div>
    </div>
  );
}
