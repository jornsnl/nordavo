"use client";

import { useRef, useState, type ReactNode } from "react";
import { Check, Lock, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FormMessage, Input, Select, Textarea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { SearchSelect } from "@/components/ui/search-select";
import { PendingSubmit, submitWithoutReset } from "@/components/placements/form-utils";
import { useWorkAction, type WorkAction } from "@/components/work/forms";
import { formatMinutes } from "@/lib/work/hours";

export type TimeProjectOption = { id: string; label: string };

export type TimeEntryValues = {
  workspaceId: string;
  /** Null: hours without a project. */
  projectId: string | null;
  taskId: string | null;
  day: string;
  minutes: number;
  start: string | null;
  end: string | null;
  description: string;
};

/**
 * Log or change a block of time: a project, a day, how long (1,5 / 1:30 /
 * 90m, or a start and end time) and what you did. With a fixed project (the
 * task page) the project picker is hidden.
 */
export function TimeEntryForm({
  action,
  projects,
  today,
  defaults,
  fixedProjectId,
  taskId,
  defaultDescription,
  submitLabel = "Log time",
  idPrefix = "time",
  onSaved,
}: {
  action: WorkAction;
  projects: TimeProjectOption[];
  today: string;
  defaults?: TimeEntryValues;
  fixedProjectId?: string;
  taskId?: string | null;
  defaultDescription?: string;
  submitLabel?: string;
  idPrefix?: string;
  onSaved?: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const editing = Boolean(defaults);
  const { state, formAction, pending, errors } = useWorkAction(action, () => {
    if (!editing) {
      // Keep the project and day for the next entry; clear the rest.
      const form = formRef.current;
      if (form) {
        for (const name of ["duration", "start", "end", "description"]) {
          const el = form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;
          if (el) el.value = name === "description" ? defaultDescription ?? "" : "";
        }
        (form.elements.namedItem("duration") as HTMLInputElement | null)?.focus();
      }
    }
    onSaved?.();
  });
  const id = (name: string) => `${idPrefix}_${name}`;
  const projectId =
    fixedProjectId ?? (defaults ? defaults.projectId ?? `ws:${defaults.workspaceId}` : projects.length > 0 ? projects[0].id : null);
  const linkedTask = taskId ?? defaults?.taskId ?? null;
  const durationDefault = defaults && !defaults.start ? formatMinutes(defaults.minutes) : "";

  return (
    <form ref={formRef} onSubmit={submitWithoutReset(formAction)} className="space-y-4" noValidate>
      <FormMessage error={state.error} success={state.ok && !editing ? state.message : undefined} />
      {fixedProjectId ? (
        <input type="hidden" name="project_id" value={fixedProjectId} />
      ) : (
        <Field label="Project" htmlFor={id("project")} required hint="No project: one block for the day, across everything" error={errors.project_id}>
          <SearchSelect
            id={id("project")}
            name="project_id"
            defaultValue={projectId}
            required
            allowClear={false}
            placeholder="Pick a project"
            searchPlaceholder="Search projects"
            options={projects.map((p) => ({ value: p.id, label: p.label }))}
          />
        </Field>
      )}
      {linkedTask && <input type="hidden" name="task_id" value={linkedTask} />}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Field label="Day" htmlFor={id("day")} required error={errors.work_date} className="sm:col-span-1">
          <Input id={id("day")} name="work_date" type="date" required max={today} defaultValue={defaults?.day ?? today} />
        </Field>
        <Field label="Hours" htmlFor={id("duration")} hint="1,5 or 1:30" error={errors.duration} className="sm:col-span-1">
          <Input id={id("duration")} name="duration" inputMode="decimal" placeholder="1:30" defaultValue={durationDefault} autoFocus={!editing} />
        </Field>
        <Field label="Or from" htmlFor={id("start")} error={errors.start} className="sm:col-span-1">
          <Input id={id("start")} name="start" type="time" defaultValue={defaults?.start ?? ""} />
        </Field>
        <Field label="To" htmlFor={id("end")} error={errors.end} className="sm:col-span-1">
          <Input id={id("end")} name="end" type="time" defaultValue={defaults?.end ?? ""} />
        </Field>
      </div>
      <Field label="What did you do?" htmlFor={id("description")} required error={errors.description}>
        <Textarea
          id={id("description")}
          name="description"
          rows={2}
          required
          maxLength={5000}
          placeholder="Screened 40 CVs for the Magento vacancy"
          defaultValue={defaults?.description ?? defaultDescription ?? ""}
        />
      </Field>
      <div className="flex justify-end max-sm:*:w-full">
        <PendingSubmit pending={pending} pendingLabel="Saving">
          <Check aria-hidden="true" />
          {submitLabel}
        </PendingSubmit>
      </div>
    </form>
  );
}

/** Edit and delete buttons of one entry; a lock instead when the month is approved. */
export function TimeEntryActions({
  entryId,
  locked,
  values,
  projects,
  today,
  updateAction,
  deleteAction,
}: {
  entryId: string;
  locked: boolean;
  values: TimeEntryValues;
  projects: TimeProjectOption[];
  today: string;
  updateAction: WorkAction;
  deleteAction: WorkAction;
}) {
  const [open, setOpen] = useState(false);
  if (locked) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted" title="This month is approved">
        <Lock className="size-3.5" aria-hidden="true" /> Approved
      </span>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)} aria-label="Edit entry">
        <Pencil aria-hidden="true" />
      </Button>
      <ActionButton action={deleteAction} label="Delete" icon={<Trash2 aria-hidden="true" />} variant="ghost" confirm="Delete this entry?" iconOnly />
      <Modal open={open} onClose={() => setOpen(false)} title="Edit time">
        <TimeEntryForm
          action={updateAction}
          projects={projects}
          today={today}
          defaults={values}
          submitLabel="Save"
          idPrefix={`edit_${entryId.slice(0, 8)}`}
          onSaved={() => setOpen(false)}
        />
      </Modal>
    </div>
  );
}

/** One button that runs an action (approve, reopen, delete), with an optional confirm. */
export function ActionButton({
  action,
  label,
  icon,
  variant = "secondary",
  confirm,
  iconOnly = false,
}: {
  action: WorkAction;
  label: string;
  icon?: ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  confirm?: string;
  iconOnly?: boolean;
}) {
  const { state, formAction, pending } = useWorkAction(action);
  return (
    <form
      onSubmit={(event) => {
        if (confirm && !window.confirm(confirm)) {
          event.preventDefault();
          return;
        }
        submitWithoutReset(formAction)(event);
      }}
      className="inline-flex flex-col items-end gap-1"
    >
      <PendingSubmit pending={pending} variant={variant} size="sm" aria-label={iconOnly ? label : undefined}>
        {icon}
        {!iconOnly && label}
      </PendingSubmit>
      {state.error && (
        <span role="alert" className="max-w-64 text-right text-xs text-danger">
          {state.error}
        </span>
      )}
    </form>
  );
}

/** Set a freelancer's hourly rate from a day on (an empty rate removes the rate of that day). */
export function RateForm({ action, people, today }: { action: WorkAction; people: { id: string; name: string }[]; today: string }) {
  const { state, formAction, pending, errors } = useWorkAction(action);
  return (
    <form onSubmit={submitWithoutReset(formAction)} className="space-y-4" noValidate>
      <FormMessage error={state.error} success={state.ok ? state.message : undefined} />
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Person" htmlFor="rate_user" required error={errors.user_id} className="sm:col-span-2">
          <SearchSelect
            id="rate_user"
            name="user_id"
            required
            allowClear={false}
            placeholder="Pick a person"
            searchPlaceholder="Search people"
            options={people.map((p) => ({ value: p.id, label: p.name }))}
          />
        </Field>
        <Field label="Per hour" htmlFor="rate_amount" hint="Empty removes" error={errors.hourly_rate}>
          <Input id="rate_amount" name="hourly_rate" inputMode="decimal" placeholder="800" />
        </Field>
        <Field label="Currency" htmlFor="rate_currency" error={errors.currency}>
          <Select id="rate_currency" name="currency" defaultValue="INR">
            <option value="INR">INR</option>
            <option value="EUR">EUR</option>
          </Select>
        </Field>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <Field label="From" htmlFor="rate_from" required error={errors.valid_from}>
          <Input id="rate_from" name="valid_from" type="date" required defaultValue={`${today.slice(0, 7)}-01`} />
        </Field>
        <PendingSubmit pending={pending} pendingLabel="Saving">
          <Check aria-hidden="true" />
          Save rate
        </PendingSubmit>
      </div>
    </form>
  );
}
