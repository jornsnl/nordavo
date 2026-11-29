-- Routes: everything in one place (opdracht Julius, 30 november 2026, after
-- 20261130000000_routes_merged.sql).
--
--   1. Every campaign (Instantly, Seleqt) and every portal sequence gets its
--      own route, also the ones made later (triggers on campaigns and
--      sequences). A hand kept route that is clearly the same campaign is
--      linked instead of a second route: the same name (with or without
--      "Instantly · " or "Seleqt · " in front), or its status note names the
--      campaign number ("campagne 7240"). A campaign or sequence that was
--      already finished gets a route that is done at once (finish_result
--      imported), so it shows only with Show done too. Routes made this way
--      have created_source system.
--   2. Occupied until processed: while a route waits to be processed (stopped,
--      not done), every company of it counts as occupied, also the companies
--      of a linked campaign or sequence whose own rows already say finished.
--      So a batch is never used again before Julius marked it processed
--      (sales_open_route_of, and through it sales_check_outreach,
--      sales_is_free, sales_company_occupation, sales_occupancy, and the skip
--      reasons of sales_add_route_members and sales_process_route).
--   5. One route per campaign and per sequence: linking a second route to a
--      campaign or sequence that has one is refused, with the name of the
--      route it has.
--   4. The daily run also stops the route of a sequence that was archived, as
--      it does for a campaign that finished.
--   3. A linked route whose campaign has no members registered yet shows the
--      number by hand (company_count), with counted_by_hand, until the members
--      are registered.

-- ---------------------------------------------------------------------------
-- 0. Source system for routes the portal makes itself
-- ---------------------------------------------------------------------------

alter table public.sales_routes drop constraint if exists sales_routes_created_source_check;
alter table public.sales_routes add constraint sales_routes_created_source_check
  check (created_source in ('handmatig', 'claude', 'system'));

create or replace function public.sales_routes_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- The secret key (Claude, the jobs), an admin, or the portal itself making
  -- the route of a new campaign or sequence (sales.route_system).
  v_privileged boolean := coalesce((select auth.role()), '') = 'service_role' or public.is_admin()
    or coalesce(current_setting('sales.route_system', true), '') = 'on';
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
  -- One route per campaign and per sequence: each already gets its own.
  if v_link_changed and not v_gone_only and new.campaign_id is not null
     and exists (select 1 from public.sales_routes x where x.campaign_id = new.campaign_id and x.id <> new.id) then
    raise exception 'The campaign already has the route %; change that route instead',
      (select x.name from public.sales_routes x where x.campaign_id = new.campaign_id and x.id <> new.id order by x.created_at limit 1)
      using errcode = '23505';
  end if;
  if v_link_changed and not v_gone_only and new.sequence_id is not null
     and exists (select 1 from public.sales_routes x where x.sequence_id = new.sequence_id and x.id <> new.id) then
    raise exception 'The sequence already has the route %; change that route instead',
      (select x.name from public.sales_routes x where x.sequence_id = new.sequence_id and x.id <> new.id order by x.created_at limit 1)
      using errcode = '23505';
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
-- 1. A route for every campaign and sequence
-- ---------------------------------------------------------------------------

/** The route name of a campaign: "Instantly · <name>", unless the name already starts with the provider. */
create or replace function public.sales_campaign_route_name(p_name text, p_provider text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_name ~* ('^\s*' || coalesce(p_provider, '') || '\s*·') then btrim(p_name)
    else left(initcap(coalesce(p_provider, 'campaign')) || ' · ' || btrim(p_name), 200)
  end;
$$;

/**
 * The route of a campaign: links a hand kept route that is the same campaign
 * (same name, or its status note names "campagne <external id>"), else makes
 * one. A finished campaign gets a route that is done at once. Returns the id.
 */
create or replace function public.sales_route_for_campaign(p_campaign uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign public.campaigns;
  v_name text;
  v_route uuid;
  v_type text;
begin
  select * into v_campaign from public.campaigns where id = p_campaign;
  if v_campaign.id is null then
    return null;
  end if;
  select id into v_route from public.sales_routes where campaign_id = p_campaign order by created_at limit 1;
  if v_route is not null then
    return v_route;
  end if;
  v_name := public.sales_campaign_route_name(v_campaign.name, v_campaign.provider);
  v_type := case v_campaign.provider when 'seleqt' then 'seleqt' when 'instantly' then 'instantly' else 'other' end;

  perform set_config('sales.route_system', 'on', true);

  -- A hand kept route of the same campaign: link it.
  select r.id into v_route
  from public.sales_routes r
  where num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0
    and r.finished_at is null
    and not exists (select 1 from public.sales_route_members m where m.route_id = r.id)
    and (
      lower(btrim(r.name)) in (lower(btrim(v_campaign.name)), lower(v_name))
      or (v_campaign.external_id is not null and v_campaign.external_id ~ '^[0-9]+$'
          and coalesce(r.status_note, '') ~* ('campa[i]?gne?\s+' || v_campaign.external_id || '([^0-9]|$)'))
    )
  order by r.created_at
  limit 1;

  if v_route is not null then
    update public.sales_routes
    set campaign_id = p_campaign, route_type = coalesce(route_type, v_type),
        updated_by = null, updated_source = 'system'
    where id = v_route;
  elsif v_campaign.status = 'finished' then
    perform set_config('sales.route_process', 'on', true);
    insert into public.sales_routes (
      name, route_type, status, started_on, campaign_id, stopped_at, finished_at, finish_result,
      created_by, created_source, updated_by, updated_source
    ) values (
      v_name, v_type, 'done', (v_campaign.started_at at time zone 'Europe/Amsterdam')::date, p_campaign,
      coalesce(v_campaign.ended_at, now()), coalesce(v_campaign.ended_at, now()),
      jsonb_build_object('imported', true, 'note', 'The campaign was already finished when its route was made'),
      null, 'system', null, 'system'
    ) returning id into v_route;
    perform set_config('sales.route_process', '', true);
  else
    insert into public.sales_routes (
      name, route_type, status, started_on, campaign_id, created_by, created_source, updated_by, updated_source
    ) values (
      v_name, v_type,
      case v_campaign.status when 'draft' then 'planned' when 'paused' then 'paused' else 'running' end,
      (v_campaign.started_at at time zone 'Europe/Amsterdam')::date, p_campaign,
      null, 'system', null, 'system'
    ) returning id into v_route;
  end if;

  perform set_config('sales.route_system', '', true);
  return v_route;
end;
$$;

revoke execute on function public.sales_route_for_campaign(uuid) from public, anon, authenticated;
grant execute on function public.sales_route_for_campaign(uuid) to service_role;

/** The route of a portal sequence: "Sequence · <name>"; an archived sequence gets a route that is done. */
create or replace function public.sales_route_for_sequence(p_sequence uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sequence public.sequences;
  v_route uuid;
begin
  select * into v_sequence from public.sequences where id = p_sequence;
  if v_sequence.id is null then
    return null;
  end if;
  select id into v_route from public.sales_routes where sequence_id = p_sequence order by created_at limit 1;
  if v_route is not null then
    return v_route;
  end if;
  perform set_config('sales.route_system', 'on', true);
  if v_sequence.status = 'archived' then
    perform set_config('sales.route_process', 'on', true);
    insert into public.sales_routes (
      name, route_type, status, sequence_id, stopped_at, finished_at, finish_result,
      created_by, created_source, updated_by, updated_source
    ) values (
      left('Sequence · ' || btrim(v_sequence.name), 200), 'sequence', 'done', p_sequence, now(), now(),
      jsonb_build_object('imported', true, 'note', 'The sequence was already archived when its route was made'),
      null, 'system', null, 'system'
    ) returning id into v_route;
    perform set_config('sales.route_process', '', true);
  else
    insert into public.sales_routes (
      name, route_type, status, sequence_id, created_by, created_source, updated_by, updated_source
    ) values (
      left('Sequence · ' || btrim(v_sequence.name), 200), 'sequence',
      case v_sequence.status when 'active' then 'running' else 'planned' end, p_sequence,
      null, 'system', null, 'system'
    ) returning id into v_route;
  end if;
  perform set_config('sales.route_system', '', true);
  return v_route;
end;
$$;

revoke execute on function public.sales_route_for_sequence(uuid) from public, anon, authenticated;
grant execute on function public.sales_route_for_sequence(uuid) to service_role;

create or replace function public.campaigns_make_route()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sales_route_for_campaign(new.id);
  return null;
end;
$$;

revoke execute on function public.campaigns_make_route() from public, anon, authenticated;

drop trigger if exists campaigns_make_route on public.campaigns;
create trigger campaigns_make_route after insert on public.campaigns
  for each row execute function public.campaigns_make_route();

create or replace function public.sequences_make_route()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sales_route_for_sequence(new.id);
  return null;
end;
$$;

revoke execute on function public.sequences_make_route() from public, anon, authenticated;

drop trigger if exists sequences_make_route on public.sequences;
create trigger sequences_make_route after insert on public.sequences
  for each row execute function public.sequences_make_route();

-- The campaigns and sequences that are there already, oldest first.
do $$
declare
  v_id uuid;
begin
  for v_id in select id from public.campaigns order by started_at nulls last, id loop
    perform public.sales_route_for_campaign(v_id);
  end loop;
  for v_id in select id from public.sequences order by created_at, id loop
    perform public.sales_route_for_sequence(v_id);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Occupied until processed
-- ---------------------------------------------------------------------------

/**
 * The open route that has the company, other than p_except: a route of its
 * own that is not done, or any route that stopped and waits to be processed.
 */
create or replace function public.sales_open_route_of(p_company uuid, p_except uuid default null)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select r.name
  from public.sales_route_companies x
  join public.sales_routes r on r.id = x.route_id
  where x.company_id = p_company and r.finished_at is null
    and (x.via = 'route' or r.stopped_at is not null)
    and (p_except is null or r.id <> p_except)
    -- A second route on the same campaign, sequence or call list as p_except
    -- (a hand route an admin linked next to the route made for it) is the
    -- same batch, not another route: else processing one of them would skip
    -- every company as "in the route" of the other.
    and not exists (
      select 1 from public.sales_routes e
      where e.id = p_except
        and (e.campaign_id = r.campaign_id or e.sequence_id = r.sequence_id or e.view_id = r.view_id)
    )
  order by x.since desc nulls last
  limit 1;
$$;

revoke execute on function public.sales_open_route_of(uuid, uuid) from public, anon;
grant execute on function public.sales_open_route_of(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The overview: a linked route without registered members shows the number by hand
-- ---------------------------------------------------------------------------

create or replace view public.sales_routes_overview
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
  -- Companies: from the link or its own. A route without either (or a linked
  -- route whose campaign has no members registered yet, with a number by hand)
  -- shows the number by hand.
  case
    when coalesce(rc.companies, 0) = 0 and (num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 or r.company_count is not null) then r.company_count
    else coalesce(rc.companies, 0)
  end as lead_count,
  coalesce(rc.companies, 0) as company_total,
  (coalesce(rc.companies, 0) = 0 and (num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 or r.company_count is not null)) as counted_by_hand,
  case
    when coalesce(rc.companies, 0) = 0 and (num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 or r.company_count is not null) then null
    when r.finished_at is not null or r.stopped_at is not null then 0
    when r.campaign_id is not null then coalesce(cm.running, 0)
    when r.sequence_id is not null then coalesce(se.running, 0)
    else coalesce(rc.companies, 0) - coalesce(rc.replies, 0)
  end as running_count,
  case
    when coalesce(rc.companies, 0) = 0 and (num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 or r.company_count is not null) then null
    else coalesce(rc.replies, 0)
  end as reply_count,
  case
    when coalesce(rc.companies, 0) = 0 and (num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 or r.company_count is not null) then null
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
  'Routes with type, link (link_kind campaign, sequence or call_list), effective_status (to_process once stopped, done once processed), lead_count (companies from the link or its own, else company_count by hand, also for a linked route with no members registered yet; counted_by_hand), running_count, reply_count and open_reply_count (replies that wait for a person).';

revoke all on public.sales_routes_overview from anon;
grant select on public.sales_routes_overview to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Occupancy views and free, with the waiting routes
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
  x.company_id,
  null::uuid,
  'route',
  coalesce(r.route_type, 'other'),
  'portal',
  r.name,
  r.id,
  x.since,
  r.finished_at,
  (select min(a.date) from public.activities a
   where a.company_id = x.company_id and a.date >= coalesce(x.since, '-infinity'::timestamptz)
     and (a.type = 'reply' or a.outcome in ('reply_positief', 'reply_neutraal', 'reply_negatief'))),
  coalesce(case when r.finished_at is not null then 'done' when r.stopped_at is not null then 'to_process' else r.status end, 'running'),
  r.finished_at is null
from public.sales_route_companies x
join public.sales_routes r on r.id = x.route_id
-- Its own companies always (also done, as history); the companies of a
-- linked route only while it waits to be processed (else the campaign,
-- sequence or call list rows above already say where they are).
where x.via = 'route' or (r.stopped_at is not null and r.finished_at is null);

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
    select 'route', r.name, x.since, 4
    from public.sales_route_companies x
    join public.sales_routes r on r.id = x.route_id
    where x.company_id = c.id and r.finished_at is null
      and (x.via = 'route' or r.stopped_at is not null)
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
    and public.sales_open_route_of(p_company.id, null) is null;
$$;

revoke execute on function public.sales_is_free(public.companies) from public, anon;
grant execute on function public.sales_is_free(public.companies) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. The daily run: also the route of an archived sequence stops
-- ---------------------------------------------------------------------------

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
    left join public.sequences sq on sq.id = r.sequence_id
    where r.finished_at is null and r.stopped_at is null
      and ((r.ends_on is not null and r.ends_on < v_today) or c.status = 'finished' or sq.status = 'archived')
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
