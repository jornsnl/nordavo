-- Routes: Sequences and Running routes as one feature
-- (supabase/migrations/20261130000000_routes_merged.sql): the route type, the
-- companies of a route of its own, the overview counts, the daily stop, the
-- processing step and occupancy.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/routes_merged.test.sql
--
-- Everything happens in one transaction that is rolled back at the end. The
-- migration of the old channel into a type is not tested (no old data here).

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000083a001', 'admin83@nordavo.nl', '{"full_name": "Admin"}'),
  ('00000000-0000-0000-0000-00000083a002', 'member83@nordavo.nl', '{"full_name": "Member"}'),
  ('00000000-0000-0000-0000-00000083a003', 'nosales83@nordavo.nl', '{"full_name": "Zonder sales"}');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000083a001';
update public.profiles set role = 'member', modules = array['sales'] where id = '00000000-0000-0000-0000-00000083a002';
update public.profiles set role = 'member', modules = array['recruitment'] where id = '00000000-0000-0000-0000-00000083a003';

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

-- The reason a company was skipped in a result ({ skipped: [{ company_id, reason }] }).
create function pg_temp.reason(p_result jsonb, p_company uuid) returns text language sql as $$
  select x ->> 'reason' from jsonb_array_elements(coalesce(p_result -> 'skipped', '[]')) x
  where x ->> 'company_id' = p_company::text limit 1
$$;
grant execute on function pg_temp.reason(jsonb, uuid) to authenticated;

-- A company as bucket and lead status, to see it untouched.
create function pg_temp.state(p_company uuid) returns text language sql as $$
  select concat_ws('|', bucket, bucket_campaign_id, bucket_view_id, lead_status, recontact_from, pipeline_stage)
  from public.companies where id = p_company
$$;
grant execute on function pg_temp.state(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Data, with the secret key
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;

insert into public.campaigns (id, name, provider, channel, status) values
  ('00000000-0000-0000-0000-00000083d001', 'RM mail running', 'instantly', 'mail', 'active'),
  ('00000000-0000-0000-0000-00000083d002', 'RM LinkedIn next', 'seleqt', 'linkedin', 'active'),
  ('00000000-0000-0000-0000-00000083d003', 'RM mail finish', 'instantly', 'mail', 'active');
insert into public.sequences (id, name, status) values ('00000000-0000-0000-0000-00000083e001', 'RM sequence', 'active');
insert into public.sequence_steps (sequence_id, channel, day_offset) values ('00000000-0000-0000-0000-00000083e001', 'call', 0);
insert into public.sales_views (id, entity, name, is_call_list) values
  ('00000000-0000-0000-0000-00000083f001', 'contacts', 'RM bellijst', true);

insert into public.companies (id, name, domain, lead_status) values
  ('00000000-0000-0000-0000-00000083c001', 'RM Vrij', 'rm-vrij-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c002', 'RM Twee', 'rm-twee-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c003', 'RM DNC', 'rm-dnc-83.nl', 'do_not_contact'),
  ('00000000-0000-0000-0000-00000083c004', 'RM NoGo', 'rm-nogo-83.nl', 'no_go'),
  ('00000000-0000-0000-0000-00000083c006', 'RM Andere route', 'rm-andere-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c007', 'RM Campagne', 'rm-campagne-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c008', 'RM Reply', 'rm-reply-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c010', 'RM Q mail', 'rm-q1-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c011', 'RM Q sequence', 'rm-q2-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c012', 'RM Q bellen', 'rm-q3-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c020', 'RM Koel', 'rm-koel-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c021', 'RM Koel reply', 'rm-koel-reply-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c022', 'RM Koel pipeline', 'rm-koel-pipe-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c030', 'RM Free', 'rm-free-83.nl', 'new'),
  ('00000000-0000-0000-0000-00000083c040', 'RM Leave', 'rm-leave-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c050', 'RM Next route', 'rm-next-route-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c060', 'RM Next call', 'rm-next-call-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c070', 'RM Next campaign', 'rm-next-campaign-83.nl', 'ready'),
  ('00000000-0000-0000-0000-00000083c080', 'RM Fallback', 'rm-fallback-83.nl', 'ready');
insert into public.companies (id, name, domain, lead_status, own_contact, own_contact_reason) values
  ('00000000-0000-0000-0000-00000083c005', 'RM Eigen', 'rm-eigen-83.nl', 'ready', true, 'Netwerk');

-- Linked routes: every campaign and sequence got its own route
-- (20261130010000_routes_everything.sql). The test gives the routes of the
-- campaign, the sequence and the LinkedIn campaign that receives a known id
-- and a short name; the call list route is added by hand.
select pg_temp.check((select count(*) from public.sales_routes where campaign_id in ('00000000-0000-0000-0000-00000083d001',
  '00000000-0000-0000-0000-00000083d002', '00000000-0000-0000-0000-00000083d003')) = 3
  and (select count(*) from public.sales_routes where sequence_id = '00000000-0000-0000-0000-00000083e001') = 1, 'one route per campaign and sequence');
update public.sales_routes set id = '00000000-0000-0000-0000-00000083b003', name = 'RM Mail' where campaign_id = '00000000-0000-0000-0000-00000083d003';
update public.sales_routes set id = '00000000-0000-0000-0000-00000083b006', name = 'RM LinkedIn' where campaign_id = '00000000-0000-0000-0000-00000083d002';
update public.sales_routes set id = '00000000-0000-0000-0000-00000083b004', name = 'RM Sequence' where sequence_id = '00000000-0000-0000-0000-00000083e001';
insert into public.sales_routes (id, name, view_id) values
  ('00000000-0000-0000-0000-00000083b005', 'RM Bellen', '00000000-0000-0000-0000-00000083f001');

select public.sales_triage(array['00000000-0000-0000-0000-00000083c010']::uuid[], 'mail_campaign',
  '{"campaign_id": "00000000-0000-0000-0000-00000083d003"}', 'claude', '00000000-0000-0000-0000-00000083a001');
select public.sales_start_sequence('00000000-0000-0000-0000-00000083e001', '00000000-0000-0000-0000-00000083c011', null, null, 'claude', '00000000-0000-0000-0000-00000083a001');
select public.sales_triage(array['00000000-0000-0000-0000-00000083c012']::uuid[], 'call',
  '{"view_id": "00000000-0000-0000-0000-00000083f001"}', 'claude', '00000000-0000-0000-0000-00000083a001');
select public.sales_triage(array['00000000-0000-0000-0000-00000083c007']::uuid[], 'mail_campaign',
  '{"campaign_id": "00000000-0000-0000-0000-00000083d001"}', 'claude', '00000000-0000-0000-0000-00000083a001');

-- ---------------------------------------------------------------------------
-- Route type: built in, unknown, an extra type from the list
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000083a002", "role": "authenticated"}', true);
set local role authenticated;

select pg_temp.check(public.sales_choice_builtin('route_type', 'max_call') and not public.sales_choice_builtin('route_type', 'beurs'),
  'built in route types');

insert into public.sales_routes (id, name, route_type, ends_on) values
  ('00000000-0000-0000-0000-00000083b001', 'RM Max nummers', 'max_numbers', pg_temp.today() - 1),
  ('00000000-0000-0000-0000-00000083b002', 'RM Excel', 'excel', null),
  ('00000000-0000-0000-0000-00000083b007', 'RM Later', 'own_call', pg_temp.today());
insert into public.sales_routes (id, name, company_count) values
  ('00000000-0000-0000-0000-00000083b008', 'RM Hand', 25);
select pg_temp.check(route_type = 'max_numbers', 'a built in type is accepted')
from public.sales_routes where id = '00000000-0000-0000-0000-00000083b001';

do $$
begin
  begin
    insert into public.sales_routes (name, route_type) values ('RM Onbekend', 'beurs');
    raise exception 'FAIL: an unknown type allowed';
  exception when check_violation then
    if sqlerrm not like 'Unknown route type%' then raise; end if;
  end;
  begin
    update public.sales_routes set route_type = 'Geen Type!' where id = '00000000-0000-0000-0000-00000083b002';
    raise exception 'FAIL: a malformed type allowed';
  exception when check_violation then null;
  end;
  begin
    insert into public.sales_choice_options (list_key, value, label) values ('route_type', 'beurs', 'Beurs');
    raise exception 'FAIL: a member adds a route type';
  exception when insufficient_privilege then null;
  end;
end $$;

-- An admin adds an extra type in Settings; then it is accepted.
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000083a001", "role": "authenticated"}', true);
insert into public.sales_choice_options (list_key, value, label) values ('route_type', 'beurs', 'Beurs');
select pg_temp.check(not builtin, 'the extra type is not built in')
from public.sales_choice_options where list_key = 'route_type' and value = 'beurs';
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000083a002", "role": "authenticated"}', true);
insert into public.sales_routes (id, name, route_type) values ('00000000-0000-0000-0000-00000083b020', 'RM Beurs', 'beurs');
select pg_temp.check(route_type = 'beurs', 'an extra type from the list is accepted')
from public.sales_routes where id = '00000000-0000-0000-0000-00000083b020';

-- Done is never set by hand.
do $$
begin
  begin
    insert into public.sales_routes (name, status) values ('RM Klaar', 'done');
    raise exception 'FAIL: a route added as done';
  exception when invalid_parameter_value then null;
  end;
  begin
    update public.sales_routes set status = 'done' where id = '00000000-0000-0000-0000-00000083b002';
    raise exception 'FAIL: done set by hand';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Companies of a route of its own
-- ---------------------------------------------------------------------------

-- Claude puts one in RM Excel first.
reset role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
select pg_temp.check((r ->> 'added')::int = 1, 'Claude adds a company')
from public.sales_add_route_members('00000000-0000-0000-0000-00000083b002', array['00000000-0000-0000-0000-00000083c006']::uuid[],
  false, 'claude', '00000000-0000-0000-0000-00000083a001') r;
select pg_temp.check(added_source = 'claude' and added_by = '00000000-0000-0000-0000-00000083a001', 'added by Claude for the admin')
from public.sales_route_members where route_id = '00000000-0000-0000-0000-00000083b002' and company_id = '00000000-0000-0000-0000-00000083c006';

-- The member adds to RM Max nummers: two in, the rest skipped with a reason.
reset role;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000083a002", "role": "authenticated"}', true);
set local role authenticated;
select set_config('test.add', public.sales_add_route_members('00000000-0000-0000-0000-00000083b001', array[
  '00000000-0000-0000-0000-00000083c001', '00000000-0000-0000-0000-00000083c002', '00000000-0000-0000-0000-00000083c003',
  '00000000-0000-0000-0000-00000083c004', '00000000-0000-0000-0000-00000083c005', '00000000-0000-0000-0000-00000083c006',
  '00000000-0000-0000-0000-00000083c007', '00000000-0000-0000-0000-00000083c008', '00000000-0000-0000-0000-00000083cfff']::uuid[])::text, true);
select pg_temp.check((current_setting('test.add')::jsonb ->> 'added')::int = 3
  and jsonb_array_length(current_setting('test.add')::jsonb -> 'skipped') = 6, 'three added, six skipped');
select pg_temp.check(pg_temp.reason(current_setting('test.add')::jsonb, '00000000-0000-0000-0000-00000083c003') = 'do not contact', 'skipped: do not contact');
select pg_temp.check(pg_temp.reason(current_setting('test.add')::jsonb, '00000000-0000-0000-0000-00000083c004') = 'no go', 'skipped: no go');
select pg_temp.check(pg_temp.reason(current_setting('test.add')::jsonb, '00000000-0000-0000-0000-00000083c005') = 'own contact', 'skipped: own contact');
select pg_temp.check(pg_temp.reason(current_setting('test.add')::jsonb, '00000000-0000-0000-0000-00000083c006') = 'in the route RM Excel', 'skipped: in another open route');
select pg_temp.check(pg_temp.reason(current_setting('test.add')::jsonb, '00000000-0000-0000-0000-00000083c007') = 'in the campaign RM mail running', 'skipped: in a running campaign');
select pg_temp.check(pg_temp.reason(current_setting('test.add')::jsonb, '00000000-0000-0000-0000-00000083cfff') = 'unknown company', 'skipped: unknown');

-- Again: already in the route; forced the other route and the campaign go in, the hard reasons stay.
select set_config('test.add', public.sales_add_route_members('00000000-0000-0000-0000-00000083b001', array[
  '00000000-0000-0000-0000-00000083c001', '00000000-0000-0000-0000-00000083c003', '00000000-0000-0000-0000-00000083c005',
  '00000000-0000-0000-0000-00000083c006', '00000000-0000-0000-0000-00000083c007']::uuid[], true,
  'handmatig', '00000000-0000-0000-0000-00000083a001')::text, true);
select pg_temp.check((current_setting('test.add')::jsonb ->> 'added')::int = 2, 'forced: two more added');
select pg_temp.check(pg_temp.reason(current_setting('test.add')::jsonb, '00000000-0000-0000-0000-00000083c001') = 'already in the route', 'skipped: already in the route');
select pg_temp.check(pg_temp.reason(current_setting('test.add')::jsonb, '00000000-0000-0000-0000-00000083c003') = 'do not contact', 'forced: do not contact stays');
select pg_temp.check(pg_temp.reason(current_setting('test.add')::jsonb, '00000000-0000-0000-0000-00000083c005') = 'own contact', 'forced: own contact stays');

select pg_temp.check(added_source = 'handmatig' and added_by = '00000000-0000-0000-0000-00000083a002', 'added by the member')
from public.sales_route_members where route_id = '00000000-0000-0000-0000-00000083b001' and company_id = '00000000-0000-0000-0000-00000083c001';
select pg_temp.check(exists (select 1 from public.activities a
  where a.company_id = '00000000-0000-0000-0000-00000083c001' and a.type = 'note' and a.notes = 'Added to route RM Max nummers'
    and a.source = 'handmatig' and a.created_by = '00000000-0000-0000-0000-00000083a002'), 'the add is in Activities');
select pg_temp.check(bucket = 'incoming' and lead_status = 'ready', 'the bucket does not change')
from public.companies where id = '00000000-0000-0000-0000-00000083c001';
-- A member cannot act for someone else: p_actor counts only for the secret key.
select pg_temp.check(added_by = '00000000-0000-0000-0000-00000083a002', 'a member passing p_actor still adds as itself')
from public.sales_route_members where route_id = '00000000-0000-0000-0000-00000083b001' and company_id = '00000000-0000-0000-0000-00000083c006';

-- A linked route takes no companies of its own; an unknown route neither.
do $$
begin
  begin
    perform public.sales_add_route_members('00000000-0000-0000-0000-00000083b003', array['00000000-0000-0000-0000-00000083c002']::uuid[]);
    raise exception 'FAIL: companies added to a linked route';
  exception when raise_exception then
    if sqlerrm not like '%takes its companies from its campaign%' then raise; end if;
  end;
  begin
    perform public.sales_add_route_members('00000000-0000-0000-0000-00000083bfff', array['00000000-0000-0000-0000-00000083c002']::uuid[]);
    raise exception 'FAIL: companies added to an unknown route';
  exception when raise_exception then
    if sqlerrm <> 'Route not found' then raise; end if;
  end;
end $$;

-- Taking out.
select pg_temp.check((r ->> 'removed')::int = 1, 'one taken out')
from public.sales_remove_route_members('00000000-0000-0000-0000-00000083b001', array['00000000-0000-0000-0000-00000083c002']::uuid[]) r;
select pg_temp.check((r ->> 'removed')::int = 0, 'not in it: nothing taken out')
from public.sales_remove_route_members('00000000-0000-0000-0000-00000083b001', array['00000000-0000-0000-0000-00000083c002']::uuid[]) r;
select pg_temp.check(not exists (select 1 from public.sales_route_members
  where route_id = '00000000-0000-0000-0000-00000083b001' and company_id = '00000000-0000-0000-0000-00000083c002'), 'the company is out');
select pg_temp.check((select count(*) from public.activities a
  where a.company_id = '00000000-0000-0000-0000-00000083c002' and a.notes = 'Taken out of route RM Max nummers') = 1, 'taking out is in Activities');

-- Members cannot write the table directly.
do $$
begin
  insert into public.sales_route_members (route_id, company_id) values
    ('00000000-0000-0000-0000-00000083b001', '00000000-0000-0000-0000-00000083c002');
  raise exception 'FAIL: a direct insert into sales_route_members';
exception when insufficient_privilege then null;
end $$;

-- A reply from one of the companies.
reset role;
insert into public.activities (company_id, channel, type, source)
values ('00000000-0000-0000-0000-00000083c008', 'mail', 'reply', 'instantly');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- The companies of every route, and the overview
-- ---------------------------------------------------------------------------
select pg_temp.check((select count(*) from public.sales_route_companies x
  where x.route_id = '00000000-0000-0000-0000-00000083b003' and x.company_id = '00000000-0000-0000-0000-00000083c010' and x.via = 'campaign') = 1,
  'route companies: from the campaign');
select pg_temp.check((select count(*) from public.sales_route_companies x
  where x.route_id = '00000000-0000-0000-0000-00000083b004' and x.company_id = '00000000-0000-0000-0000-00000083c011' and x.via = 'sequence') = 1,
  'route companies: from the sequence');
select pg_temp.check((select count(*) from public.sales_route_companies x
  where x.route_id = '00000000-0000-0000-0000-00000083b005' and x.company_id = '00000000-0000-0000-0000-00000083c012' and x.via = 'call_list') = 1,
  'route companies: from the call list');
select pg_temp.check((select array_agg(x.company_id order by x.company_id) from public.sales_route_companies x
  where x.route_id = '00000000-0000-0000-0000-00000083b001' and x.via = 'route' and x.since is not null)
  = array['00000000-0000-0000-0000-00000083c001', '00000000-0000-0000-0000-00000083c006',
          '00000000-0000-0000-0000-00000083c007', '00000000-0000-0000-0000-00000083c008']::uuid[],
  'route companies: its own');
select pg_temp.check((select count(*) from public.sales_route_companies x where x.route_id = '00000000-0000-0000-0000-00000083b008') = 0,
  'route companies: none for a route counted by hand');

select pg_temp.check(o.link_kind is null and o.route_type = 'max_numbers' and o.lead_count = 4 and o.company_total = 4
  and not o.counted_by_hand and o.running_count = 3 and o.reply_count = 1 and o.open_reply_count = 1,
  'overview: counts from its own companies')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-00000083b001';
select pg_temp.check(o.lead_count = 25 and o.company_total = 0 and o.counted_by_hand
  and o.running_count is null and o.reply_count is null and o.open_reply_count is null, 'overview: counted by hand')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-00000083b008';
select pg_temp.check(o.link_kind = 'campaign' and o.route_type = 'instantly' and o.lead_count = 1 and o.running_count = 1
  and o.reply_count = 0 and o.open_reply_count = 0 and not o.counted_by_hand, 'overview: counts from the campaign')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-00000083b003';
select pg_temp.check(o.link_kind = 'sequence' and o.lead_count = 1 and o.running_count = 1, 'overview: counts from the sequence')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-00000083b004';
select pg_temp.check(o.link_kind = 'call_list' and o.lead_count = 1 and o.running_count = 1, 'overview: counts from the call list')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-00000083b005';

-- ---------------------------------------------------------------------------
-- Occupied while the route is open
-- ---------------------------------------------------------------------------
select pg_temp.check(o.kind = 'route' and o.channel = 'max_numbers' and o.label = 'RM Max nummers' and o.active
  and o.ref_id = '00000000-0000-0000-0000-00000083b001' and o.status = 'running', 'sales_occupancy: kind route')
from public.sales_occupancy o where o.company_id = '00000000-0000-0000-0000-00000083c001' and o.kind = 'route';
select pg_temp.check(o.occupied_by = 'route' and o.occupied_label = 'RM Max nummers' and not o.free, 'sales_company_occupation: route')
from public.sales_company_occupation o where o.company_id = '00000000-0000-0000-0000-00000083c001';
select pg_temp.check(not public.sales_is_free(c), 'sales_is_free: not free in an open route')
from public.companies c where c.id = '00000000-0000-0000-0000-00000083c001';
select pg_temp.check(not (x ->> 'allowed')::boolean and x -> 'reasons' ? 'route RM Max nummers', 'check_outreach: route RM Max nummers')
from jsonb_array_elements(public.sales_check_outreach(array['rm-vrij-83.nl'])) x;

-- ---------------------------------------------------------------------------
-- A route with companies of its own cannot be linked
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000083a001", "role": "authenticated"}', true);
do $$
begin
  -- A call list (which may have several routes), so only the own companies stand in the way.
  update public.sales_routes set view_id = '00000000-0000-0000-0000-00000083f001' where id = '00000000-0000-0000-0000-00000083b002';
  raise exception 'FAIL: a route with companies of its own linked';
exception when invalid_parameter_value then
  if sqlerrm not like '%companies of its own%' then raise; end if;
end $$;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000083a002", "role": "authenticated"}', true);

-- ---------------------------------------------------------------------------
-- The daily run: it only stops
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;

-- The campaign of RM Mail finishes; RM Max nummers passed its end date; RM Later ends today.
update public.campaigns set status = 'finished' where id = '00000000-0000-0000-0000-00000083d003';
select set_config('test.run', public.sales_finish_routes(pg_temp.today())::text, true);
select pg_temp.check(current_setting('test.run')::jsonb -> 'errors' = '[]'::jsonb, 'the run has no errors');
select pg_temp.check((select array_agg(x ->> 'name' order by x ->> 'name') from jsonb_array_elements(current_setting('test.run')::jsonb -> 'routes') x
  where x ->> 'name' like 'RM %' or x ->> 'name' like '%· RM %')
  = array['RM Mail', 'RM Max nummers'], 'of the routes here only the unlinked route and the finished campaign stop');
select pg_temp.check(exists (select 1 from jsonb_array_elements(current_setting('test.run')::jsonb -> 'routes') x
  where x ->> 'name' = 'RM Max nummers' and (x ->> 'companies')::int = 4 and (x ->> 'open_replies')::int = 1), 'the run reports counts');

select pg_temp.check(status = 'to_process' and stopped_at is not null and finished_at is null and finish_result is null
  and next_action = 'Process the route' and next_action_on = pg_temp.today() and updated_source = 'system',
  'stopped: to process with the next action')
from public.sales_routes where id = '00000000-0000-0000-0000-00000083b001';
select pg_temp.check(status = 'to_process' and stopped_at is not null and finished_at is null, 'a finished campaign: to process')
from public.sales_routes where id = '00000000-0000-0000-0000-00000083b003';
select pg_temp.check(stopped_at is null and status is null, 'an end date of today: not yet')
from public.sales_routes where id = '00000000-0000-0000-0000-00000083b007';
select pg_temp.check(o.effective_status = 'to_process' and o.running_count = 0, 'overview: to process, nothing running')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-00000083b001';

-- Nothing moved: its own companies stay where they are and stay in the route, still occupied.
select pg_temp.check(bucket = 'incoming' and lead_status = 'ready', 'the run moves no company')
from public.companies where id = '00000000-0000-0000-0000-00000083c001';
select pg_temp.check((select count(*) from public.sales_route_members where route_id = '00000000-0000-0000-0000-00000083b001') = 4,
  'the companies stay in the route');
select pg_temp.check(not public.sales_is_free(c), 'still occupied while it waits')
from public.companies c where c.id = '00000000-0000-0000-0000-00000083c001';
select pg_temp.check(o.status = 'to_process' and o.active, 'sales_occupancy: to process, still active')
from public.sales_occupancy o where o.company_id = '00000000-0000-0000-0000-00000083c001' and o.kind = 'route';

-- A second run does nothing.
select pg_temp.check((public.sales_finish_routes(pg_temp.today()) ->> 'stopped')::int = 0, 'a second run stops nothing');
select pg_temp.check(next_action_on = pg_temp.today(), 'and leaves the route as it is')
from public.sales_routes where id = '00000000-0000-0000-0000-00000083b001';

-- ---------------------------------------------------------------------------
-- Processing
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000083a002", "role": "authenticated"}', true);
set local role authenticated;

insert into public.sales_routes (id, name, route_type, after_end) values
  ('00000000-0000-0000-0000-00000083b010', 'RM Afkoelen', 'max_call', 'cooled_down'),
  ('00000000-0000-0000-0000-00000083b011', 'RM Vrijgeven', 'excel', 'free'),
  ('00000000-0000-0000-0000-00000083b012', 'RM Laten', 'other', 'leave'),
  ('00000000-0000-0000-0000-00000083b014', 'RM Volgende', 'max_call', 'cooled_down');
insert into public.sales_routes (id, name, route_type, after_end, next_route_id) values
  ('00000000-0000-0000-0000-00000083b013', 'RM Naar route', 'excel', 'next_route', '00000000-0000-0000-0000-00000083b014'),
  ('00000000-0000-0000-0000-00000083b015', 'RM Naar bellijst', 'excel', 'next_route', '00000000-0000-0000-0000-00000083b005'),
  ('00000000-0000-0000-0000-00000083b016', 'RM Naar campagne', 'excel', 'next_route', '00000000-0000-0000-0000-00000083b006'),
  ('00000000-0000-0000-0000-00000083b017', 'RM Naar klaar', 'excel', 'next_route', '00000000-0000-0000-0000-00000083b010');

select pg_temp.check((public.sales_add_route_members('00000000-0000-0000-0000-00000083b010', array['00000000-0000-0000-0000-00000083c020',
  '00000000-0000-0000-0000-00000083c021', '00000000-0000-0000-0000-00000083c022']::uuid[]) ->> 'added')::int = 3, 'three for cooling down');
select pg_temp.check((public.sales_add_route_members('00000000-0000-0000-0000-00000083b011', array['00000000-0000-0000-0000-00000083c030']::uuid[]) ->> 'added')::int = 1, 'one to free');
select pg_temp.check((public.sales_add_route_members('00000000-0000-0000-0000-00000083b012', array['00000000-0000-0000-0000-00000083c040']::uuid[]) ->> 'added')::int = 1, 'one to leave');
select pg_temp.check((public.sales_add_route_members('00000000-0000-0000-0000-00000083b013', array['00000000-0000-0000-0000-00000083c050']::uuid[]) ->> 'added')::int = 1, 'one to the next route');
select pg_temp.check((public.sales_add_route_members('00000000-0000-0000-0000-00000083b015', array['00000000-0000-0000-0000-00000083c060']::uuid[]) ->> 'added')::int = 1, 'one to the call list');
select pg_temp.check((public.sales_add_route_members('00000000-0000-0000-0000-00000083b016', array['00000000-0000-0000-0000-00000083c070']::uuid[]) ->> 'added')::int = 1, 'one to the campaign');
select pg_temp.check((public.sales_add_route_members('00000000-0000-0000-0000-00000083b017', array['00000000-0000-0000-0000-00000083c080']::uuid[]) ->> 'added')::int = 1, 'one to a done route');

-- In RM Afkoelen: one replies, one goes into the pipeline.
reset role;
insert into public.activities (company_id, channel, type, source)
values ('00000000-0000-0000-0000-00000083c021', 'mail', 'reply', 'instantly');
update public.companies set pipeline_stage = 'interested' where id = '00000000-0000-0000-0000-00000083c022';
select set_config('test.reply_state', pg_temp.state('00000000-0000-0000-0000-00000083c021'), true);
select set_config('test.pipe_state', pg_temp.state('00000000-0000-0000-0000-00000083c022'), true);
set local role authenticated;

-- The open reply blocks, unless forced.
do $$
declare
  v_hint text;
begin
  perform public.sales_process_route('00000000-0000-0000-0000-00000083b010');
  raise exception 'FAIL: processed with an open reply';
exception when raise_exception then
  get stacked diagnostics v_hint = pg_exception_hint;
  if sqlerrm <> '1 reply still wait for you in route RM Afkoelen' or v_hint <> 'open_replies' then raise; end if;
end $$;
select pg_temp.check(stopped_at is null and finished_at is null, 'a refused processing changes nothing')
from public.sales_routes where id = '00000000-0000-0000-0000-00000083b010';

select set_config('test.result', public.sales_process_route('00000000-0000-0000-0000-00000083b010', true)::text, true);
select pg_temp.check((current_setting('test.result')::jsonb ->> 'cooled_down')::int = 1
  and (current_setting('test.result')::jsonb ->> 'forced')::boolean
  and (current_setting('test.result')::jsonb ->> 'open_replies')::int = 1
  and pg_temp.reason(current_setting('test.result')::jsonb, '00000000-0000-0000-0000-00000083c022') = 'in the pipeline'
  and jsonb_array_length(current_setting('test.result')::jsonb -> 'skipped') = 1, 'forced: one cooled down, the pipeline skipped');
select pg_temp.check(bucket = 'free' and lead_status = 'cooled_down' and recontact_from = pg_temp.today() + 7, 'cooled_down: free and cooled down')
from public.companies where id = '00000000-0000-0000-0000-00000083c020';
select pg_temp.check(pg_temp.state('00000000-0000-0000-0000-00000083c021') = current_setting('test.reply_state'), 'a company with a reply is untouched');
select pg_temp.check(pg_temp.state('00000000-0000-0000-0000-00000083c022') = current_setting('test.pipe_state'), 'a company in the pipeline is untouched');
select pg_temp.check(status = 'done' and finished_at is not null and stopped_at is not null
  and (finish_result ->> 'cooled_down')::int = 1 and finish_result ->> 'after_end' = 'cooled_down'
  and finish_result ->> 'processed_by' = '00000000-0000-0000-0000-00000083a002' and finish_result ->> 'processed_source' = 'handmatig'
  and updated_source = 'handmatig' and next_action is null, 'the route is done with finish_result')
from public.sales_routes where id = '00000000-0000-0000-0000-00000083b010';

do $$
begin
  begin
    perform public.sales_process_route('00000000-0000-0000-0000-00000083b010', true);
    raise exception 'FAIL: processed twice';
  exception when raise_exception then
    if sqlerrm not like '%already processed%' then raise; end if;
  end;
  begin
    perform public.sales_add_route_members('00000000-0000-0000-0000-00000083b010', array['00000000-0000-0000-0000-00000083c002']::uuid[]);
    raise exception 'FAIL: companies added to a done route';
  exception when raise_exception then
    if sqlerrm not like '%is done%' then raise; end if;
  end;
  begin
    perform public.sales_remove_route_members('00000000-0000-0000-0000-00000083b010', array['00000000-0000-0000-0000-00000083c020']::uuid[]);
    raise exception 'FAIL: companies taken out of a done route';
  exception when raise_exception then
    if sqlerrm not like '%is done%' then raise; end if;
  end;
end $$;

-- Free, by the member (a route that still ran is stopped first).
select pg_temp.check((r ->> 'freed')::int = 1, 'free: one freed')
from public.sales_process_route('00000000-0000-0000-0000-00000083b011', false, 'handmatig', '00000000-0000-0000-0000-00000083a001') r;
select pg_temp.check(bucket = 'free' and lead_status = 'ready' and recontact_from is null, 'free: bucket free and ready')
from public.companies where id = '00000000-0000-0000-0000-00000083c030';
select pg_temp.check(status = 'done' and stopped_at is not null and updated_by = '00000000-0000-0000-0000-00000083a002'
  and finish_result ->> 'processed_by' = '00000000-0000-0000-0000-00000083a002', 'a running route is stopped and done, by the member itself')
from public.sales_routes where id = '00000000-0000-0000-0000-00000083b011';

-- Leave: nothing happens.
select set_config('test.leave_state', pg_temp.state('00000000-0000-0000-0000-00000083c040'), true);
select pg_temp.check((r ->> 'left')::int = 1 and (r ->> 'cooled_down')::int = 0 and (r ->> 'freed')::int = 0, 'leave: one left')
from public.sales_process_route('00000000-0000-0000-0000-00000083b012') r;
select pg_temp.check(pg_temp.state('00000000-0000-0000-0000-00000083c040') = current_setting('test.leave_state'), 'leave: the company is untouched');
select pg_temp.check(public.sales_is_free(c), 'leave: free once the route is done')
from public.companies c where c.id = '00000000-0000-0000-0000-00000083c040';

-- Next route without a link: one of its own companies.
select pg_temp.check((r ->> 'moved')::int = 1, 'next route: one moved')
from public.sales_process_route('00000000-0000-0000-0000-00000083b013') r;
select pg_temp.check(added_source = 'system', 'the company is in the next route')
from public.sales_route_members where route_id = '00000000-0000-0000-0000-00000083b014' and company_id = '00000000-0000-0000-0000-00000083c050';
select pg_temp.check(exists (select 1 from public.activities a
  where a.company_id = '00000000-0000-0000-0000-00000083c050' and a.notes = 'Added to route RM Volgende'), 'the move is in Activities');
select pg_temp.check(o.occupied_by = 'route' and o.occupied_label = 'RM Volgende', 'occupied by the next route')
from public.sales_company_occupation o where o.company_id = '00000000-0000-0000-0000-00000083c050';

-- Next route with a call list.
select pg_temp.check((r ->> 'moved')::int = 1, 'call list: one moved')
from public.sales_process_route('00000000-0000-0000-0000-00000083b015') r;
select pg_temp.check(bucket = 'call' and bucket_view_id = '00000000-0000-0000-0000-00000083f001' and lead_status = 'ready', 'on the call list of the next route')
from public.companies where id = '00000000-0000-0000-0000-00000083c060';

-- Next route with a campaign.
select pg_temp.check((r ->> 'moved')::int = 1, 'campaign: one moved')
from public.sales_process_route('00000000-0000-0000-0000-00000083b016') r;
select pg_temp.check(m.status = 'queued', 'queued in the campaign of the next route')
from public.campaign_members m where m.company_id = '00000000-0000-0000-0000-00000083c070' and m.campaign_id = '00000000-0000-0000-0000-00000083d002';
select pg_temp.check(bucket = 'linkedin_campaign' and bucket_campaign_id = '00000000-0000-0000-0000-00000083d002' and lead_status = 'in_sequence',
  'bucket of the next route')
from public.companies where id = '00000000-0000-0000-0000-00000083c070';

-- Next route that is done: cooled down, with the reason.
select set_config('test.result', public.sales_process_route('00000000-0000-0000-0000-00000083b017')::text, true);
select pg_temp.check((current_setting('test.result')::jsonb ->> 'moved')::int = 0 and (current_setting('test.result')::jsonb ->> 'cooled_down')::int = 1
  and jsonb_array_length(current_setting('test.result')::jsonb -> 'fallbacks') = 1
  and current_setting('test.result')::jsonb -> 'fallbacks' -> 0 ->> 'reason' = 'the next route RM Afkoelen is done', 'fallback in the summary');
select pg_temp.check(bucket = 'free' and lead_status = 'cooled_down', 'fallback: cooled down')
from public.companies where id = '00000000-0000-0000-0000-00000083c080';
select pg_temp.check(exists (select 1 from public.activities a
  where a.company_id = '00000000-0000-0000-0000-00000083c080' and a.type = 'note'
    and a.notes = 'Route RM Naar klaar processed without a reply. Could not go on to the next route (the next route RM Afkoelen is done), so cooled down instead.'),
  'the fallback reason is in Activities');

-- RM Max nummers, stopped by the run: the open reply blocks, forced the rest goes.
do $$
begin
  perform public.sales_process_route('00000000-0000-0000-0000-00000083b001');
  raise exception 'FAIL: processed with an open reply';
exception when raise_exception then
  if sqlerrm not like '1 reply still wait%' then raise; end if;
end $$;
select set_config('test.result', public.sales_process_route('00000000-0000-0000-0000-00000083b001', true)::text, true);
select pg_temp.check((current_setting('test.result')::jsonb ->> 'cooled_down')::int = 1
  and pg_temp.reason(current_setting('test.result')::jsonb, '00000000-0000-0000-0000-00000083c006') = 'in the route RM Excel'
  and pg_temp.reason(current_setting('test.result')::jsonb, '00000000-0000-0000-0000-00000083c007') = 'in another campaign',
  'occupied elsewhere: skipped');
select pg_temp.check(bucket = 'mail_campaign' and bucket_campaign_id = '00000000-0000-0000-0000-00000083d001', 'the company in another campaign stays there')
from public.companies where id = '00000000-0000-0000-0000-00000083c007';
select pg_temp.check(next_action is null and next_action_on is null, 'the next action Process the route goes')
from public.sales_routes where id = '00000000-0000-0000-0000-00000083b001';

-- ---------------------------------------------------------------------------
-- Free again once the route is done
-- ---------------------------------------------------------------------------
select pg_temp.check(public.sales_is_free(c), 'sales_is_free: free once the route is done')
from public.companies c where c.id = '00000000-0000-0000-0000-00000083c001';
select pg_temp.check(not o.active and o.status = 'done' and o.until is not null, 'sales_occupancy: done, not active')
from public.sales_occupancy o where o.company_id = '00000000-0000-0000-0000-00000083c001' and o.kind = 'route';
select pg_temp.check(o.occupied_by is null and o.free, 'sales_company_occupation: free')
from public.sales_company_occupation o where o.company_id = '00000000-0000-0000-0000-00000083c001';
select pg_temp.check(not (x -> 'reasons' ? 'route RM Max nummers'), 'check_outreach: no route any more')
from jsonb_array_elements(public.sales_check_outreach(array['rm-vrij-83.nl'])) x;

-- ---------------------------------------------------------------------------
-- Without the module sales: nothing
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000083a003", "role": "authenticated"}', true);
do $$
begin
  begin
    perform public.sales_add_route_members('00000000-0000-0000-0000-00000083b002', array['00000000-0000-0000-0000-00000083c002']::uuid[]);
    raise exception 'FAIL: added without sales';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.sales_remove_route_members('00000000-0000-0000-0000-00000083b002', array['00000000-0000-0000-0000-00000083c006']::uuid[]);
    raise exception 'FAIL: taken out without sales';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.sales_process_route('00000000-0000-0000-0000-00000083b002', true);
    raise exception 'FAIL: processed without sales';
  exception when insufficient_privilege then null;
  end;
end $$;
select pg_temp.check((select count(*) from public.sales_route_members) = 0, 'without sales no route members are visible');

rollback;
