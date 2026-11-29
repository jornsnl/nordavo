// Choice lists of the sales CRM that the team sets up itself (feedback Julius,
// 3f93bd66). The built in options of src/lib/sales/labels.ts merged with the
// rows of public.sales_choice_options: labels, explanation, order, hidden,
// and extra options for prio, category, rejection reasons, signal types and
// route types. Pure, safe everywhere.

import type { Tone } from "@/lib/labels";
import { contactStatuses } from "@/lib/labels";
import type { ChoiceListKey, ChoiceOptionRow } from "@/lib/sales/flow-database";
import { callOutcomes, companyCategories, companyPrios, leadStatuses, rejectReasons } from "@/lib/sales/labels";
import { routeTypeChoices } from "@/lib/sales/routes";
import { defaultSignalKinds } from "@/lib/sales/signals";

export type ChoiceOption = {
  value: string;
  label: string;
  description: string | null;
  tone: Tone;
  hidden: boolean;
  builtin: boolean;
};

export type ChoiceLists = Record<ChoiceListKey, ChoiceOption[]>;

export const choiceListInfo: { key: ChoiceListKey; label: string; help: string; extra: boolean }[] = [
  { key: "prio", label: "Prio", help: "Levels of a company's priority, 1 is first. Add levels up to 20 and say in the explanation what each level means: the call screen shows it next to the prio.", extra: true },
  { key: "signal_type", label: "Signal types", help: "The kinds of signals on the call screen. The order is the strength: the first is the strongest, and the prio line and the opening line start from the strongest signal a company has. Add a kind here, then add signals of that kind (value = signals.type).", extra: true },
  { key: "category", label: "Category", help: "What kind of roles a company hires for. Add your own categories.", extra: true },
  { key: "lead_status", label: "Lead status", help: "The rules use these statuses: rename, explain, reorder or hide them.", extra: false },
  { key: "contact_status", label: "Contact status", help: "The call rules use these statuses: rename, explain, reorder or hide them.", extra: false },
  { key: "call_outcome", label: "Call screen outcomes", help: "Each button applies a call rule: rename, explain, reorder or hide them.", extra: false },
  {
    key: "reject_reason",
    label: "Rejection reasons",
    help: "What a caller picks at Reached: not interested. Add your own, rename or hide them. Wrong moment parks the company until a date, so it cannot be removed.",
    extra: true,
  },
  {
    key: "route_type",
    label: "Route types",
    help: "Where a route runs: Instantly, Seleqt, calling yourself, Max, an Excel file. Add your own types, rename or hide them. A hidden type stays on the routes that have it.",
    extra: true,
  },
];

type Base = { value: string; label: string; tone: Tone; description?: string; legacy?: boolean };

export const builtinChoices: Record<ChoiceListKey, Base[]> = {
  prio: companyPrios,
  category: companyCategories,
  lead_status: leadStatuses,
  contact_status: contactStatuses,
  call_outcome: callOutcomes,
  reject_reason: rejectReasons,
  signal_type: defaultSignalKinds,
  route_type: routeTypeChoices,
};

/** The built in options, overridden and extended by the stored rows, in order. */
export function mergeChoices(key: ChoiceListKey, rows: Pick<ChoiceOptionRow, "list_key" | "value" | "label" | "description" | "position" | "hidden" | "tone">[]): ChoiceOption[] {
  const base = builtinChoices[key];
  const mine = rows.filter((r) => r.list_key === key);
  const byValue = new Map(mine.map((r) => [r.value, r]));
  const extra = choiceListInfo.find((l) => l.key === key)?.extra ?? false;
  const merged: (ChoiceOption & { position: number })[] = base.map((b, i) => {
    const r = byValue.get(b.value);
    return {
      value: b.value,
      label: r?.label ?? b.label,
      description: r ? r.description : (b.description ?? null),
      tone: (r?.tone as Tone | null) ?? b.tone,
      // A legacy option (the old Not interested button) is hidden unless Settings shows it again.
      hidden: r?.hidden ?? b.legacy ?? false,
      builtin: true,
      position: r?.position ?? (i + 1) * 10,
    };
  });
  if (extra) {
    for (const r of mine) {
      if (base.some((b) => b.value === r.value)) continue;
      merged.push({
        value: r.value,
        label: r.label,
        description: r.description,
        tone: (r.tone as Tone | null) ?? "neutral",
        hidden: r.hidden,
        builtin: false,
        position: r.position,
      });
    }
  }
  merged.sort((a, b) => {
    if (key === "prio" && a.position === b.position) return Number(a.value) - Number(b.value);
    return a.position - b.position;
  });
  return merged.map((o) => ({
    value: o.value,
    label: o.label,
    description: o.description,
    tone: o.tone,
    hidden: o.hidden,
    builtin: o.builtin,
  }));
}

export function mergeAllChoices(rows: Parameters<typeof mergeChoices>[1]): ChoiceLists {
  return {
    prio: mergeChoices("prio", rows),
    category: mergeChoices("category", rows),
    lead_status: mergeChoices("lead_status", rows),
    contact_status: mergeChoices("contact_status", rows),
    call_outcome: mergeChoices("call_outcome", rows),
    reject_reason: mergeChoices("reject_reason", rows),
    signal_type: mergeChoices("signal_type", rows),
    route_type: mergeChoices("route_type", rows),
  };
}

/** The defaults, for when nothing is stored (or the table is not there yet). */
export const defaultChoiceLists: ChoiceLists = mergeAllChoices([]);

/** Options to offer in a picker: hidden ones only when the current value has it. */
export function pickable(options: ChoiceOption[], current?: string | null): ChoiceOption[] {
  return options.filter((o) => !o.hidden || o.value === current);
}

/** The label of a value, also for hidden or deleted options. */
export function choiceLabel(options: ChoiceOption[], value: string | null | undefined): string {
  if (value == null || value === "") return "";
  return options.find((o) => o.value === value)?.label ?? value;
}

/** A value for an extra option from its label: "Data & AI" to "data_ai". */
export function choiceValueFromLabel(label: string, taken: string[] = []): string {
  const base =
    label
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 36) || "option";
  if (!taken.includes(base)) return base;
  for (let n = 2; n < 100; n++) if (!taken.includes(`${base}_${n}`)) return `${base}_${n}`;
  return `${base}_${Date.now() % 1000}`;
}

/** The next free prio level (1 to 20), or null when all 20 exist. */
export function nextPrioLevel(options: ChoiceOption[]): string | null {
  const used = new Set(options.map((o) => Number(o.value)));
  for (let n = 1; n <= 20; n++) if (!used.has(n)) return String(n);
  return null;
}
