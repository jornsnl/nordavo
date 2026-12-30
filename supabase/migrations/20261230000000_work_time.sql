-- Time tracking in Work (docs/time.md): replaces Clockify for the team and
-- for freelancers.
--
--   work_time_entries    one row per logged block: who, which workspace, which
--                        project (optional: Julius logs one block per day
--                        across everything) and task (optional), which day,
--                        how many minutes, what was done.
--   work_time_rates      hourly rate of a freelancer per workspace, from a
--                        date on (EUR or INR). Only admins and the person
--                        themselves see it.
--   work_time_approvals  an admin approved a person's month: the hours and the
--                        amount at that moment. Entries of an approved month
--                        are locked.
--
-- Only people with an hourly rate get approved. The team logs hours without
-- an approval step and nothing is ever locked for them (feedback Julius,
-- 30 December 2026).
--
-- Rights follow Work: you log time in shared workspaces, only in projects you
-- can open. You see your own entries; workspace admins see everyone's.
-- Reads go through RLS, writes only through the work_* functions below.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.work_time_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.work_workspaces (id) on delete cascade,
  -- Optional: without a project the hours count for the workspace only.
  project_id uuid,
  task_id uuid references public.work_tasks (id) on delete set null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  work_date date not null,
  -- At most 24 hours, except imports: Clockify holds blocks of several days
  -- (60 hours on 9 November 2026) and they come over as they are.
  minutes integer not null check (minutes between 1 and 44640),
  -- Optional: the block as clock times on that day, in the person's own time zone.
  start_time time,
  end_time time,
  description text not null check (char_length(btrim(description)) between 1 and 5000),
  -- Imports (Clockify): the same external id twice makes one entry.
  external_source text,
  external_id text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, workspace_id)
    references public.work_projects (id, workspace_id) on delete cascade on update cascade,
  unique (external_source, external_id),
  check ((start_time is null) = (end_time is null)),
  check (end_time is null or end_time > start_time)
);

create index work_time_entries_user_idx on public.work_time_entries (user_id, work_date);
create index work_time_entries_workspace_idx on public.work_time_entries (workspace_id, work_date);
create index work_time_entries_task_idx on public.work_time_entries (task_id) where task_id is not null;

create table public.work_time_rates (
  workspace_id uuid not null references public.work_workspaces (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  valid_from date not null,
  hourly_rate numeric(10, 2) not null check (hourly_rate > 0),
  currency text not null check (currency in ('EUR', 'INR')),
  set_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id, valid_from)
);

create table public.work_time_approvals (
  workspace_id uuid not null references public.work_workspaces (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- First day of the month.
  month date not null check (extract(day from month) = 1),
  minutes integer not null check (minutes >= 0),
  amount numeric(12, 2) not null check (amount >= 0),
  currency text not null check (currency in ('EUR', 'INR')),
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz not null default now(),
  primary key (workspace_id, user_id, month)
);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The rate that applies to a day: the newest one that started on or before it.
create or replace function work_private.time_rate_on(p_workspace uuid, p_user uuid, p_day date)
returns public.work_time_rates
language sql
stable
security definer
set search_path = ''
as $$
  select r.*
  from public.work_time_rates r
  where r.workspace_id = p_workspace and r.user_id = p_user and r.valid_from <= p_day
  order by r.valid_from desc
  limit 1;
$$;

create or replace function work_private.time_month_locked(p_workspace uuid, p_user uuid, p_day date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.work_time_approvals a
    where a.workspace_id = p_workspace
      and a.user_id = p_user
      and a.month = date_trunc('month', p_day)::date
  );
$$;

-- Checks an entry before it is saved and returns its minutes (from the clock
-- times when both are given). Raises the message the person sees otherwise.
create or replace function work_private.check_time_entry(
  p_workspace uuid,
  p_project uuid,
  p_task uuid,
  p_user uuid,
  p_date date,
  p_minutes integer,
  p_start time,
  p_end time,
  p_description text,
  p_import boolean default false
)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_project public.work_projects;
  v_kind text;
  v_task public.work_tasks;
  v_minutes integer := p_minutes;
begin
  if p_project is not null then
    select * into v_project from public.work_projects where id = p_project;
    if v_project.id is null or v_project.workspace_id <> p_workspace or not work_private.can_view_project(p_project, p_user) then
      raise exception 'Project not found' using errcode = 'P0002';
    end if;
    if v_project.archived_at is not null then
      raise exception 'This project is archived';
    end if;
  elsif work_private.role_in(p_workspace, p_user) is null then
    raise exception 'Workspace not found' using errcode = 'P0002';
  end if;
  select kind into v_kind from public.work_workspaces where id = p_workspace;
  if v_kind is distinct from 'shared' then
    raise exception 'Time is logged in a shared workspace, not in a private one or the inbox';
  end if;
  if p_task is not null then
    if p_project is null then
      raise exception 'Pick the project of the task';
    end if;
    select * into v_task from public.work_tasks where id = p_task;
    if v_task.id is null or not work_private.can_view_task(p_task, p_user) then
      raise exception 'Task not found' using errcode = 'P0002';
    end if;
    if v_task.project_id <> p_project then
      raise exception 'The task is in another project';
    end if;
  end if;
  if p_date is null then
    raise exception 'Pick a day';
  end if;
  if p_date > current_date + 1 then
    raise exception 'You cannot log time for a day in the future';
  end if;
  if p_date < date '2020-01-01' then
    raise exception 'Pick a day from 2020 on';
  end if;
  if (p_start is null) <> (p_end is null) then
    raise exception 'Give both a start and an end time, or neither';
  end if;
  if p_start is not null then
    if p_end <= p_start then
      raise exception 'The end time is before the start time. Past midnight? Log the hours as a duration.';
    end if;
    -- An import keeps the duration of its source (Clockify counts seconds):
    -- the clock times are only shown next to it.
    if not (p_import and p_minutes is not null) then
      v_minutes := (extract(epoch from (p_end - p_start)) / 60)::integer;
    end if;
  end if;
  if v_minutes is null or v_minutes < 1 then
    raise exception 'Add how long you worked';
  end if;
  if v_minutes > 1440 and not p_import then
    raise exception 'At most 24 hours per entry';
  end if;
  if v_minutes > 44640 then
    raise exception 'At most one month per entry';
  end if;
  if char_length(btrim(coalesce(p_description, ''))) = 0 then
    raise exception 'Add what you did';
  end if;
  if char_length(btrim(p_description)) > 5000 then
    raise exception 'At most 5,000 characters';
  end if;
  return v_minutes;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row level security: your own rows, and everything for workspace admins
-- ---------------------------------------------------------------------------

alter table public.work_time_entries enable row level security;
alter table public.work_time_rates enable row level security;
alter table public.work_time_approvals enable row level security;

revoke all on public.work_time_entries, public.work_time_rates, public.work_time_approvals from anon, authenticated;
grant select on public.work_time_entries, public.work_time_rates, public.work_time_approvals to authenticated;

create policy "Time entries are visible to their person and workspace admins"
  on public.work_time_entries for select to authenticated
  using (user_id = (select auth.uid()) or public.work_my_role(workspace_id) = 'admin');

create policy "Rates are visible to their person and workspace admins"
  on public.work_time_rates for select to authenticated
  using (user_id = (select auth.uid()) or public.work_my_role(workspace_id) = 'admin');

create policy "Approvals are visible to their person and workspace admins"
  on public.work_time_approvals for select to authenticated
  using (user_id = (select auth.uid()) or public.work_my_role(workspace_id) = 'admin');

-- ---------------------------------------------------------------------------
-- Writes
-- ---------------------------------------------------------------------------

-- Log a block of time. Give a project, or only the workspace (p_workspace)
-- for hours that belong to no project. p_user: an admin logs for someone
-- else in the workspace. With p_start and p_end the minutes follow from the
-- clock times. p_external_source and p_external_id only count for the API
-- (imports): the same pair twice returns the entry that is already there, an
-- import may hold more than 24 hours and gets "(no description)" when the
-- source had none.
create or replace function public.work_log_time(
  p_project uuid,
  p_date date,
  p_minutes integer,
  p_description text,
  p_task uuid default null,
  p_start time default null,
  p_end time default null,
  p_user uuid default null,
  p_external_source text default null,
  p_external_id text default null,
  p_workspace uuid default null,
  p_actor uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := work_private.actor(p_actor);
  v_target uuid := coalesce(p_user, v_uid);
  v_workspace uuid := p_workspace;
  v_import boolean := (select auth.role()) = 'service_role' and p_external_source is not null and p_external_id is not null;
  v_description text := p_description;
  v_minutes integer;
  v_source text;
  v_external text;
  v_id uuid;
begin
  if p_project is not null then
    select workspace_id into v_workspace from public.work_projects where id = p_project;
    if v_workspace is null or (p_workspace is not null and p_workspace <> v_workspace) then
      raise exception 'Project not found' using errcode = 'P0002';
    end if;
  elsif v_workspace is null then
    raise exception 'Pick a project or a workspace';
  end if;
  if v_target <> v_uid and work_private.role_in(v_workspace, v_uid) is distinct from 'admin' then
    raise exception 'Only a workspace admin can log time for someone else' using errcode = '42501';
  end if;
  if v_import and char_length(btrim(coalesce(v_description, ''))) = 0 then
    v_description := '(no description)';
  end if;
  v_minutes := work_private.check_time_entry(v_workspace, p_project, p_task, v_target, p_date, p_minutes, p_start, p_end, v_description, v_import);
  if work_private.time_month_locked(v_workspace, v_target, p_date) then
    raise exception 'This month is approved and locked. Ask an admin to reopen it.';
  end if;

  if v_import then
    v_source := left(trim(p_external_source), 40);
    v_external := left(trim(p_external_id), 200);
    select id into v_id from public.work_time_entries where external_source = v_source and external_id = v_external;
    if v_id is not null then
      return v_id;
    end if;
  end if;

  insert into public.work_time_entries (
    workspace_id, project_id, task_id, user_id, work_date, minutes, start_time, end_time,
    description, external_source, external_id, created_by
  ) values (
    v_workspace, p_project, p_task, v_target, p_date, v_minutes, p_start, p_end,
    btrim(v_description), v_source, v_external, v_uid
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- Change an entry: the person themselves or a workspace admin. Every field is
-- given again (the form sends them all). The entry stays in its workspace;
-- p_project null means no project. An imported entry keeps its long duration
-- only as long as the minutes do not change.
create or replace function public.work_update_time_entry(
  p_entry uuid,
  p_project uuid,
  p_date date,
  p_minutes integer,
  p_description text,
  p_task uuid default null,
  p_start time default null,
  p_end time default null,
  p_actor uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := work_private.actor(p_actor);
  v_entry public.work_time_entries;
  v_workspace uuid;
  v_minutes integer;
begin
  select * into v_entry from public.work_time_entries where id = p_entry;
  if v_entry.id is null
     or (v_entry.user_id <> v_uid and work_private.role_in(v_entry.workspace_id, v_uid) is distinct from 'admin') then
    raise exception 'Time entry not found' using errcode = 'P0002';
  end if;
  if p_project is not null then
    select workspace_id into v_workspace from public.work_projects where id = p_project;
    if v_workspace is distinct from v_entry.workspace_id then
      raise exception 'Pick a project in the same workspace';
    end if;
  end if;
  if work_private.time_month_locked(v_entry.workspace_id, v_entry.user_id, v_entry.work_date)
     or work_private.time_month_locked(v_entry.workspace_id, v_entry.user_id, p_date) then
    raise exception 'This month is approved and locked. Ask an admin to reopen it.';
  end if;
  v_minutes := work_private.check_time_entry(v_entry.workspace_id, p_project, p_task, v_entry.user_id, p_date, p_minutes, p_start, p_end, p_description,
    v_entry.minutes > 1440 and p_start is null and p_minutes = v_entry.minutes);

  update public.work_time_entries
  set project_id = p_project,
      task_id = p_task,
      work_date = p_date,
      minutes = v_minutes,
      start_time = p_start,
      end_time = p_end,
      description = btrim(p_description),
      updated_at = now()
  where id = p_entry;
end;
$$;

create or replace function public.work_delete_time_entry(p_entry uuid, p_actor uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := work_private.actor(p_actor);
  v_entry public.work_time_entries;
begin
  select * into v_entry from public.work_time_entries where id = p_entry;
  if v_entry.id is null
     or (v_entry.user_id <> v_uid and work_private.role_in(v_entry.workspace_id, v_uid) is distinct from 'admin') then
    raise exception 'Time entry not found' using errcode = 'P0002';
  end if;
  if work_private.time_month_locked(v_entry.workspace_id, v_entry.user_id, v_entry.work_date) then
    raise exception 'This month is approved and locked. Ask an admin to reopen it.';
  end if;
  delete from public.work_time_entries where id = p_entry;
end;
$$;

-- Set or end an hourly rate (admins). p_rate null removes the rate that
-- starts on p_valid_from. An approved month keeps the amount it was approved
-- with.
create or replace function public.work_set_time_rate(
  p_workspace uuid,
  p_user uuid,
  p_rate numeric,
  p_currency text,
  p_valid_from date,
  p_actor uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := work_private.actor(p_actor);
begin
  if work_private.role_in(p_workspace, v_uid) is distinct from 'admin' then
    raise exception 'Only a workspace admin can set rates' using errcode = '42501';
  end if;
  if not exists (select 1 from public.work_members where workspace_id = p_workspace and user_id = p_user) then
    raise exception 'This person is not in the workspace' using errcode = 'P0002';
  end if;
  if p_valid_from is null then
    raise exception 'Pick the day the rate starts';
  end if;
  if p_rate is null then
    delete from public.work_time_rates
    where workspace_id = p_workspace and user_id = p_user and valid_from = p_valid_from;
    return;
  end if;
  if p_rate <= 0 or p_rate > 100000 then
    raise exception 'Give a rate above 0';
  end if;
  if p_currency not in ('EUR', 'INR') then
    raise exception 'Pick EUR or INR';
  end if;
  insert into public.work_time_rates (workspace_id, user_id, valid_from, hourly_rate, currency, set_by)
  values (p_workspace, p_user, p_valid_from, round(p_rate, 2), p_currency, v_uid)
  on conflict (workspace_id, user_id, valid_from)
  do update set hourly_rate = excluded.hourly_rate, currency = excluded.currency, set_by = excluded.set_by, created_at = now();
end;
$$;

-- Approve a freelancer's month (admins): hours times the rate of each day,
-- stored as it is now. Locks the month's entries. Everyone with hours that
-- month needs a rate for every day they logged.
create or replace function public.work_approve_time_month(
  p_workspace uuid,
  p_user uuid,
  p_month date,
  p_actor uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := work_private.actor(p_actor);
  v_month date := date_trunc('month', p_month)::date;
  v_minutes integer;
  v_unrated integer;
  v_currencies text[];
  v_amount numeric(12, 2);
begin
  if work_private.role_in(p_workspace, v_uid) is distinct from 'admin' then
    raise exception 'Only a workspace admin can approve hours' using errcode = '42501';
  end if;
  if work_private.time_month_locked(p_workspace, p_user, v_month) then
    raise exception 'This month is already approved';
  end if;

  select
    coalesce(sum(e.minutes), 0),
    coalesce(sum(e.minutes) filter (where r.hourly_rate is null), 0),
    array_remove(array_agg(distinct r.currency), null),
    round(coalesce(sum(e.minutes * r.hourly_rate / 60.0), 0), 2)
  into v_minutes, v_unrated, v_currencies, v_amount
  from public.work_time_entries e
  left join lateral work_private.time_rate_on(e.workspace_id, e.user_id, e.work_date) r on true
  where e.workspace_id = p_workspace
    and e.user_id = p_user
    and e.work_date >= v_month
    and e.work_date < (v_month + interval '1 month')::date;

  if v_minutes = 0 then
    raise exception 'There are no hours to approve in this month';
  end if;
  if v_unrated > 0 then
    raise exception 'Some days have no hourly rate. Set a rate first.';
  end if;
  if array_length(v_currencies, 1) <> 1 then
    raise exception 'The rates in this month use more than one currency';
  end if;

  insert into public.work_time_approvals (workspace_id, user_id, month, minutes, amount, currency, approved_by)
  values (p_workspace, p_user, v_month, v_minutes, v_amount, v_currencies[1], v_uid);

  return jsonb_build_object('minutes', v_minutes, 'amount', v_amount, 'currency', v_currencies[1]);
end;
$$;

create or replace function public.work_reopen_time_month(
  p_workspace uuid,
  p_user uuid,
  p_month date,
  p_actor uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := work_private.actor(p_actor);
begin
  if work_private.role_in(p_workspace, v_uid) is distinct from 'admin' then
    raise exception 'Only a workspace admin can reopen a month' using errcode = '42501';
  end if;
  delete from public.work_time_approvals
  where workspace_id = p_workspace and user_id = p_user and month = date_trunc('month', p_month)::date;
end;
$$;

-- ---------------------------------------------------------------------------
-- Month report: hours per person and project, the amount for people with a
-- rate, and whether the month is approved. Admins get everyone; anyone else
-- only themselves.
-- ---------------------------------------------------------------------------

create or replace function public.work_time_month_report(p_workspace uuid, p_month date, p_actor uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := coalesce(
    case when (select auth.role()) = 'service_role' then p_actor end,
    (select auth.uid())
  );
  v_month date := date_trunc('month', p_month)::date;
  v_admin boolean;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'You need to be signed in' using errcode = '42501';
  end if;
  if work_private.role_in(p_workspace, v_uid) is null then
    raise exception 'Workspace not found' using errcode = 'P0002';
  end if;
  v_admin := work_private.role_in(p_workspace, v_uid) = 'admin';

  with entries as (
    select e.user_id, e.project_id, e.minutes, r.hourly_rate, r.currency
    from public.work_time_entries e
    left join lateral work_private.time_rate_on(e.workspace_id, e.user_id, e.work_date) r on true
    where e.workspace_id = p_workspace
      and e.work_date >= v_month
      and e.work_date < (v_month + interval '1 month')::date
      and (v_admin or e.user_id = v_uid)
  ),
  people as (
    select user_id from entries
    union
    select user_id from public.work_time_approvals
    where workspace_id = p_workspace and month = v_month and (v_admin or user_id = v_uid)
    union
    -- Freelancers with a rate show up even without hours, so an admin sees who logged nothing.
    select r.user_id from public.work_time_rates r
    join public.work_members m on m.workspace_id = r.workspace_id and m.user_id = r.user_id and m.deactivated_at is null
    where r.workspace_id = p_workspace and r.valid_from < (v_month + interval '1 month')::date
      and (v_admin or r.user_id = v_uid)
  ),
  per_project as (
    select user_id, jsonb_agg(jsonb_build_object('project_id', project_id, 'minutes', minutes) order by minutes desc) as projects
    from (select user_id, project_id, sum(minutes)::integer as minutes from entries group by user_id, project_id) p
    group by user_id
  ),
  totals as (
    select
      user_id,
      sum(minutes)::integer as minutes,
      coalesce(sum(minutes) filter (where hourly_rate is null), 0)::integer as unrated_minutes,
      round(coalesce(sum(minutes * hourly_rate / 60.0), 0), 2) as amount,
      array_remove(array_agg(distinct currency), null) as currencies
    from entries
    group by user_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', p.user_id,
    'minutes', coalesce(t.minutes, 0),
    'projects', coalesce(pp.projects, '[]'::jsonb),
    'has_rate', exists (
      select 1 from public.work_time_rates r
      where r.workspace_id = p_workspace and r.user_id = p.user_id
        and r.valid_from < (v_month + interval '1 month')::date
    ),
    'rate', (
      select jsonb_build_object('hourly_rate', r.hourly_rate, 'currency', r.currency, 'valid_from', r.valid_from)
      from work_private.time_rate_on(p_workspace, p.user_id, ((v_month + interval '1 month')::date - 1)) r
      where r.workspace_id is not null
    ),
    'unrated_minutes', coalesce(t.unrated_minutes, 0),
    'amount', coalesce(t.amount, 0),
    'currency', case when array_length(t.currencies, 1) = 1 then t.currencies[1] end,
    'approval', (
      select jsonb_build_object('minutes', a.minutes, 'amount', a.amount, 'currency', a.currency,
        'approved_by', a.approved_by, 'approved_at', a.approved_at)
      from public.work_time_approvals a
      where a.workspace_id = p_workspace and a.user_id = p.user_id and a.month = v_month
    )
  )), '[]'::jsonb)
  into v_result
  from people p
  left join totals t on t.user_id = p.user_id
  left join per_project pp on pp.user_id = p.user_id;

  return jsonb_build_object('month', v_month, 'is_admin', v_admin, 'people', v_result);
end;
$$;

-- For the API (secret key): the entries a person may see, newest first.
create or replace function public.work_api_time_entries(
  p_user uuid,
  p_from date,
  p_to date,
  p_workspace uuid default null,
  p_person uuid default null,
  p_project uuid default null,
  p_limit int default 200,
  p_offset int default 0
)
returns setof public.work_time_entries
language sql
stable
security definer
set search_path = ''
as $$
  select e.*
  from public.work_time_entries e
  where e.work_date between p_from and p_to
    and (p_workspace is null or e.workspace_id = p_workspace)
    and (p_person is null or e.user_id = p_person)
    and (p_project is null or e.project_id = p_project)
    and (e.user_id = p_user or work_private.role_in(e.workspace_id, p_user) = 'admin')
  order by e.work_date desc, e.start_time desc nulls last, e.created_at desc
  limit least(greatest(p_limit, 1), 1000) offset greatest(p_offset, 0);
$$;

-- ---------------------------------------------------------------------------
-- Execute rights
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema work_private from public, anon, authenticated;
grant execute on all functions in schema work_private to service_role;

revoke execute on function public.work_log_time(uuid, date, integer, text, uuid, time, time, uuid, text, text, uuid, uuid) from public, anon;
grant execute on function public.work_log_time(uuid, date, integer, text, uuid, time, time, uuid, text, text, uuid, uuid) to authenticated, service_role;
revoke execute on function public.work_update_time_entry(uuid, uuid, date, integer, text, uuid, time, time, uuid) from public, anon;
grant execute on function public.work_update_time_entry(uuid, uuid, date, integer, text, uuid, time, time, uuid) to authenticated, service_role;
revoke execute on function public.work_delete_time_entry(uuid, uuid) from public, anon;
grant execute on function public.work_delete_time_entry(uuid, uuid) to authenticated, service_role;
revoke execute on function public.work_set_time_rate(uuid, uuid, numeric, text, date, uuid) from public, anon;
grant execute on function public.work_set_time_rate(uuid, uuid, numeric, text, date, uuid) to authenticated, service_role;
revoke execute on function public.work_approve_time_month(uuid, uuid, date, uuid) from public, anon;
grant execute on function public.work_approve_time_month(uuid, uuid, date, uuid) to authenticated, service_role;
revoke execute on function public.work_reopen_time_month(uuid, uuid, date, uuid) from public, anon;
grant execute on function public.work_reopen_time_month(uuid, uuid, date, uuid) to authenticated, service_role;
revoke execute on function public.work_time_month_report(uuid, date, uuid) from public, anon;
grant execute on function public.work_time_month_report(uuid, date, uuid) to authenticated, service_role;

revoke execute on function public.work_api_time_entries(uuid, date, date, uuid, uuid, uuid, int, int) from public, anon, authenticated;
grant execute on function public.work_api_time_entries(uuid, date, date, uuid, uuid, uuid, int, int) to service_role;

notify pgrst, 'reload schema';
