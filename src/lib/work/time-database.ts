// Types of time tracking in Work (supabase/migrations/20261230000000_work_time.sql),
// merged into Database in src/lib/database.types.ts. Writes go through the
// work_* functions; signed-in users only read.

import type { Json } from "@/lib/database.types";

export type WorkTimeCurrency = "EUR" | "INR";

export type WorkTimeEntryRow = {
  id: string;
  workspace_id: string;
  /** Null: the hours belong to the workspace, no project. */
  project_id: string | null;
  task_id: string | null;
  user_id: string;
  /** YYYY-MM-DD */
  work_date: string;
  minutes: number;
  /** HH:MM:SS, in the person's own time zone. */
  start_time: string | null;
  end_time: string | null;
  description: string;
  external_source: string | null;
  external_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type WorkTimeRateRow = {
  workspace_id: string;
  user_id: string;
  valid_from: string;
  hourly_rate: number;
  currency: WorkTimeCurrency;
  set_by: string | null;
  created_at: string;
};

export type WorkTimeApprovalRow = {
  workspace_id: string;
  user_id: string;
  /** First day of the month, YYYY-MM-01. */
  month: string;
  minutes: number;
  amount: number;
  currency: WorkTimeCurrency;
  approved_by: string | null;
  approved_at: string;
};

type Rel = {
  foreignKeyName: string;
  columns: string[];
  isOneToOne: boolean;
  referencedRelation: string;
  referencedColumns: string[];
};

type Table<Row, Required extends keyof Row, Relationships extends Rel[]> = {
  Row: Row;
  Insert: Partial<Row> & Pick<Row, Required>;
  Update: Partial<Row>;
  Relationships: Relationships;
};

type To<Name extends string, Column extends string, Relation extends string> = {
  foreignKeyName: Name;
  columns: [Column];
  isOneToOne: false;
  referencedRelation: Relation;
  referencedColumns: ["id"];
};

export type WorkTimeTables = {
  work_time_entries: Table<
    WorkTimeEntryRow,
    "workspace_id" | "project_id" | "user_id" | "work_date" | "minutes" | "description",
    [
      To<"work_time_entries_workspace_id_fkey", "workspace_id", "work_workspaces">,
      To<"work_time_entries_task_id_fkey", "task_id", "work_tasks">,
      To<"work_time_entries_user_id_fkey", "user_id", "profiles">,
    ]
  >;
  work_time_rates: Table<WorkTimeRateRow, "workspace_id" | "user_id" | "valid_from" | "hourly_rate" | "currency", []>;
  work_time_approvals: Table<
    WorkTimeApprovalRow,
    "workspace_id" | "user_id" | "month" | "minutes" | "amount" | "currency",
    []
  >;
};

type Fn<Args, Returns> = { Args: Args; Returns: Returns };
type Actor = { p_actor?: string | null };

/** What work_time_month_report returns per person. */
export type WorkTimeReportPerson = {
  user_id: string;
  minutes: number;
  /** project_id null: hours without a project. */
  projects: { project_id: string | null; minutes: number }[];
  has_rate: boolean;
  /** The rate on the last day of the month. */
  rate: { hourly_rate: number; currency: WorkTimeCurrency; valid_from: string } | null;
  /** Minutes on days without a rate (only matters for people with a rate). */
  unrated_minutes: number;
  amount: number;
  currency: WorkTimeCurrency | null;
  approval: { minutes: number; amount: number; currency: WorkTimeCurrency; approved_by: string | null; approved_at: string } | null;
};

export type WorkTimeReport = { month: string; is_admin: boolean; people: WorkTimeReportPerson[] };

export type WorkTimeFunctions = {
  work_log_time: Fn<
    {
      /** Null with p_workspace: hours without a project. */
      p_project: string | null;
      p_date: string;
      p_minutes: number | null;
      p_description: string;
      p_task?: string | null;
      p_start?: string | null;
      p_end?: string | null;
      p_user?: string | null;
      /** Only counts for the API (secret key). */
      p_external_source?: string | null;
      p_external_id?: string | null;
      p_workspace?: string | null;
    } & Actor,
    string
  >;
  work_update_time_entry: Fn<
    {
      p_entry: string;
      p_project: string | null;
      p_date: string;
      p_minutes: number | null;
      p_description: string;
      p_task?: string | null;
      p_start?: string | null;
      p_end?: string | null;
    } & Actor,
    undefined
  >;
  work_delete_time_entry: Fn<{ p_entry: string } & Actor, undefined>;
  work_set_time_rate: Fn<
    { p_workspace: string; p_user: string; p_rate: number | null; p_currency: WorkTimeCurrency | null; p_valid_from: string } & Actor,
    undefined
  >;
  work_approve_time_month: Fn<{ p_workspace: string; p_user: string; p_month: string } & Actor, Json>;
  work_reopen_time_month: Fn<{ p_workspace: string; p_user: string; p_month: string } & Actor, undefined>;
  work_time_month_report: Fn<{ p_workspace: string; p_month: string } & Actor, Json>;
  work_api_time_entries: Fn<
    {
      p_user: string;
      p_from: string;
      p_to: string;
      p_workspace?: string | null;
      p_person?: string | null;
      p_project?: string | null;
      p_limit?: number;
      p_offset?: number;
    },
    WorkTimeEntryRow[]
  >;
};
