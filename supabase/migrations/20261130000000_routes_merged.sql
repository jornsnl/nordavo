-- Routes: Sequences and Running routes become one place (opdracht Julius,
-- 30 november 2026). A route is one batch of companies in one place: a mail
-- campaign in Instantly, a LinkedIn campaign in Seleqt, calling yourself, at
-- Max to find numbers, at Max to call, an Excel or CSV file, a portal
-- sequence, or anything else. Julius keeps control: nothing moves on by
-- itself after a route ends, he marks the batch as processed first.
--
--   1. Route type instead of channel (sales_routes.route_type): a choice list
--      in Settings, Sales lists (list_key route_type), with built in types and
--      extra types of your own. The old channel becomes a type (mail
--      Instantly, linkedin Seleqt, call calling myself or Max: calling for a
--      route of Noord50 or Max, other other) and goes.
--   2. Companies of a route. A linked route (campaign, sequence or call list)
--      takes its companies from the link, as before. Any other route gets its
--      own companies (sales_route_members), added by Claude or in the portal
--      (sales_add_route_members, sales_remove_route_members). A company is in
--      at most one open route of its own (refused unless forced). The view
--      sales_route_companies lists the companies of every route, either way.
--   3. Occupied: a company in an open route of its own counts as occupied
--      (sales_occupancy kind route, sales_company_occupation route,
--      sales_is_free, sales_check_outreach "route X"), so Claude knows it is
--      not free. The bucket of the company does not change.
--   4. The processing step. A route ends when its end date passed or its
--      campaign finished: the daily job (sales_finish_routes) stops the
--      outreach for the companies without a reply and puts the route on
--      status to_process, with the next action "Process the route". Nothing
--      else moves. When the batch is handled, a person (or Claude when asked)
--      marks it processed (sales_process_route): only then the companies
--      without a reply get after_end (cooled_down, free, next_route, or the
--      new leave: nothing happens), and the route is done. Open replies (a
--      reply that waits for a person) block that unless forced. Done comes
--      only from processing.
--   5. after_end next_route may now point to a route without a link: the
--      companies become its own companies.
--
-- The lead status in_sequence keeps its value; the app shows it as In
-- outreach (src/lib/sales/labels.ts).

-- ---------------------------------------------------------------------------
-- 0. The overview depends on the columns that change; it is made again below.
-- ---------------------------------------------------------------------------

drop view if exists public.sales_routes_overview;

-- ---------------------------------------------------------------------------
-- 1. Route type, a choice list
-- ---------------------------------------------------------------------------

alter table public.sales_choice_options drop constraint if exists sales_choice_options_list_key_check;
alter table public.sales_choice_options add constraint sales_choice_options_list_key_check
  check (list_key in ('prio', 'category', 'lead_status', 'contact_status', 'call_outcome', 'reject_reason', 'signal_type', 'route_type'));

create or replace function public.sales_choice_builtin(p_list text, p_value text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_list
    when 'prio' then p_value in ('1', '2', '3', '4', '5')
    when 'category' then p_value in ('development', 'data_bi', 'both')
    when 'lead_status' then p_value in ('new', 'enrich', 'ready', 'in_sequence', 'cooled_down', 'nee_geen_interesse', 'nu_niet', 'no_go', 'do_not_contact')
    when 'contact_status' then p_value in ('new', 'qualified', 'enrich', 'enriched', 'in_outreach', 'reached', 'not_reached', 'not_interested', 'do_not_contact')
    when 'call_outcome' then p_value in ('no_answer', 'call_back', 'reached_interested', 'meeting_planned', 'reached_not_interested',
      'not_interested_person', 'not_interested_company', 'not_now', 'do_not_contact', 'referred', 'wrong_person', 'wrong_number')
    when 'reject_reason' then p_value in ('no_vacancies', 'has_agency', 'offshore_no', 'too_small', 'too_expensive', 'no_time', 'bad_experience', 'wrong_moment')
    when 'signal_type' then p_value in ('funding', 'nieuwe_cto', 'employee_growth', 'meerdere_rollen', 'lang_open', 'vacature', 'remote_extern', 'freelance', 'overig',
      'india_outsourced', 'via_recruiter', 'stack_match', 'overname_product', 'interactie', 'ontslagen')
    when 'route_type' then p_value in ('instantly', 'seleqt', 'own_call', 'max_numbers', 'max_call', 'excel', 'sequence', 'other')
    else false
  end;
$$;

create or replace function public.sales_choice_options_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.builtin then
      raise exception 'A built in option cannot be deleted. Hide it instead.' using errcode = '22023';
    end if;
    return old;
  end if;
  new.label := btrim(new.label);
  new.description := nullif(btrim(new.description), '');
  new.builtin := public.sales_choice_builtin(new.list_key, new.value);
  if not new.builtin then
    if new.list_key not in ('prio', 'category', 'reject_reason', 'signal_type', 'route_type') then
      raise exception 'This list has fixed options: rename, explain, reorder or hide them' using errcode = '22023';
    end if;
    if new.list_key = 'prio' and (new.value !~ '^[0-9]{1,2}$' or new.value::integer not between 1 and 20) then
      raise exception 'A prio level is a number from 1 to 20' using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce((select auth.uid()), new.updated_by);
  return new;
end;
$$;

alter table public.sales_routes add column if not exists route_type text;
alter table public.sales_routes drop constraint if exists sales_routes_route_type_format;
alter table public.sales_routes add constraint sales_routes_route_type_format check (route_type ~ '^[a-z0-9_]{1,40}$');

-- The old channel becomes a type, once.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'sales_routes' and column_name = 'channel'
  ) then
    update public.sales_routes r
    set route_type = case
      when r.campaign_id is not null then
        coalesce((select case c.provider when 'seleqt' then 'seleqt' when 'instantly' then 'instantly' end
                  from public.campaigns c where c.id = r.campaign_id),
                 case r.channel when 'linkedin' then 'seleqt' when 'mail' then 'instantly' else 'other' end)
      when r.sequence_id is not null then 'sequence'
      when r.view_id is not null then 'own_call'
      when r.channel = 'mail' then 'instantly'
      when r.channel = 'linkedin' then 'seleqt'
      when r.channel = 'call' and (r.name ~* '(noord50|max)' or coalesce(r.owner_text, '') ~* '(noord50|max)') then 'max_call'
      when r.channel = 'call' then 'own_call'
      when r.channel = 'other' then 'other'
    end
    where r.route_type is null;
    alter table public.sales_routes drop column channel;
  end if;
end $$;

-- A type is a built in one or one from the list. Checked on change only, so
-- deleting an extra type never blocks other edits.
create or replace function public.sales_routes_check_type()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.route_type is null or (tg_op = 'UPDATE' and new.route_type is not distinct from old.route_type) then
    return new;
  end if;
  if public.sales_choice_builtin('route_type', new.route_type) then
    return new;
  end if;
  if not exists (select 1 from public.sales_choice_options where list_key = 'route_type' and value = new.route_type) then
    raise exception 'Unknown route type "%"', new.route_type using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke execute on function public.sales_routes_check_type() from public, anon, authenticated;

drop trigger if exists sales_routes_check_type on public.sales_routes;
create trigger sales_routes_check_type before insert or update of route_type on public.sales_routes
  for each row execute function public.sales_routes_check_type();

-- ---------------------------------------------------------------------------
-- 2. Status to_process, after_end leave, stopped_at
-- ---------------------------------------------------------------------------

alter table public.sales_routes drop constraint if exists sales_routes_status_check;
alter table public.sales_routes add constraint sales_routes_status_check
  check (status in ('planned', 'running', 'paused', 'to_process', 'done'));

alter table public.sales_routes drop constraint if exists sales_routes_after_end_check;
alter table public.sales_routes add constraint sales_routes_after_end_check
  check (after_end in ('cooled_down', 'free', 'next_route', 'leave'));

alter table public.sales_routes add column if not exists stopped_at timestamptz;

comment on column public.sales_routes.route_type is
  'What kind of route: a built in type (instantly, seleqt, own_call, max_numbers, max_call, excel, sequence, other) or one from Settings, Sales lists (list_key route_type).';
comment on column public.sales_routes.after_end is
  'What the companies without a reply get when the route is marked processed: cooled_down, free, next_route (next_route_id) or leave. sales_process_route().';
comment on column public.sales_routes.stopped_at is
  'When the outreach stopped (end date passed or campaign finished): the route waits to be processed (status to_process).';

-- ---------------------------------------------------------------------------
-- 3. The guard: the link (admin or Claude), stopping and finishing (the run
--    and the processing only), done only through processing, the type from
--    the link.
-- ---------------------------------------------------------------------------

create or replace function public.sales_routes_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_privileged boolean := coalesce((select auth.role()), '') = 'service_role' or public.is_admin();
  v_processing boolean := coalesce(current_setting('sales.route_process', true), '') = 'on';
  v_link_changed boolean;
  v_gone_only boolean;
begin
  if tg_op = 'INSERT' then
    v_link_changed := num_nonnulls(new.campaign_id, new.sequence_id, new.view_id) > 0;
    v_gone_only := false;
    if not v_processing and (new.finished_at is not null or new.finish_result is not null or new.stopped_at is not null) then
      raise exception 'Only the daily run or processing ends a route' using errcode = '42501';
    end if;
    if not v_processing and new.status = 'done' then
      raise exception 'Mark the route as processed to make it done' using errcode = '22023';
    end if;
  else
    v_link_changed := new.campaign_id is distinct from old.campaign_id
      or new.sequence_id is distinct from old.sequence_id
      or new.view_id is distinct from old.view_id;
    v_gone_only := v_link_changed
      and (new.campaign_id is not distinct from old.campaign_id
           or (new.campaign_id is null and not exists (select 1 from public.campaigns where id = old.campaign_id)))
      and (new.sequence_id is not distinct from old.sequence_id
           or (new.sequence_id is null and not exists (select 1 from public.sequences where id = old.sequence_id)))
      and (new.view_id is not distinct from old.view_id
           or (new.view_id is null and not exists (select 1 from public.sales_views where id = old.view_id)));
    if not v_processing and (new.finished_at is distinct from old.finished_at
        or new.finish_result is distinct from old.finish_result
        or new.stopped_at is distinct from old.stopped_at) then
      raise exception 'Only the daily run or processing ends a route' using errcode = '42501';
    end if;
    if not v_processing and new.status = 'done' and old.status is distinct from 'done' then
      raise exception 'Mark the route as processed to make it done' using errcode = '22023';
    end if;
  end if;

  if v_link_changed and not v_gone_only and not v_privileged then
    raise exception 'Only an admin or Claude can link a route to a campaign, sequence or call list' using errcode = '42501';
  end if;
  if new.view_id is not null and v_link_changed
     and not exists (select 1 from public.sales_views where id = new.view_id and is_call_list) then
    raise exception 'That saved view is not a call list';
  end if;
  if tg_op = 'UPDATE' and v_link_changed and not v_gone_only
     and num_nonnulls(new.campaign_id, new.sequence_id, new.view_id) > 0
     and exists (select 1 from public.sales_route_members m where m.route_id = new.id) then
    raise exception 'This route has companies of its own; remove them before you link it' using errcode = '22023';
  end if;

  -- A new link starts the route again.
  if tg_op = 'UPDATE' and v_link_changed and not v_gone_only then
    new.finished_at := null;
    new.finish_result := null;
    new.stopped_at := null;
    if new.status in ('done', 'to_process') then
      new.status := 'running';
    end if;
  end if;

  if new.route_type is null then
    if new.view_id is not null then
      new.route_type := 'own_call';
    elsif new.sequence_id is not null then
      new.route_type := 'sequence';
    elsif new.campaign_id is not null then
      select case c.provider when 'seleqt' then 'seleqt' when 'instantly' then 'instantly' else 'other' end
      into new.route_type from public.campaigns c where c.id = new.campaign_id;
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.sales_routes_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The companies of a route of its own
-- ---------------------------------------------------------------------------

create table if not exists public.sales_route_members (
  route_id uuid not null references public.sales_routes (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  added_at timestamptz not null default now(),
  added_by uuid references public.profiles (id) on delete set null,
  added_source text not null default 'handmatig' check (added_source in ('handmatig', 'claude', 'system')),
  primary key (route_id, company_id)
);

comment on table public.sales_route_members is
  'The companies of a route without a link (Max, Excel, calling yourself, ...). Written only through sales_add_route_members and sales_remove_route_members.';

create index if not exists sales_route_members_company_idx on public.sales_route_members (company_id);

alter table public.sales_route_members enable row level security;

drop policy if exists "Sales read route members" on public.sales_route_members;
create policy "Sales read route members" on public.sales_route_members
  for select to authenticated
  using ((select public.has_module('sales')));

revoke all on public.sales_route_members from anon, authenticated;
grant select on public.sales_route_members to authenticated;
grant all on public.sales_route_members to service_role;

-- Merging companies moves every foreign key; a pair that would be double goes.
-- (sales_merge_companies handles any foreign key to companies.)

/** The open route of its own that has the company, other than p_except. */
create or replace function public.sales_open_route_of(p_company uuid, p_except uuid default null)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select r.name
  from public.sales_route_members m
  join public.sales_routes r on r.id = m.route_id
  where m.company_id = p_company and r.finished_at is null
    and (p_except is null or r.id <> p_except)
  order by m.added_at desc
  limit 1;
$$;

revoke execute on function public.sales_open_route_of(uuid, uuid) from public, anon;
grant execute on function public.sales_open_route_of(uuid, uuid) to authenticated, service_role;

/**
 * Adds companies to a route of its own (a route without a link). Skipped,
 * with the reason: unknown, already in the route, do not contact, no go, own
 * contact, and unless p_force: in another open route, in a running campaign
 * or sequence, on a call list. Each company added gets a line in Activities.
 */
create or replace function public.sales_add_route_members(
  p_route uuid,
  p_companies uuid[],
  p_force boolean default false,
  p_source text default 'handmatig',
  p_actor uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_route public.sales_routes;
  v_company public.companies;
  v_id uuid;
  v_why text;
  -- p_actor counts only for the secret key (Claude, the jobs), as in sales_actor().
  v_actor uuid := case when coalesce((select auth.role()), '') = 'service_role' then p_actor else (select auth.uid()) end;
  v_added integer := 0;
  v_skipped jsonb := '[]';
begin
  if coalesce((select auth.role()), '') <> 'service_role' and not public.has_module('sales') then
    raise exception 'No access to sales' using errcode = '42501';
  end if;
  if p_source not in ('handmatig', 'claude', 'system') then
    raise exception 'Unknown source %', p_source;
  end if;
  if coalesce(cardinality(p_companies), 0) > 5000 then
    raise exception 'At most 5000 at once';
  end if;
  select * into v_route from public.sales_routes where id = p_route;
  if v_route.id is null then
    raise exception 'Route not found';
  end if;
  if v_route.finished_at is not null then
    raise exception 'The route % is done', v_route.name;
  end if;
  if num_nonnulls(v_route.campaign_id, v_route.sequence_id, v_route.view_id) > 0 then
    raise exception 'The route % takes its companies from its campaign, sequence or call list', v_route.name;
  end if;

  perform set_config('sales.source', p_source, true);
  perform set_config('sales.actor', coalesce(v_actor::text, ''), true);

  foreach v_id in array coalesce(p_companies, '{}') loop
    continue when v_id is null;
    select * into v_company from public.companies where id = v_id;
    v_why := case
      when v_company.id is null then 'unknown company'
      when exists (select 1 from public.sales_route_members m where m.route_id = p_route and m.company_id = v_id) then 'already in the route'
      when v_company.lead_status = 'do_not_contact' then 'do not contact'
      when v_company.lead_status = 'no_go' then 'no go'
      when v_company.own_contact or v_company.client_id is not null then 'own contact'
    end;
    if v_why is null and not p_force then
      v_why := coalesce(
        'in the route ' || public.sales_open_route_of(v_id, p_route),
        'in the campaign ' || public.sales_running_campaign(v_id, null),
        case when exists (select 1 from public.sequence_enrollments e where e.company_id = v_id and e.status in ('active', 'paused'))
          then 'in a sequence' end,
        case when v_company.bucket = 'call' then 'on a call list' end
      );
    end if;
    if v_why is not null then
      v_skipped := v_skipped || jsonb_build_object('company_id', v_id, 'name', v_company.name, 'reason', v_why);
      continue;
    end if;
    insert into public.sales_route_members (route_id, company_id, added_by, added_source)
    values (p_route, v_id, v_actor, p_source);
    insert into public.activities (company_id, channel, type, notes, source, created_by)
    values (v_id, 'system', 'note', left('Added to route ' || v_route.name, 2000), p_source, v_actor);
    v_added := v_added + 1;
  end loop;

  return jsonb_build_object('added', v_added, 'skipped', v_skipped);
end;
$$;

revoke execute on function public.sales_add_route_members(uuid, uuid[], boolean, text, uuid) from public, anon;
grant execute on function public.sales_add_route_members(uuid, uuid[], boolean, text, uuid) to authenticated, service_role;

/** Takes companies out of a route of its own, with a line in Activities. */
create or replace function public.sales_remove_route_members(
  p_route uuid,
  p_companies uuid[],
  p_source text default 'handmatig',
  p_actor uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_route public.sales_routes;
  -- p_actor counts only for the secret key (Claude, the jobs), as in sales_actor().
  v_actor uuid := case when coalesce((select auth.role()), '') = 'service_role' then p_actor else (select auth.uid()) end;
  v_removed uuid[];
begin
  if coalesce((select auth.role()), '') <> 'service_role' and not public.has_module('sales') then
    raise exception 'No access to sales' using errcode = '42501';
  end if;
  if p_source not in ('handmatig', 'claude', 'system') then
    raise exception 'Unknown source %', p_source;
  end if;
  select * into v_route from public.sales_routes where id = p_route;
  if v_route.id is null then
    raise exception 'Route not found';
  end if;
  if v_route.finished_at is not null then
    raise exception 'The route % is done', v_route.name;
  end if;
  with gone as (
    delete from public.sales_route_members
    where route_id = p_route and company_id = any (coalesce(p_companies, '{}'))
    returning company_id
  )
  select array_agg(company_id) into v_removed from gone;
  insert into public.activities (company_id, channel, type, notes, source, created_by)
  select c, 'system', 'note', left('Taken out of route ' || v_route.name, 2000), p_source, v_actor
  from unnest(coalesce(v_removed, '{}')) c;
  return jsonb_build_object('removed', coalesce(cardinality(v_removed), 0));
end;
$$;

revoke execute on function public.sales_remove_route_members(uuid, uuid[], text, uuid) from public, anon;
grant execute on function public.sales_remove_route_members(uuid, uuid[], text, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. The companies of every route, from the link or its own
-- ---------------------------------------------------------------------------

create or replace view public.sales_route_companies
with (security_invoker = true) as
select r.id as route_id, m.company_id, m.added_at as since, 'route'::text as via
from public.sales_routes r
join public.sales_route_members m on m.route_id = r.id
where num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0
union all
select r.id, cm.company_id, min(cm.added_at), 'campaign'
from public.sales_routes r
join public.campaign_members cm on cm.campaign_id = r.campaign_id
where r.campaign_id is not null
group by r.id, cm.company_id
union all
select r.id, e.company_id, min(e.started_at), 'sequence'
from public.sales_routes r
join public.sequence_enrollments e on e.sequence_id = r.sequence_id
where r.sequence_id is not null
group by r.id, e.company_id
union all
select r.id, co.id, co.bucket_changed_at, 'call_list'
from public.sales_routes r
join public.companies co on co.bucket = 'call' and co.bucket_view_id = r.view_id
where r.view_id is not null;

comment on view public.sales_route_companies is
  'Per route its companies: from its campaign, sequence or call list, or its own (sales_route_members). since: when the company came in.';

revoke all on public.sales_route_companies from anon;
grant select on public.sales_route_companies to authenticated, service_role;

/** A reply that still waits for a person: as replyWaiting() in src/lib/sales/routes.ts, plus a reply waiting for review. */
create or replace function public.sales_reply_open(p_company uuid, p_since timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.sales_replied_since(p_company, p_since)
    and (
      exists (
        select 1 from public.activities a
        where a.company_id = p_company and a.review_status = 'pending'
          and a.date >= coalesce(p_since, '-infinity'::timestamptz)
      )
      or exists (
        select 1 from public.companies c
        where c.id = p_company
          and c.pipeline_stage is null
          and coalesce(c.lead_status, '') not in ('nee_geen_interesse', 'nu_niet', 'no_go', 'do_not_contact')
          and coalesce(c.bucket, '') not in ('pipeline', 'parked', 'no_go')
      )
    );
$$;

revoke execute on function public.sales_reply_open(uuid, timestamptz) from public, anon;
grant execute on function public.sales_reply_open(uuid, timestamptz) to authenticated, service_role;

-- sales_replied_since was for the service role only; the overview (security
-- invoker) needs it for the people with the module sales too.
grant execute on function public.sales_replied_since(uuid, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The overview
-- ---------------------------------------------------------------------------

create view public.sales_routes_overview
with (security_invoker = true) as
select
  r.id,
  r.name,
  r.route_type,
  r.status,
  r.started_on,
  r.ends_on,
  r.company_count,
  r.owner_text,
  r.status_note,
  r.next_action,
  r.next_action_on,
  r.campaign_id,
  r.sequence_id,
  r.view_id,
  r.after_end,
  r.next_route_id,
  r.stopped_at,
  r.finished_at,
  r.finish_result,
  r.created_at,
  r.created_by,
  r.created_source,
  r.updated_at,
  r.updated_by,
  r.updated_source,
  case
    when r.campaign_id is not null then 'campaign'
    when r.sequence_id is not null then 'sequence'
    when r.view_id is not null then 'call_list'
  end as link_kind,
  coalesce(ca.name, sq.name, v.name) as link_name,
  coalesce(ca.status, sq.status) as link_status,
  ca.provider as link_provider,
  case
    when r.finished_at is not null then 'done'
    when r.status = 'to_process' or r.stopped_at is not null then 'to_process'
    when ca.id is not null then
      case ca.status when 'draft' then 'planned' when 'active' then 'running' when 'paused' then 'paused' when 'finished' then 'to_process' end
    else r.status
  end as effective_status,
  -- Companies: from the link or its own; a route with neither keeps the number by hand.
  case
    when num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 and coalesce(rc.companies, 0) = 0 then r.company_count
    else coalesce(rc.companies, 0)
  end as lead_count,
  coalesce(rc.companies, 0) as company_total,
  (num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 and coalesce(rc.companies, 0) = 0) as counted_by_hand,
  case
    when num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 and coalesce(rc.companies, 0) = 0 then null
    when r.finished_at is not null or r.stopped_at is not null then 0
    when r.campaign_id is not null then coalesce(cm.running, 0)
    when r.sequence_id is not null then coalesce(se.running, 0)
    else coalesce(rc.companies, 0) - coalesce(rc.replies, 0)
  end as running_count,
  case
    when num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 and coalesce(rc.companies, 0) = 0 then null
    else coalesce(rc.replies, 0)
  end as reply_count,
  case
    when num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 and coalesce(rc.companies, 0) = 0 then null
    else coalesce(rc.open_replies, 0)
  end as open_reply_count,
  nr.name as next_route_name
from public.sales_routes r
left join public.campaigns ca on ca.id = r.campaign_id
left join public.sequences sq on sq.id = r.sequence_id
left join public.sales_views v on v.id = r.view_id
left join public.sales_routes nr on nr.id = r.next_route_id
left join lateral (
  select
    count(*)::integer as companies,
    (count(*) filter (where public.sales_replied_since(x.company_id, x.since)))::integer as replies,
    (count(*) filter (where public.sales_reply_open(x.company_id, x.since)))::integer as open_replies
  from public.sales_route_companies x
  where x.route_id = r.id
) rc on true
left join lateral (
  select (count(distinct m.company_id) filter (where m.status in ('queued', 'active')))::integer as running
  from public.campaign_members m
  where r.campaign_id is not null and m.campaign_id = r.campaign_id
) cm on r.campaign_id is not null
left join lateral (
  select (count(distinct e.company_id) filter (
    where e.status in ('active', 'paused') and not public.sales_replied_since(e.company_id, e.started_at)))::integer as running
  from public.sequence_enrollments e
  where r.sequence_id is not null and e.sequence_id = r.sequence_id
) se on r.sequence_id is not null;

comment on view public.sales_routes_overview is
  'Routes with type, link (link_kind campaign, sequence or call_list), effective_status (to_process once stopped, done once processed), lead_count (companies from the link or its own, else company_count by hand; counted_by_hand), running_count, reply_count and open_reply_count (replies that wait for a person).';

revoke all on public.sales_routes_overview from anon;
grant select on public.sales_routes_overview to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Ending: stop the outreach, then wait to be processed
-- ---------------------------------------------------------------------------

/** The companies of a route without a reply since they came in. */
create or replace function public.sales_route_without_reply(p_route uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct x.company_id), '{}')
  from public.sales_route_companies x
  where x.route_id = p_route
    and not public.sales_replied_since(x.company_id, x.since)
    and not exists (
      select 1 from public.campaign_members m
      join public.sales_routes r on r.id = p_route and r.campaign_id = m.campaign_id
      where m.company_id = x.company_id and (m.replied_at is not null or m.status in ('replied', 'unsubscribed'))
    );
$$;

revoke execute on function public.sales_route_without_reply(uuid) from public, anon, authenticated;
grant execute on function public.sales_route_without_reply(uuid) to service_role;

/**
 * Stops the outreach of a route for its companies without a reply: queued and
 * active campaign members finish, active and paused enrollments finish with
 * their open tasks cancelled. A call list or a route of its own has nothing to
 * stop. Then the route waits: status to_process, stopped_at, and the next
 * action "Process the route" for today when there was none.
 */
create or replace function public.sales_route_stop(p_route uuid, p_today date default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_route public.sales_routes;
  v_ids uuid[];
  v_today date := coalesce(p_today, (now() at time zone 'Europe/Amsterdam')::date);
begin
  select * into v_route from public.sales_routes where id = p_route for update;
  if v_route.id is null or v_route.stopped_at is not null or v_route.finished_at is not null then
    return;
  end if;
  v_ids := public.sales_route_without_reply(p_route);
  if v_route.campaign_id is not null then
    update public.campaign_members set status = 'finished'
    where campaign_id = v_route.campaign_id and status in ('queued', 'active') and company_id = any (v_ids);
  elsif v_route.sequence_id is not null then
    update public.sequence_tasks t set status = 'cancelled'
    from public.sequence_enrollments e
    where t.enrollment_id = e.id and t.status = 'open'
      and e.sequence_id = v_route.sequence_id and e.status in ('active', 'paused')
      and e.company_id = any (v_ids);
    update public.sequence_enrollments set status = 'finished'
    where sequence_id = v_route.sequence_id and status in ('active', 'paused') and company_id = any (v_ids);
  end if;
  perform set_config('sales.route_process', 'on', true);
  update public.sales_routes
  set status = 'to_process',
      stopped_at = now(),
      next_action = coalesce(next_action, 'Process the route'),
      next_action_on = case when next_action is null then v_today else next_action_on end,
      updated_by = null,
      updated_source = 'system'
  where id = p_route;
  perform set_config('sales.route_process', '', true);
end;
$$;

revoke execute on function public.sales_route_stop(uuid, date) from public, anon, authenticated;
grant execute on function public.sales_route_stop(uuid, date) to service_role;

/**
 * Daily (job sales-routes-finish): every route that is not stopped or done,
 * whose ends_on passed (before today in Amsterdam) or whose campaign
 * finished, stops and waits to be processed. Nothing moves to another place:
 * that happens only when the route is marked processed.
 */
drop function if exists public.sales_finish_routes(date);
create or replace function public.sales_finish_routes(p_today date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, (now() at time zone 'Europe/Amsterdam')::date);
  v_route record;
  v_routes jsonb := '[]';
  v_errors jsonb := '[]';
begin
  for v_route in
    select r.id, r.name from public.sales_routes r
    left join public.campaigns c on c.id = r.campaign_id
    where r.finished_at is null and r.stopped_at is null
      and ((r.ends_on is not null and r.ends_on < v_today) or c.status = 'finished')
    order by r.ends_on nulls last, r.created_at
  loop
    begin
      perform public.sales_route_stop(v_route.id, v_today);
      v_routes := v_routes || jsonb_build_object(
        'id', v_route.id, 'name', v_route.name,
        'companies', (select count(*) from public.sales_route_companies x where x.route_id = v_route.id),
        'open_replies', (select count(*) from public.sales_route_companies x
                         where x.route_id = v_route.id and public.sales_reply_open(x.company_id, x.since)));
    exception when others then
      v_errors := v_errors || jsonb_build_object('id', v_route.id, 'name', v_route.name, 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('stopped', jsonb_array_length(v_routes), 'routes', v_routes, 'errors', v_errors);
end;
$$;

revoke execute on function public.sales_finish_routes(date) from public, anon, authenticated;
grant execute on function public.sales_finish_routes(date) to service_role;

-- ---------------------------------------------------------------------------
-- 8. Processing: only now the companies without a reply move on
-- ---------------------------------------------------------------------------

/**
 * Marks a route processed. A route that still runs is stopped first. Open
 * replies (sales_reply_open) block it unless p_force. Then the companies
 * without a reply get after_end:
 *
 *   cooled_down  bucket free and lead status cooled_down (ready again after a week);
 *   free         bucket free and lead status ready, at once;
 *   leave        nothing happens to them;
 *   next_route   into the next route: its campaign as a queued member
 *                (sales_triage), its sequence (sales_start_sequence), its
 *                call list (sales_triage), or for a route without a link its
 *                own companies (sales_add_route_members). When that cannot,
 *                cooled_down with the reason in Activities.
 *
 * A caller gives the contacts back (not with leave). Companies with a reply,
 * in the pipeline, parked, no go, do not contact, nee of geen interesse, nu
 * niet, or somewhere else are left as they are (skipped). The route becomes
 * done with the summary in finish_result.
 */
create or replace function public.sales_process_route(
  p_route uuid,
  p_force boolean default false,
  p_source text default 'handmatig',
  p_actor uuid default null,
  p_today date default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, (now() at time zone 'Europe/Amsterdam')::date);
  -- p_actor counts only for the secret key (Claude, the jobs), as in sales_actor().
  v_actor uuid := case when coalesce((select auth.role()), '') = 'service_role' then p_actor else (select auth.uid()) end;
  v_route public.sales_routes;
  v_next public.sales_routes;
  v_next_campaign public.campaigns;
  v_company public.companies;
  v_ids uuid[];
  v_open integer;
  v_route_reason text;
  v_reason text;
  v_why text;
  v_triage jsonb;
  v_note text;
  v_cooled integer := 0;
  v_freed integer := 0;
  v_moved integer := 0;
  v_left integer := 0;
  v_skipped jsonb := '[]';
  v_fallbacks jsonb := '[]';
  v_summary jsonb;
begin
  if coalesce((select auth.role()), '') <> 'service_role' and not public.has_module('sales') then
    raise exception 'No access to sales' using errcode = '42501';
  end if;
  if p_source not in ('handmatig', 'claude', 'system') then
    raise exception 'Unknown source %', p_source;
  end if;
  select * into v_route from public.sales_routes where id = p_route for update;
  if v_route.id is null then
    raise exception 'Route not found';
  end if;
  if v_route.finished_at is not null then
    raise exception 'The route % is already processed', v_route.name;
  end if;

  select count(*) into v_open from public.sales_route_companies x
  where x.route_id = p_route and public.sales_reply_open(x.company_id, x.since);
  if v_open > 0 and not p_force then
    raise exception '% % still wait for you in route %', v_open, case when v_open = 1 then 'reply' else 'replies' end, v_route.name
      using errcode = 'P0001', hint = 'open_replies';
  end if;

  perform public.sales_route_stop(p_route, v_today);
  select * into v_route from public.sales_routes where id = p_route;
  v_ids := public.sales_route_without_reply(p_route);

  perform set_config('sales.source', p_source, true);
  perform set_config('sales.actor', coalesce(v_actor::text, ''), true);

  if v_route.after_end = 'next_route' then
    select * into v_next from public.sales_routes where id = v_route.next_route_id;
    if v_next.id is null then
      v_route_reason := 'the next route is gone';
    elsif v_next.finished_at is not null then
      v_route_reason := 'the next route ' || v_next.name || ' is done';
    elsif v_next.campaign_id is not null then
      select * into v_next_campaign from public.campaigns where id = v_next.campaign_id;
      if v_next_campaign.status = 'finished' then
        v_route_reason := 'the campaign ' || v_next_campaign.name || ' of the next route is finished';
      elsif v_next_campaign.channel not in ('mail', 'linkedin') then
        v_route_reason := 'the campaign ' || v_next_campaign.name || ' of the next route is no mail or LinkedIn campaign';
      end if;
    end if;
  end if;

  for v_company in
    select * from public.companies where id = any (v_ids) order by name
  loop
    v_why := case
      when v_company.pipeline_stage is not null then 'in the pipeline'
      when v_company.lead_status in ('do_not_contact', 'no_go', 'nee_geen_interesse', 'nu_niet') then v_company.lead_status
      when v_company.bucket in ('pipeline', 'parked', 'no_go') then 'bucket ' || v_company.bucket
      when v_company.bucket = 'call' and v_company.bucket_view_id is distinct from v_route.view_id then 'on another call list'
      when v_company.bucket in ('mail_campaign', 'linkedin_campaign')
           and v_company.bucket_campaign_id is distinct from v_route.campaign_id then 'in another campaign'
      when public.sales_running_campaign(v_company.id, v_route.campaign_id) is not null then
        'in the campaign ' || public.sales_running_campaign(v_company.id, v_route.campaign_id)
      when exists (select 1 from public.sequence_enrollments e where e.company_id = v_company.id and e.status in ('active', 'paused'))
        then 'in another sequence'
      when public.sales_open_route_of(v_company.id, v_route.id) is not null then
        'in the route ' || public.sales_open_route_of(v_company.id, v_route.id)
    end;
    if v_why is not null then
      v_skipped := v_skipped || jsonb_build_object('company_id', v_company.id, 'name', v_company.name, 'reason', v_why);
      continue;
    end if;

    if v_route.after_end = 'leave' then
      v_left := v_left + 1;
      continue;
    end if;

    -- A caller gives the contacts back.
    if v_company.bucket = 'call' and v_company.bucket_caller_id is not null then
      update public.contacts set assigned_caller_id = null, assigned_until = null
      where company_id = v_company.id and assigned_caller_id = v_company.bucket_caller_id;
    end if;

    v_note := 'Route ' || v_route.name || ' processed without a reply';
    v_reason := null;

    if v_route.after_end = 'next_route' then
      v_reason := v_route_reason;
      if v_reason is null then
        begin
          perform public.sales_set_bucket(v_company.id, 'free', p_note => v_note);
          if v_next.campaign_id is not null then
            v_triage := public.sales_triage(array[v_company.id],
              case v_next_campaign.channel when 'linkedin' then 'linkedin_campaign' else 'mail_campaign' end,
              jsonb_build_object('campaign_id', v_next.campaign_id, 'note', v_note || ': on to route ' || v_next.name),
              'system', null);
          elsif v_next.view_id is not null then
            v_triage := public.sales_triage(array[v_company.id], 'call',
              jsonb_build_object('view_id', v_next.view_id, 'note', v_note || ': on to route ' || v_next.name),
              'system', null);
          elsif v_next.sequence_id is not null then
            perform public.sales_set_bucket(v_company.id, 'sequence', p_note => v_note || ': on to route ' || v_next.name);
            perform public.sales_start_sequence(v_next.sequence_id, v_company.id, null, v_today, 'system', null);
            v_triage := jsonb_build_object('moved', 1);
          else
            -- The next route has no link: the company becomes one of its own.
            -- This route is done after this, so it does not count as "another open route".
            v_triage := public.sales_add_route_members(v_next.id, array[v_company.id], true, 'system', null);
            v_triage := jsonb_build_object('moved', (v_triage ->> 'added')::integer, 'skipped', v_triage -> 'skipped');
          end if;
          if coalesce((v_triage ->> 'moved')::integer, 0) <> 1 then
            raise exception '%', coalesce(v_triage -> 'skipped' -> 0 ->> 'reason', 'the next route did not take it');
          end if;
        exception when others then
          v_reason := sqlerrm;
        end;
        perform set_config('sales.source', p_source, true);
        perform set_config('sales.actor', coalesce(v_actor::text, ''), true);
      end if;
      if v_reason is null then
        v_moved := v_moved + 1;
        continue;
      end if;
      v_fallbacks := v_fallbacks || jsonb_build_object('company_id', v_company.id, 'name', v_company.name, 'reason', v_reason);
      insert into public.activities (company_id, channel, type, notes, source, created_by, external_id)
      values (v_company.id, 'system', 'note',
        left('Route ' || v_route.name || ' processed without a reply. Could not go on to the next route ('
          || v_reason || '), so cooled down instead.', 2000),
        'system', null, 'route:fallback:' || v_route.id || ':' || v_company.id)
      on conflict (external_id) do nothing;
      v_note := v_note || ': cooled down (next route not possible)';
    end if;

    if v_route.after_end = 'free' then
      perform public.sales_set_bucket(v_company.id, 'free', p_note => v_note || ': free');
      update public.companies set lead_status = 'ready'
      where id = v_company.id and lead_status in ('in_sequence', 'cooled_down', 'new', 'enrich');
      v_freed := v_freed + 1;
    else
      perform public.sales_set_bucket(v_company.id, 'free', p_note => v_note);
      update public.companies set lead_status = 'cooled_down'
      where id = v_company.id and lead_status in ('in_sequence', 'ready', 'new', 'enrich');
      v_cooled := v_cooled + 1;
    end if;
  end loop;

  v_summary := jsonb_build_object(
    'finished_on', v_today,
    'after_end', v_route.after_end,
    'next_route_id', v_route.next_route_id,
    'moved', v_moved,
    'cooled_down', v_cooled,
    'freed', v_freed,
    'left', v_left,
    'skipped', v_skipped,
    'fallbacks', v_fallbacks,
    'open_replies', v_open,
    'forced', v_open > 0,
    'processed_by', v_actor,
    'processed_source', p_source
  );
  perform set_config('sales.route_process', 'on', true);
  update public.sales_routes
  set status = 'done', finished_at = now(), finish_result = v_summary,
      next_action = case when next_action = 'Process the route' then null else next_action end,
      next_action_on = case when next_action = 'Process the route' then null else next_action_on end,
      updated_by = v_actor, updated_source = p_source
  where id = p_route;
  perform set_config('sales.route_process', '', true);
  return jsonb_build_object('id', v_route.id, 'name', v_route.name) || v_summary;
end;
$$;

revoke execute on function public.sales_process_route(uuid, boolean, text, uuid, date) from public, anon;
grant execute on function public.sales_process_route(uuid, boolean, text, uuid, date) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Occupied: a company in an open route of its own
-- ---------------------------------------------------------------------------

create or replace view public.sales_occupancy
with (security_invoker = true) as
select
  m.company_id,
  m.contact_id,
  'campaign'::text as kind,
  c.channel,
  c.provider,
  c.name as label,
  m.campaign_id as ref_id,
  m.added_at as since,
  coalesce(m.ended_at, c.ended_at) as until,
  m.replied_at,
  m.status,
  m.status in ('queued', 'active') as active
from public.campaign_members m
join public.campaigns c on c.id = m.campaign_id
union all
select
  e.company_id,
  e.contact_id,
  'sequence',
  'sequence',
  'portal',
  s.name,
  e.sequence_id,
  e.started_at,
  case when e.status in ('finished', 'stopped') then e.updated_at end,
  (select min(a.date) from public.activities a
   where a.company_id = e.company_id and a.date >= e.started_at
     and (a.type = 'reply' or a.outcome in ('reply_positief', 'reply_neutraal', 'reply_negatief'))),
  e.status,
  e.status in ('active', 'paused')
from public.sequence_enrollments e
join public.sequences s on s.id = e.sequence_id
union all
select
  co.id,
  null::uuid,
  case when co.bucket_caller_id is not null then 'caller' else 'call_list' end,
  'bellen',
  'portal',
  coalesce(cl.name, v.name, 'Call list'),
  coalesce(co.bucket_caller_id, co.bucket_view_id),
  co.bucket_changed_at,
  co.bucket_until,
  null::timestamptz,
  'active',
  true
from public.companies co
left join public.callers cl on cl.id = co.bucket_caller_id
left join public.sales_views v on v.id = co.bucket_view_id
where co.bucket = 'call'
union all
select
  rm.company_id,
  null::uuid,
  'route',
  coalesce(r.route_type, 'other'),
  'portal',
  r.name,
  r.id,
  rm.added_at,
  r.finished_at,
  (select min(a.date) from public.activities a
   where a.company_id = rm.company_id and a.date >= rm.added_at
     and (a.type = 'reply' or a.outcome in ('reply_positief', 'reply_neutraal', 'reply_negatief'))),
  coalesce(case when r.finished_at is not null then 'done' when r.stopped_at is not null then 'to_process' else r.status end, 'running'),
  r.finished_at is null
from public.sales_route_members rm
join public.sales_routes r on r.id = rm.route_id;

grant select on public.sales_occupancy to authenticated, service_role, gtm_readonly;

create or replace view public.sales_company_occupation
with (security_invoker = true) as
select
  c.id as company_id,
  c.bucket,
  o.occupied_by,
  o.occupied_label,
  o.occupied_since,
  (c.bucket in ('incoming', 'free') and o.occupied_by is null) as free
from public.companies c
left join lateral (
  select t.occupied_by, t.occupied_label, t.occupied_since
  from (
    select 'call'::text as occupied_by,
      coalesce(nullif(btrim(cl.name), ''), nullif(btrim(v.name), ''), 'Call list') as occupied_label,
      c.bucket_changed_at as occupied_since,
      1 as ord
    from (select 1) x
    left join public.callers cl on cl.id = c.bucket_caller_id
    left join public.sales_views v on v.id = c.bucket_view_id
    where c.bucket = 'call'
    union all
    select case ca.channel when 'linkedin' then 'linkedin_campaign' else 'mail_campaign' end,
      ca.name, m.added_at, 2
    from public.campaign_members m
    join public.campaigns ca on ca.id = m.campaign_id
    where m.company_id = c.id and m.status in ('queued', 'active') and ca.status in ('active', 'paused', 'draft')
    union all
    select 'sequence', s.name, e.started_at, 3
    from public.sequence_enrollments e
    join public.sequences s on s.id = e.sequence_id
    where e.company_id = c.id and e.status in ('active', 'paused')
    union all
    select 'route', r.name, rm.added_at, 4
    from public.sales_route_members rm
    join public.sales_routes r on r.id = rm.route_id
    where rm.company_id = c.id and r.finished_at is null
  ) t
  order by t.ord, t.occupied_since desc nulls last
  limit 1
) o on true;

comment on view public.sales_company_occupation is
  'Per company: occupied_by (call, mail_campaign, linkedin_campaign, sequence, route or null), occupied_label, occupied_since and free (bucket incoming or free and nowhere in).';

revoke all on public.sales_company_occupation from anon;
grant select on public.sales_company_occupation to authenticated, service_role;

create or replace function public.sales_is_free(p_company public.companies)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_company.bucket in ('incoming', 'free')
    and not exists (
      select 1 from public.campaign_members m
      join public.campaigns ca on ca.id = m.campaign_id
      where m.company_id = p_company.id and m.status in ('queued', 'active') and ca.status in ('active', 'paused', 'draft')
    )
    and not exists (
      select 1 from public.sequence_enrollments e
      where e.company_id = p_company.id and e.status in ('active', 'paused')
    )
    and not exists (
      select 1 from public.sales_route_members rm
      join public.sales_routes r on r.id = rm.route_id
      where rm.company_id = p_company.id and r.finished_at is null
    );
$$;

revoke execute on function public.sales_is_free(public.companies) from public, anon;
grant execute on function public.sales_is_free(public.companies) to authenticated, service_role;

-- The exclusion check: as in 20261127000000_sales_call_list_shield.sql, plus "route X".
create or replace function public.sales_check_outreach(p_items text[], p_actor uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_item text;
  v_clean text;
  v_email text;
  v_domain text;
  v_contact public.contacts;
  v_company public.companies;
  v_reasons text[];
  v_out jsonb := '[]';
  v_today date := (now() at time zone 'Europe/Amsterdam')::date;
  v_campaign text;
  v_call_list text;
  v_route text;
  v_free boolean;
begin
  if (select auth.role()) <> 'service_role' and not public.has_module('sales') then
    raise exception 'No access to sales' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_items), 0) > 2000 then
    raise exception 'At most 2000 at once';
  end if;

  foreach v_item in array coalesce(p_items, '{}') loop
    v_clean := lower(btrim(coalesce(v_item, '')));
    continue when v_clean = '';
    v_contact := null;
    v_company := null;
    v_email := null;
    v_reasons := '{}';

    if v_clean like '%@%' then
      v_email := regexp_replace(v_clean, '^mailto:', '');
      v_domain := public.normalize_domain(split_part(v_email, '@', 2));
      select * into v_contact from public.contacts where lower(email) = v_email order by created_at limit 1;
      if v_contact.id is not null then
        select * into v_company from public.companies where id = v_contact.company_id;
      end if;
    else
      v_domain := public.normalize_domain(v_clean);
    end if;
    v_free := v_domain ~ '^(gmail|googlemail|hotmail|outlook|live|icloud|me|yahoo|ziggo|kpnmail|kpnplanet|planet|xs4all|home|chello|hetnet|casema|quicknet|upcmail|protonmail|proton)\.';
    if v_company.id is null and v_domain is not null and not v_free then
      select * into v_company from public.companies
      where domain = v_domain or v_domain = any (alias_domains)
      order by (domain = v_domain) desc, created_at
      limit 1;
    end if;

    if v_company.id is null then
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'input', v_item, 'allowed', true, 'company_id', null, 'company', null,
        'reasons', jsonb_build_array('not in the portal')));
      continue;
    end if;

    if v_company.own_contact or v_company.client_id is not null or v_company.status = 'klant' then
      v_reasons := v_reasons || coalesce('own contact (' || nullif(v_company.own_contact_reason, '') || ')', 'own contact');
    end if;
    if v_company.pipeline_stage is not null and v_company.pipeline_stage <> 'lost' then
      v_reasons := v_reasons || ('pipeline (' || v_company.pipeline_stage || ')');
    end if;
    if v_company.lead_status = 'do_not_contact'
       or exists (select 1 from public.suppression s where s.company_id = v_company.id and s.scope in ('alle_kanalen', 'alleen_mail'))
       or (v_contact.id is not null and (v_contact.status = 'do_not_contact' or v_contact.no_mail
           or exists (select 1 from public.suppression s where (s.contact_id = v_contact.id or lower(s.email) = v_email) and s.scope in ('alle_kanalen', 'alleen_mail'))))
       or (v_email is not null and exists (select 1 from public.suppression s where lower(s.email) = v_email and s.scope in ('alle_kanalen', 'alleen_mail'))) then
      v_reasons := v_reasons || 'do not contact'::text;
    end if;
    if v_company.lead_status = 'no_go' or v_company.icp_decision = 'NO_GO' then
      v_reasons := v_reasons || coalesce('no go: ' || nullif(btrim(v_company.icp_reason), ''), 'no go');
    end if;
    if v_company.lead_status = 'in_sequence'
       or exists (select 1 from public.sequence_enrollments e where e.company_id = v_company.id and e.status in ('active', 'paused')) then
      v_reasons := v_reasons || 'in sequence'::text;
    end if;
    select c.name into v_campaign
    from public.campaign_members m join public.campaigns c on c.id = m.campaign_id
    where m.company_id = v_company.id and m.status in ('queued', 'active') and c.status in ('active', 'paused', 'draft')
    order by m.added_at desc limit 1;
    if v_campaign is not null then
      v_reasons := v_reasons || ('campagne ' || v_campaign);
    end if;
    if v_company.bucket = 'call' then
      select coalesce(nullif(btrim(cl.name), ''), nullif(btrim(v.name), ''), 'zonder naam') into v_call_list
      from (select 1) x
      left join public.callers cl on cl.id = v_company.bucket_caller_id
      left join public.sales_views v on v.id = v_company.bucket_view_id;
      v_reasons := v_reasons || ('bellijst ' || v_call_list);
    end if;
    -- In an open route of its own (Max, Excel, calling yourself, ...).
    v_route := public.sales_open_route_of(v_company.id, null);
    if v_route is not null then
      v_reasons := v_reasons || ('route ' || v_route);
    end if;
    if v_company.lead_status = 'nee_geen_interesse' and v_company.recontact_from > v_today then
      v_reasons := v_reasons || ('nee_geen_interesse tot ' || to_char(v_company.recontact_from, 'YYYY-MM-DD'));
    end if;
    if v_company.lead_status = 'nu_niet' and v_company.recontact_from > v_today then
      v_reasons := v_reasons || ('nu_niet tot ' || to_char(v_company.recontact_from, 'YYYY-MM-DD'));
    end if;
    if v_company.lead_status = 'cooled_down' and v_company.recontact_from > v_today then
      v_reasons := v_reasons || 'minder dan 1 week sinds de vorige route zonder nieuw signaal'::text;
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'input', v_item,
      'allowed', cardinality(v_reasons) = 0,
      'company_id', v_company.id,
      'company', v_company.name,
      'contact_id', v_contact.id,
      'lead_status', v_company.lead_status,
      'reasons', to_jsonb(v_reasons)
    ));
  end loop;
  return v_out;
end;
$$;

revoke execute on function public.sales_check_outreach(text[], uuid) from public, anon;
grant execute on function public.sales_check_outreach(text[], uuid) to authenticated, service_role;
