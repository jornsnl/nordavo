-- Running routes linked to the outreach itself (opdracht Julius, 29 november
-- 2026): one route model.
--
--   1. A route can be linked to exactly one of: a campaign (Instantly or
--      Seleqt, public.campaigns), a portal sequence or a call list (a saved
--      view with is_call_list). At most one link (sales_routes_one_link). A
--      route without a link stays as it was: handwork, the end date does
--      nothing. Only an admin or Claude (the MCP, with the secret key) sets or
--      changes the link (trigger sales_routes_guard); members with the module
--      Sales keep every other field.
--   2. sales_routes_overview (view): per route the link (kind, name, status),
--      the status (a campaign route follows the campaign), and the counts from
--      the link: lead_count (companies), running_count and reply_count. An
--      unlinked route keeps company_count by hand as lead_count.
--   3. after_end per route: cooled_down (default), free or next_route (with
--      next_route_id). sales_finish_routes() runs once a day (job
--      sales-routes-finish): a linked route whose ends_on passed, or whose
--      campaign finished, ends. Its leads without a reply get the choice of
--      the route; leads with a reply are never moved. Every move is a bucket
--      or lead status change in Activities; a next route that cannot take a
--      lead falls back to cooled_down with the reason in Activities. The route
--      gets status done, finished_at and a summary (finish_result).
--   4. Notes: note becomes status_note (Stand van zaken), plus next_action
--      and next_action_on. The old column note goes (nothing else reads it).
--   5. updated_source may be system (the daily run).
--
-- sales_check_outreach() needs no change: a lead in a linked route is in the
-- campaign, the sequence or on the call list of that route, and the check
-- already refuses those (campagne X, in sequence, bellijst X).

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------

alter table public.sales_routes
  add column if not exists campaign_id uuid references public.campaigns (id) on delete set null,
  add column if not exists sequence_id uuid references public.sequences (id) on delete set null,
  add column if not exists view_id uuid references public.sales_views (id) on delete set null,
  add column if not exists after_end text not null default 'cooled_down',
  add column if not exists next_route_id uuid references public.sales_routes (id) on delete set null,
  add column if not exists status_note text,
  add column if not exists next_action text,
  add column if not exists next_action_on date,
  add column if not exists finished_at timestamptz,
  add column if not exists finish_result jsonb;

alter table public.sales_routes drop constraint if exists sales_routes_one_link;
alter table public.sales_routes add constraint sales_routes_one_link
  check (num_nonnulls(campaign_id, sequence_id, view_id) <= 1);
alter table public.sales_routes drop constraint if exists sales_routes_after_end_check;
alter table public.sales_routes add constraint sales_routes_after_end_check
  check (after_end in ('cooled_down', 'free', 'next_route'));
alter table public.sales_routes drop constraint if exists sales_routes_next_not_self;
alter table public.sales_routes add constraint sales_routes_next_not_self
  check (next_route_id is null or next_route_id <> id);
alter table public.sales_routes drop constraint if exists sales_routes_status_note_check;
alter table public.sales_routes add constraint sales_routes_status_note_check
  check (char_length(status_note) <= 8000);
alter table public.sales_routes drop constraint if exists sales_routes_next_action_check;
alter table public.sales_routes add constraint sales_routes_next_action_check
  check (char_length(next_action) <= 300);

-- The daily run writes as system.
alter table public.sales_routes drop constraint if exists sales_routes_updated_source_check;
alter table public.sales_routes add constraint sales_routes_updated_source_check
  check (updated_source in ('handmatig', 'claude', 'system'));

-- The single note becomes the status note (Stand van zaken).
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'sales_routes' and column_name = 'note'
  ) then
    update public.sales_routes set status_note = note where status_note is null and note is not null;
    alter table public.sales_routes drop column note;
  end if;
end $$;

comment on table public.sales_routes is
  'Running routes (docs/sales.md, Running routes): outreach that runs now, optionally linked to one campaign, sequence or call list (counts and the end follow the link).';
comment on column public.sales_routes.after_end is
  'What leads without a reply get when a linked route ends: cooled_down, free or next_route (next_route_id). sales_finish_routes().';

create index if not exists sales_routes_campaign_idx on public.sales_routes (campaign_id) where campaign_id is not null;
create index if not exists sales_routes_sequence_idx on public.sales_routes (sequence_id) where sequence_id is not null;
create index if not exists sales_routes_view_idx on public.sales_routes (view_id) where view_id is not null;

-- ---------------------------------------------------------------------------
-- 2. The link: only an admin or Claude
-- ---------------------------------------------------------------------------

-- Who may link: an admin, or the secret key (the MCP and the jobs). A link
-- that goes because its campaign, sequence or call list was deleted (on
-- delete set null) is allowed for everyone. A new link starts the route
-- again (finished_at empty). An empty channel follows the link.
create or replace function public.sales_routes_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_privileged boolean := coalesce((select auth.role()), '') = 'service_role' or public.is_admin();
  v_link_changed boolean;
  v_gone_only boolean;
begin
  if tg_op = 'INSERT' then
    v_link_changed := num_nonnulls(new.campaign_id, new.sequence_id, new.view_id) > 0;
    v_gone_only := false;
    if not v_privileged and (new.finished_at is not null or new.finish_result is not null) then
      raise exception 'Only the daily run finishes a route' using errcode = '42501';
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
    if not v_privileged and (new.finished_at is distinct from old.finished_at or new.finish_result is distinct from old.finish_result) then
      raise exception 'Only the daily run finishes a route' using errcode = '42501';
    end if;
  end if;

  if v_link_changed and not v_gone_only and not v_privileged then
    raise exception 'Only an admin or Claude can link a route to a campaign, sequence or call list' using errcode = '42501';
  end if;
  if new.view_id is not null and v_link_changed
     and not exists (select 1 from public.sales_views where id = new.view_id and is_call_list) then
    raise exception 'That saved view is not a call list';
  end if;

  if tg_op = 'UPDATE' and v_link_changed and not v_gone_only then
    new.finished_at := null;
    new.finish_result := null;
  end if;

  if new.channel is null then
    if new.view_id is not null then
      new.channel := 'call';
    elsif new.campaign_id is not null then
      select case c.channel when 'bellen' then 'call' when 'mail' then 'mail' when 'linkedin' then 'linkedin' end
      into new.channel from public.campaigns c where c.id = new.campaign_id;
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.sales_routes_guard() from public, anon, authenticated;

drop trigger if exists sales_routes_guard on public.sales_routes;
create trigger sales_routes_guard before insert or update on public.sales_routes
  for each row execute function public.sales_routes_guard();

-- ---------------------------------------------------------------------------
-- 3. The overview with the counts from the link
-- ---------------------------------------------------------------------------

-- A reply: the same as everywhere (sales_occupancy, sequence_enrollments_bucket).
create or replace view public.sales_routes_overview
with (security_invoker = true) as
select
  r.id,
  r.name,
  r.channel,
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
    when ca.id is not null then
      case ca.status when 'draft' then 'planned' when 'active' then 'running' when 'paused' then 'paused' when 'finished' then 'done' end
    else r.status
  end as effective_status,
  case
    when num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 then r.company_count
    else coalesce(cm.leads, se.leads, cl.leads, 0)
  end as lead_count,
  case
    when num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 then null
    else coalesce(cm.running, se.running, cl.running, 0)
  end as running_count,
  case
    when num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 0 then null
    else coalesce(cm.replies, se.replies, cl.replies, 0)
  end as reply_count,
  nr.name as next_route_name
from public.sales_routes r
left join public.campaigns ca on ca.id = r.campaign_id
left join public.sequences sq on sq.id = r.sequence_id
left join public.sales_views v on v.id = r.view_id
left join public.sales_routes nr on nr.id = r.next_route_id
left join lateral (
  select
    count(distinct m.company_id)::integer as leads,
    (count(distinct m.company_id) filter (where m.status in ('queued', 'active')))::integer as running,
    (count(distinct m.company_id) filter (where m.replied_at is not null or m.status = 'replied'))::integer as replies
  from public.campaign_members m
  where r.campaign_id is not null and m.campaign_id = r.campaign_id
) cm on r.campaign_id is not null
left join lateral (
  select
    count(distinct x.company_id)::integer as leads,
    (count(distinct x.company_id) filter (where x.status in ('active', 'paused') and not x.replied))::integer as running,
    (count(distinct x.company_id) filter (where x.replied))::integer as replies
  from (
    select e.company_id, e.status,
      exists (
        select 1 from public.activities a
        where a.company_id = e.company_id and a.date >= e.started_at
          and (a.type = 'reply' or a.outcome in ('reply_positief', 'reply_neutraal', 'reply_negatief'))
      ) as replied
    from public.sequence_enrollments e
    where r.sequence_id is not null and e.sequence_id = r.sequence_id
  ) x
) se on r.sequence_id is not null
left join lateral (
  select
    count(*)::integer as leads,
    count(*)::integer as running,
    (count(*) filter (where exists (
      select 1 from public.activities a
      where a.company_id = co.id and a.date >= co.bucket_changed_at
        and (a.type = 'reply' or a.outcome in ('reply_positief', 'reply_neutraal', 'reply_negatief'))
    )))::integer as replies
  from public.companies co
  where r.view_id is not null and co.bucket = 'call' and co.bucket_view_id = r.view_id
) cl on r.view_id is not null;

comment on view public.sales_routes_overview is
  'Running routes with the link (link_kind campaign, sequence or call_list; link_name, link_status), effective_status (a campaign route follows the campaign; done once finished) and lead_count, running_count, reply_count from the link (company_count by hand without a link).';

revoke all on public.sales_routes_overview from anon;
grant select on public.sales_routes_overview to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. After the end: sales_finish_routes(), once a day
-- ---------------------------------------------------------------------------

-- Whether a company had a reply since a moment (the definition of everywhere).
create or replace function public.sales_replied_since(p_company uuid, p_since timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.activities a
    where a.company_id = p_company and a.date >= coalesce(p_since, '-infinity'::timestamptz)
      and (a.type = 'reply' or a.outcome in ('reply_positief', 'reply_neutraal', 'reply_negatief'))
  );
$$;

revoke execute on function public.sales_replied_since(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.sales_replied_since(uuid, timestamptz) to service_role;

/**
 * Ends every linked route whose ends_on passed (before today in Amsterdam) or
 * whose campaign finished, once (finished_at). Its leads without a reply:
 *
 *   cooled_down  bucket free and lead status cooled_down (recontact_from is
 *                today + 7 through companies_lead_rules), as a campaign that
 *                ends without a reply already does;
 *   free         bucket free and lead status ready;
 *   next_route   into the link of next_route_id: a campaign as a queued
 *                member (sales_triage, like Send to), a sequence through
 *                sales_start_sequence, a call list through sales_triage. When
 *                that cannot (no next route, no link, done, a finished or
 *                call campaign, a sequence that cannot start, the lead is
 *                refused), cooled_down with the reason in Activities.
 *
 * First the route stops running for its leads without a reply: queued and
 * active campaign members finish, active and paused enrollments finish with
 * their open tasks cancelled, a caller gives the contacts back. Leads with a
 * reply, in the pipeline, parked, no go, do not contact, nee of geen
 * interesse, nu niet, or occupied by another campaign, sequence or call list
 * are left as they are (counted in skipped). One route that fails rolls back
 * on its own and is tried again the next day.
 */
create or replace function public.sales_finish_routes(p_today date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, (now() at time zone 'Europe/Amsterdam')::date);
  v_route public.sales_routes;
  v_next public.sales_routes;
  v_next_campaign public.campaigns;
  v_campaign_status text;
  v_company public.companies;
  v_ids uuid[];
  v_route_reason text;
  v_reason text;
  v_why text;
  v_triage jsonb;
  v_note text;
  v_cooled integer;
  v_freed integer;
  v_moved integer;
  v_skipped jsonb;
  v_fallbacks jsonb;
  v_summary jsonb;
  v_routes jsonb := '[]';
  v_errors jsonb := '[]';
begin
  for v_route in
    select r.* from public.sales_routes r
    left join public.campaigns c on c.id = r.campaign_id
    where r.finished_at is null
      and num_nonnulls(r.campaign_id, r.sequence_id, r.view_id) = 1
      and ((r.ends_on is not null and r.ends_on < v_today) or c.status = 'finished')
    order by r.ends_on nulls last, r.created_at
  loop
    begin
      perform set_config('sales.source', 'system', true);
      perform set_config('sales.actor', '', true);
      v_cooled := 0;
      v_freed := 0;
      v_moved := 0;
      v_skipped := '[]';
      v_fallbacks := '[]';
      v_route_reason := null;
      v_next := null;
      v_next_campaign := null;

      -- The leads of the route without a reply, and the route stops for them.
      if v_route.campaign_id is not null then
        select array_agg(distinct m.company_id) into v_ids
        from public.campaign_members m
        where m.campaign_id = v_route.campaign_id
          and m.status in ('queued', 'active', 'finished', 'bounced')
          and not exists (
            select 1 from public.campaign_members x
            where x.campaign_id = m.campaign_id and x.company_id = m.company_id
              and (x.replied_at is not null or x.status in ('replied', 'unsubscribed'))
          )
          and not public.sales_replied_since(m.company_id, m.added_at);
        update public.campaign_members set status = 'finished'
        where campaign_id = v_route.campaign_id and status in ('queued', 'active')
          and company_id = any (coalesce(v_ids, '{}'));
      elsif v_route.sequence_id is not null then
        select array_agg(distinct e.company_id) into v_ids
        from public.sequence_enrollments e
        where e.sequence_id = v_route.sequence_id
          and e.status in ('active', 'paused', 'finished')
          and not public.sales_replied_since(e.company_id, e.started_at);
        update public.sequence_tasks t set status = 'cancelled'
        from public.sequence_enrollments e
        where t.enrollment_id = e.id and t.status = 'open'
          and e.sequence_id = v_route.sequence_id and e.status in ('active', 'paused')
          and e.company_id = any (coalesce(v_ids, '{}'));
        update public.sequence_enrollments set status = 'finished'
        where sequence_id = v_route.sequence_id and status in ('active', 'paused')
          and company_id = any (coalesce(v_ids, '{}'));
      else
        select array_agg(co.id) into v_ids
        from public.companies co
        where co.bucket = 'call' and co.bucket_view_id = v_route.view_id
          and not public.sales_replied_since(co.id, co.bucket_changed_at);
      end if;

      -- The next route: can it take leads at all?
      if v_route.after_end = 'next_route' then
        select * into v_next from public.sales_routes where id = v_route.next_route_id;
        if v_next.id is null then
          v_route_reason := 'the next route is gone';
        elsif v_next.finished_at is not null then
          v_route_reason := 'the next route ' || v_next.name || ' is done';
        elsif num_nonnulls(v_next.campaign_id, v_next.sequence_id, v_next.view_id) = 0 then
          v_route_reason := 'the next route ' || v_next.name || ' has no campaign, sequence or call list';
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
        select * from public.companies where id = any (coalesce(v_ids, '{}')) order by name
      loop
        -- Warm, out or somewhere else: left as it is.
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
        end;
        if v_why is not null then
          v_skipped := v_skipped || jsonb_build_object('company_id', v_company.id, 'name', v_company.name, 'reason', v_why);
          continue;
        end if;

        -- A caller gives the contacts back.
        if v_company.bucket = 'call' and v_company.bucket_caller_id is not null then
          update public.contacts set assigned_caller_id = null, assigned_until = null
          where company_id = v_company.id and assigned_caller_id = v_company.bucket_caller_id;
        end if;

        v_note := 'Route ' || v_route.name || ' ended without a reply';
        v_reason := null;

        if v_route.after_end = 'next_route' then
          v_reason := v_route_reason;
          if v_reason is null then
            begin
              -- Out of this route first (a call list lead is still in bucket
              -- call; a campaign or sequence lead is mostly free already).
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
              else
                perform public.sales_set_bucket(v_company.id, 'sequence', p_note => v_note || ': on to route ' || v_next.name);
                perform public.sales_start_sequence(v_next.sequence_id, v_company.id, null, v_today, 'system', null);
                v_triage := jsonb_build_object('moved', 1);
              end if;
              if coalesce((v_triage ->> 'moved')::integer, 0) <> 1 then
                -- Undo the step out of this route as well.
                raise exception '%', coalesce(v_triage -> 'skipped' -> 0 ->> 'reason', 'the next route did not take it');
              end if;
            exception when others then
              v_reason := sqlerrm;
            end;
            -- sales_triage and sales_start_sequence set their own source.
            perform set_config('sales.source', 'system', true);
            perform set_config('sales.actor', '', true);
          end if;
          if v_reason is null then
            v_moved := v_moved + 1;
            continue;
          end if;
          v_fallbacks := v_fallbacks || jsonb_build_object('company_id', v_company.id, 'name', v_company.name, 'reason', v_reason);
          insert into public.activities (company_id, channel, type, notes, source, external_id)
          values (v_company.id, 'system', 'note',
            left('Route ' || v_route.name || ' ended without a reply. Could not go on to the next route ('
              || v_reason || '), so cooled down instead.', 2000),
            'system', 'route:fallback:' || v_route.id || ':' || v_company.id)
          on conflict (external_id) do nothing;
          v_note := v_note || ': cooled down (next route not possible)';
        end if;

        if v_route.after_end = 'free' then
          perform public.sales_set_bucket(v_company.id, 'free', p_note => v_note || ': free');
          update public.companies set lead_status = 'ready'
          where id = v_company.id and lead_status in ('in_sequence', 'cooled_down');
          v_freed := v_freed + 1;
        else
          perform public.sales_set_bucket(v_company.id, 'free', p_note => v_note);
          update public.companies set lead_status = 'cooled_down'
          where id = v_company.id and lead_status in ('in_sequence', 'ready');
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
        'skipped', v_skipped,
        'fallbacks', v_fallbacks
      );
      update public.sales_routes
      set status = 'done', finished_at = now(), finish_result = v_summary,
          updated_by = null, updated_source = 'system'
      where id = v_route.id;
      v_routes := v_routes || (jsonb_build_object('id', v_route.id, 'name', v_route.name) || v_summary);
    exception when others then
      v_errors := v_errors || jsonb_build_object('id', v_route.id, 'name', v_route.name, 'error', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('finished', jsonb_array_length(v_routes), 'routes', v_routes, 'errors', v_errors);
end;
$$;

revoke execute on function public.sales_finish_routes(date) from public, anon, authenticated;
grant execute on function public.sales_finish_routes(date) to service_role;

-- ---------------------------------------------------------------------------
-- 5. The job sales-routes-finish belongs to sales (Jobs page, log_job_run)
-- ---------------------------------------------------------------------------

create or replace function public.job_module(p_job_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_job_name = 'claude-requests' then null
    when p_job_name in ('claude-match', 'claude-screening') then 'recruitment'
    when p_job_name ~ '^s[0-9]+-' or p_job_name like 'max-%' or p_job_name like 'claude-%' or p_job_name like 'sales-%' then 'sales'
    when p_job_name like 'work-%' or p_job_name like 'clickup-%' then null
    when p_job_name like 'content-%' then null
    when p_job_name like 'academy-%' then 'academy'
    else 'recruitment'
  end;
$$;
