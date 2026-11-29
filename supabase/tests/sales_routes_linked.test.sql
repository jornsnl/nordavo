-- Running routes linked to a campaign, sequence or call list, with the
-- choice after the end (supabase/migrations/20261129020000_sales_routes_linked.sql).
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/sales_routes_linked.test.sql
--
-- Everything happens in one transaction that is rolled back at the end.

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000082a1', 'admin82@nordavo.nl', '{"full_name": "Admin"}'),
  ('00000000-0000-0000-0000-0000000082a2', 'member82@nordavo.nl', '{"full_name": "Member"}');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000082a1';
update public.profiles set role = 'member', modules = array['sales'] where id = '00000000-0000-0000-0000-0000000082a2';

create function pg_temp.check(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'FAIL: %', p_what;
  end if;
end;
$$;
grant execute on function pg_temp.check(boolean, text) to authenticated;

create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'Europe/Amsterdam')::date $$;
grant execute on function pg_temp.today() to authenticated;

-- ---------------------------------------------------------------------------
-- Data, with the secret key
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;

insert into public.campaigns (id, name, provider, channel, status) values
  ('00000000-0000-0000-0000-0000000082d1', 'Route mail A', 'instantly', 'mail', 'active'),
  ('00000000-0000-0000-0000-0000000082d2', 'Route mail B', 'instantly', 'mail', 'active'),
  ('00000000-0000-0000-0000-0000000082d3', 'Route LinkedIn C', 'seleqt', 'linkedin', 'active');
insert into public.sequences (id, name, status) values ('00000000-0000-0000-0000-0000000082e1', 'Route sequence', 'active');
insert into public.sequence_steps (sequence_id, channel, day_offset) values ('00000000-0000-0000-0000-0000000082e1', 'call', 0);
insert into public.sales_views (id, entity, name, is_call_list) values
  ('00000000-0000-0000-0000-0000000082f1', 'contacts', 'Route bellijst', true),
  ('00000000-0000-0000-0000-0000000082f2', 'contacts', 'Gewone weergave', false);
insert into public.companies (id, name, domain, lead_status) values
  ('00000000-0000-0000-0000-0000000082c1', 'Route Een', 'route-een-82.nl', 'ready'),
  ('00000000-0000-0000-0000-0000000082c2', 'Route Twee', 'route-twee-82.nl', 'ready'),
  ('00000000-0000-0000-0000-0000000082c3', 'Route Drie', 'route-drie-82.nl', 'ready'),
  ('00000000-0000-0000-0000-0000000082c4', 'Route Vier', 'route-vier-82.nl', 'ready'),
  ('00000000-0000-0000-0000-0000000082c5', 'Route Vijf', 'route-vijf-82.nl', 'ready'),
  ('00000000-0000-0000-0000-0000000082c6', 'Route Zes', 'route-zes-82.nl', 'ready');

-- Campaign A: Een active, Twee replies, Drie queued.
select public.sales_triage(array['00000000-0000-0000-0000-0000000082c1', '00000000-0000-0000-0000-0000000082c2', '00000000-0000-0000-0000-0000000082c3']::uuid[],
  'mail_campaign', '{"campaign_id": "00000000-0000-0000-0000-0000000082d1"}', 'claude', '00000000-0000-0000-0000-0000000082a1');
update public.campaign_members set status = 'active'
where campaign_id = '00000000-0000-0000-0000-0000000082d1' and company_id in ('00000000-0000-0000-0000-0000000082c1', '00000000-0000-0000-0000-0000000082c2');
insert into public.activities (company_id, channel, type, campaign_id, source)
values ('00000000-0000-0000-0000-0000000082c2', 'mail', 'reply', '00000000-0000-0000-0000-0000000082d1', 'instantly');
select pg_temp.check(status = 'replied', 'the reply marks the member replied')
from public.campaign_members where company_id = '00000000-0000-0000-0000-0000000082c2';

-- ---------------------------------------------------------------------------
-- Only an admin or Claude links
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-0000000082a2", "role": "authenticated"}', true);
set local role authenticated;

insert into public.sales_routes (id, name, status_note, next_action, next_action_on, after_end)
values ('00000000-0000-0000-0000-0000000082b1', 'Mail A', 'Loopt goed', 'Bellen met Floris', pg_temp.today() - 1, 'cooled_down');
select pg_temp.check(campaign_id is null and after_end = 'cooled_down' and next_action = 'Bellen met Floris', 'a member adds a route with notes')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b1';

do $$
begin
  begin
    update public.sales_routes set campaign_id = '00000000-0000-0000-0000-0000000082d1' where id = '00000000-0000-0000-0000-0000000082b1';
    raise exception 'FAIL: a member links a route';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.sales_routes (name, view_id) values ('Bellijst', '00000000-0000-0000-0000-0000000082f1');
    raise exception 'FAIL: a member adds a linked route';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.sales_routes set finished_at = now() where id = '00000000-0000-0000-0000-0000000082b1';
    raise exception 'FAIL: a member finishes a route';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.sales_routes set after_end = 'later' where id = '00000000-0000-0000-0000-0000000082b1';
    raise exception 'FAIL: unknown after_end allowed';
  exception when check_violation then null;
  end;
  begin
    update public.sales_routes set next_route_id = id where id = '00000000-0000-0000-0000-0000000082b1';
    raise exception 'FAIL: a route follows itself';
  exception when check_violation then null;
  end;
end $$;

-- The admin links: channel follows, at most one link, a call list must be a call list.
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-0000000082a1", "role": "authenticated"}', true);
update public.sales_routes set campaign_id = '00000000-0000-0000-0000-0000000082d1', ends_on = pg_temp.today() - 1
where id = '00000000-0000-0000-0000-0000000082b1';
select pg_temp.check(channel = 'mail', 'the channel follows the campaign')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b1';
do $$
begin
  begin
    update public.sales_routes set view_id = '00000000-0000-0000-0000-0000000082f1' where id = '00000000-0000-0000-0000-0000000082b1';
    raise exception 'FAIL: two links';
  exception when check_violation then null;
  end;
  begin
    insert into public.sales_routes (name, view_id) values ('Geen bellijst', '00000000-0000-0000-0000-0000000082f2');
    raise exception 'FAIL: a view that is no call list';
  exception when raise_exception then
    if sqlerrm not like '%not a call list%' then raise; end if;
  end;
end $$;

-- The member still changes the rest of a linked route.
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-0000000082a2", "role": "authenticated"}', true);
update public.sales_routes set status_note = 'Halverwege', owner_text = 'Julius' where id = '00000000-0000-0000-0000-0000000082b1';
select pg_temp.check(status_note = 'Halverwege' and campaign_id is not null, 'a member edits the notes of a linked route')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b1';

-- The counts come from the campaign; the status follows it.
select pg_temp.check(o.link_kind = 'campaign' and o.link_name = 'Route mail A' and o.lead_count = 3 and o.running_count = 2
  and o.reply_count = 1 and o.effective_status = 'running', 'overview: counts and status from the campaign')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-0000000082b1';

-- An unlinked route keeps its own number.
insert into public.sales_routes (id, name, company_count, ends_on) values
  ('00000000-0000-0000-0000-0000000082b9', 'Excel bellen', 40, pg_temp.today() - 10);
select pg_temp.check(o.link_kind is null and o.lead_count = 40 and o.running_count is null and o.reply_count is null, 'unlinked: company_count by hand')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-0000000082b9';

-- ---------------------------------------------------------------------------
-- More routes, by Claude (secret key)
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;

-- A sequence route that goes on to the route of campaign B.
insert into public.sales_routes (id, name, campaign_id, created_source, updated_source) values
  ('00000000-0000-0000-0000-0000000082b3', 'Mail B', '00000000-0000-0000-0000-0000000082d2', 'claude', 'claude');
insert into public.sales_routes (id, name, sequence_id, ends_on, after_end, next_route_id) values
  ('00000000-0000-0000-0000-0000000082b2', 'Sequence', '00000000-0000-0000-0000-0000000082e1', pg_temp.today() - 1,
   'next_route', '00000000-0000-0000-0000-0000000082b3');
select public.sales_start_sequence('00000000-0000-0000-0000-0000000082e1', '00000000-0000-0000-0000-0000000082c4', null, null, 'claude', '00000000-0000-0000-0000-0000000082a1');

-- A call list route that goes on to an unlinked route: not possible, cooled down.
insert into public.sales_routes (id, name, view_id, ends_on, after_end, next_route_id) values
  ('00000000-0000-0000-0000-0000000082b4', 'Bellijst', '00000000-0000-0000-0000-0000000082f1', pg_temp.today() - 1,
   'next_route', '00000000-0000-0000-0000-0000000082b9');
select public.sales_triage(array['00000000-0000-0000-0000-0000000082c5']::uuid[], 'call',
  '{"view_id": "00000000-0000-0000-0000-0000000082f1"}', 'claude', '00000000-0000-0000-0000-0000000082a1');
select pg_temp.check(o.link_kind = 'call_list' and o.lead_count = 1 and o.running_count = 1 and o.channel = 'call', 'overview: counts from the call list')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-0000000082b4';

-- A LinkedIn route without end date whose campaign finishes: free.
insert into public.sales_routes (id, name, campaign_id, after_end) values
  ('00000000-0000-0000-0000-0000000082b5', 'LinkedIn C', '00000000-0000-0000-0000-0000000082d3', 'free');
select public.sales_triage(array['00000000-0000-0000-0000-0000000082c6']::uuid[], 'linkedin_campaign',
  '{"campaign_id": "00000000-0000-0000-0000-0000000082d3"}', 'claude', '00000000-0000-0000-0000-0000000082a1');
update public.campaign_members set status = 'active' where company_id = '00000000-0000-0000-0000-0000000082c6';
update public.campaigns set status = 'finished' where id = '00000000-0000-0000-0000-0000000082d3';
select pg_temp.check(o.effective_status = 'done', 'a finished campaign: the route shows done')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-0000000082b5';

-- ---------------------------------------------------------------------------
-- The daily run
-- ---------------------------------------------------------------------------
select pg_temp.check((public.sales_finish_routes() ->> 'finished')::int = 4, 'four linked routes end');

-- Mail A, cooled down: Een and Drie free and cooled down, Twee (reply) untouched.
select pg_temp.check(bucket = 'free' and lead_status = 'cooled_down' and recontact_from = pg_temp.today() + 7, 'no reply: cooled down a week')
from public.companies where id = '00000000-0000-0000-0000-0000000082c1';
select pg_temp.check(bucket = 'free' and lead_status = 'cooled_down', 'queued without reply: cooled down')
from public.companies where id = '00000000-0000-0000-0000-0000000082c3';
select pg_temp.check(m.status = 'finished', 'the running member finished')
from public.campaign_members m where m.company_id = '00000000-0000-0000-0000-0000000082c1';
select pg_temp.check(bucket = 'mail_campaign' and lead_status = 'in_sequence', 'a lead with a reply is never moved')
from public.companies where id = '00000000-0000-0000-0000-0000000082c2';
select pg_temp.check(status = 'done' and finished_at is not null and updated_source = 'system'
  and (finish_result ->> 'cooled_down')::int = 2, 'the route is done with a summary')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b1';

-- Sequence on to Mail B: enrollment finished, a queued member, bucket mail campaign B.
select pg_temp.check(e.status = 'finished', 'the enrollment finished')
from public.sequence_enrollments e where e.company_id = '00000000-0000-0000-0000-0000000082c4';
select pg_temp.check(not exists (select 1 from public.sequence_tasks t where t.company_id = '00000000-0000-0000-0000-0000000082c4' and t.status = 'open'),
  'open steps cancelled');
select pg_temp.check(m.status = 'queued', 'queued in the campaign of the next route')
from public.campaign_members m where m.company_id = '00000000-0000-0000-0000-0000000082c4' and m.campaign_id = '00000000-0000-0000-0000-0000000082d2';
select pg_temp.check(bucket = 'mail_campaign' and bucket_campaign_id = '00000000-0000-0000-0000-0000000082d2', 'bucket of the next route')
from public.companies where id = '00000000-0000-0000-0000-0000000082c4';
select pg_temp.check(exists (
  select 1 from public.activities a
  where a.company_id = '00000000-0000-0000-0000-0000000082c4' and a.field = 'bucket'
    and a.new_value = '"mail_campaign"'::jsonb and a.notes like 'Route Sequence ended without a reply: on to route Mail B%'
), 'the move is in Activities');

-- Call list on to an unlinked route: cooled down, with the reason.
select pg_temp.check(bucket = 'free' and lead_status = 'cooled_down', 'next route not possible: cooled down')
from public.companies where id = '00000000-0000-0000-0000-0000000082c5';
select pg_temp.check(exists (
  select 1 from public.activities a
  where a.company_id = '00000000-0000-0000-0000-0000000082c5' and a.type = 'note'
    and a.notes like '%has no campaign, sequence or call list%'
), 'the fallback reason is in Activities');
select pg_temp.check(jsonb_array_length(finish_result -> 'fallbacks') = 1, 'the fallback is in the summary')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b4';

-- LinkedIn C, free: ready again.
select pg_temp.check(bucket = 'free' and lead_status = 'ready' and recontact_from is null, 'free: bucket free and ready')
from public.companies where id = '00000000-0000-0000-0000-0000000082c6';

-- The unlinked route with a past end date stays as it is; Mail B runs on.
select pg_temp.check(status is null and finished_at is null, 'an unlinked route is not touched')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b9';
select pg_temp.check(finished_at is null, 'a running route is not touched')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b3';

-- Idempotent: a second run ends nothing and moves nothing.
select pg_temp.check((public.sales_finish_routes() ->> 'finished')::int = 0, 'a second run ends nothing');
select pg_temp.check(m.status = 'queued', 'and leaves the next route as it is')
from public.campaign_members m where m.company_id = '00000000-0000-0000-0000-0000000082c4' and m.campaign_id = '00000000-0000-0000-0000-0000000082d2';

-- A new link starts the route again.
update public.sales_routes set campaign_id = '00000000-0000-0000-0000-0000000082d2' where id = '00000000-0000-0000-0000-0000000082b5';
select pg_temp.check(finished_at is null and finish_result is null, 'a new link starts again')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b5';

-- Members do not run the daily run.
reset role;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-0000000082a2", "role": "authenticated"}', true);
set local role authenticated;
do $$
begin
  perform public.sales_finish_routes();
  raise exception 'FAIL: a member runs sales_finish_routes';
exception when insufficient_privilege then null;
end $$;

rollback;
