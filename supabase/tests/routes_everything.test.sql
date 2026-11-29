-- Routes: everything in one place
-- (supabase/migrations/20261130010000_routes_everything.sql): a route for
-- every campaign and sequence (with adopting a hand route), occupied until
-- processed, and the number by hand for a linked route without members.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/routes_everything.test.sql
--
-- Everything happens in one transaction that is rolled back at the end.

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000084a001', 'admin84@nordavo.nl', '{"full_name": "Admin"}'),
  ('00000000-0000-0000-0000-00000084a002', 'member84@nordavo.nl', '{"full_name": "Member"}');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000084a001';
update public.profiles set role = 'member', modules = array['sales'] where id = '00000000-0000-0000-0000-00000084a002';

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

-- The route of a campaign or a sequence (there is exactly one).
create function pg_temp.route_of(p_link uuid) returns public.sales_routes language sql as $$
  select r from public.sales_routes r where r.campaign_id = p_link or r.sequence_id = p_link
$$;
grant execute on function pg_temp.route_of(uuid) to authenticated;
create function pg_temp.routes_of(p_link uuid) returns integer language sql as $$
  select count(*)::integer from public.sales_routes r where r.campaign_id = p_link or r.sequence_id = p_link
$$;
grant execute on function pg_temp.routes_of(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Hand routes, by the member, before their campaigns exist
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000084a002", "role": "authenticated"}', true);
set local role authenticated;

insert into public.sales_routes (id, name, route_type, status_note) values
  ('00000000-0000-0000-0000-00000084b001', 'RE Zelfde', null, null),
  ('00000000-0000-0000-0000-00000084b002', 'Seleqt · RE Prefix', 'max_call', null),
  ('00000000-0000-0000-0000-00000084b003', 'Max LinkedIn', null, 'Loopt via Seleqt campagne 7240, 300 leads'),
  ('00000000-0000-0000-0000-00000084b004', 'RE Leden', null, null),
  ('00000000-0000-0000-0000-00000084b005', 'RE Klaar', null, null),
  ('00000000-0000-0000-0000-00000084b006', 'Andere notitie', null, 'Seleqt campagne 72401');

reset role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
insert into public.companies (id, name, domain, lead_status) values
  ('00000000-0000-0000-0000-00000084c001', 'RE Lid', 're-lid-84.nl', 'ready'),
  ('00000000-0000-0000-0000-00000084c010', 'RE Stop Een', 're-stop-een-84.nl', 'ready'),
  ('00000000-0000-0000-0000-00000084c011', 'RE Stop Twee', 're-stop-twee-84.nl', 'ready'),
  ('00000000-0000-0000-0000-00000084c020', 'RE Hand lid', 're-hand-lid-84.nl', 'ready'),
  ('00000000-0000-0000-0000-00000084c030', 'RE Oud', 're-oud-84.nl', 'ready');
select public.sales_add_route_members('00000000-0000-0000-0000-00000084b004', array['00000000-0000-0000-0000-00000084c001']::uuid[], false, 'claude', null);
select public.sales_process_route('00000000-0000-0000-0000-00000084b005', false, 'claude', null);
select pg_temp.check(finished_at is not null, 'RE Klaar is done')
from public.sales_routes where id = '00000000-0000-0000-0000-00000084b005';

-- ---------------------------------------------------------------------------
-- 1. A route for every new campaign
-- ---------------------------------------------------------------------------
insert into public.campaigns (id, name, provider, channel, status, external_id, started_at, ended_at) values
  ('00000000-0000-0000-0000-00000084d001', 'RE Actief', 'instantly', 'mail', 'active', null, '2026-11-02 09:00+01', null),
  ('00000000-0000-0000-0000-00000084d002', 'RE Concept', 'seleqt', 'linkedin', 'draft', null, null, null),
  ('00000000-0000-0000-0000-00000084d003', 'RE Gepauzeerd', 'instantly', 'mail', 'paused', null, null, null),
  ('00000000-0000-0000-0000-00000084d004', 'RE Afgelopen', 'instantly', 'mail', 'finished', null, '2026-10-01 09:00+02', '2026-10-20 18:00+02'),
  ('00000000-0000-0000-0000-00000084d005', 'Instantly · RE Al', 'instantly', 'mail', 'active', null, null, null);

select pg_temp.check((r).name = 'Instantly · RE Actief' and (r).route_type = 'instantly' and (r).status = 'running'
  and (r).started_on = '2026-11-02' and (r).created_source = 'system' and (r).created_by is null and (r).updated_source = 'system'
  and (r).finished_at is null and pg_temp.routes_of('00000000-0000-0000-0000-00000084d001') = 1, 'active campaign: a running route')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084d001') r) x;
select pg_temp.check((r).name = 'Seleqt · RE Concept' and (r).route_type = 'seleqt' and (r).status = 'planned', 'draft campaign: a planned route')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084d002') r) x;
select pg_temp.check((r).name = 'Instantly · RE Gepauzeerd' and (r).status = 'paused', 'paused campaign: a paused route')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084d003') r) x;
select pg_temp.check((r).name = 'Instantly · RE Afgelopen' and (r).status = 'done' and (r).finished_at = '2026-10-20 18:00+02'
  and (r).stopped_at = '2026-10-20 18:00+02' and ((r).finish_result ->> 'imported')::boolean and (r).started_on = '2026-10-01',
  'finished campaign: a route done at once, imported')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084d004') r) x;
select pg_temp.check(o.effective_status = 'done' and o.link_kind = 'campaign' and o.link_name = 'RE Afgelopen', 'overview: the imported route is done and linked')
from public.sales_routes_overview o where o.campaign_id = '00000000-0000-0000-0000-00000084d004';
select pg_temp.check((r).name = 'Instantly · RE Al', 'a name that starts with the provider stays')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084d005') r) x;

-- A second call makes no second route.
select pg_temp.check(public.sales_route_for_campaign('00000000-0000-0000-0000-00000084d001') = (pg_temp.route_of('00000000-0000-0000-0000-00000084d001')).id
  and pg_temp.routes_of('00000000-0000-0000-0000-00000084d001') = 1, 'no duplicate on a second call');
select pg_temp.check(public.sales_route_for_campaign('00000000-0000-0000-0000-00000084dfff') is null, 'an unknown campaign: no route');

-- Adopting a hand route: same name, prefixed name, campaign number in the status note.
insert into public.campaigns (id, name, provider, channel, status, external_id) values
  ('00000000-0000-0000-0000-00000084d011', 'RE Zelfde', 'instantly', 'mail', 'active', null),
  ('00000000-0000-0000-0000-00000084d012', 'RE Prefix', 'seleqt', 'linkedin', 'active', null),
  ('00000000-0000-0000-0000-00000084d013', 'LinkedIn Noord', 'seleqt', 'linkedin', 'active', '7240'),
  ('00000000-0000-0000-0000-00000084d014', 'RE Leden', 'instantly', 'mail', 'active', null),
  ('00000000-0000-0000-0000-00000084d015', 'RE Klaar', 'instantly', 'mail', 'active', null);

select pg_temp.check((r).id = '00000000-0000-0000-0000-00000084b001' and (r).name = 'RE Zelfde' and (r).route_type = 'instantly'
  and (r).created_source = 'handmatig' and (r).updated_source = 'system' and pg_temp.routes_of('00000000-0000-0000-0000-00000084d011') = 1,
  'adopted by the same name')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084d011') r) x;
select pg_temp.check((r).id = '00000000-0000-0000-0000-00000084b002' and (r).route_type = 'max_call'
  and pg_temp.routes_of('00000000-0000-0000-0000-00000084d012') = 1, 'adopted by the prefixed name, its own type kept')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084d012') r) x;
select pg_temp.check((r).id = '00000000-0000-0000-0000-00000084b003' and (r).route_type = 'seleqt'
  and pg_temp.routes_of('00000000-0000-0000-0000-00000084d013') = 1, 'adopted by "campagne 7240" in the status note')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084d013') r) x;
select pg_temp.check(campaign_id is null, 'campagne 72401 is not campagne 7240')
from public.sales_routes where id = '00000000-0000-0000-0000-00000084b006';
select pg_temp.check((r).id <> '00000000-0000-0000-0000-00000084b004' and (r).name = 'Instantly · RE Leden' and (r).created_source = 'system',
  'a route with companies of its own is not adopted')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084d014') r) x;
select pg_temp.check(campaign_id is null and (select count(*) from public.sales_route_members m where m.route_id = '00000000-0000-0000-0000-00000084b004') = 1,
  'the route with companies of its own stays as it was')
from public.sales_routes where id = '00000000-0000-0000-0000-00000084b004';
select pg_temp.check((r).id <> '00000000-0000-0000-0000-00000084b005' and (r).name = 'Instantly · RE Klaar', 'a done route is not adopted')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084d015') r) x;
select pg_temp.check(campaign_id is null and status = 'done', 'the done route stays as it was')
from public.sales_routes where id = '00000000-0000-0000-0000-00000084b005';

-- A member with sales adds a campaign: its route is made too (the member cannot link by hand).
reset role;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000084a002", "role": "authenticated"}', true);
set local role authenticated;
insert into public.campaigns (id, name, provider, channel, status) values
  ('00000000-0000-0000-0000-00000084d020', 'RE Van member', 'instantly', 'mail', 'draft');
select pg_temp.check((r).name = 'Instantly · RE Van member' and (r).status = 'planned' and (r).created_source = 'system',
  'a campaign of a member gets its route')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084d020') r) x;
select pg_temp.check(coalesce(current_setting('sales.route_system', true), '') = '', 'the system flag is cleared again');
do $$
begin
  update public.sales_routes set campaign_id = '00000000-0000-0000-0000-00000084d001' where id = '00000000-0000-0000-0000-00000084b006';
  raise exception 'FAIL: a member links after a campaign was made';
exception when insufficient_privilege then null;
end $$;

-- ---------------------------------------------------------------------------
-- 1b. A route for every new sequence
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
insert into public.sequences (id, name, status) values
  ('00000000-0000-0000-0000-00000084e001', 'RE Seq actief', 'active'),
  ('00000000-0000-0000-0000-00000084e002', 'RE Seq concept', 'draft'),
  ('00000000-0000-0000-0000-00000084e003', 'RE Seq archief', 'archived');
select pg_temp.check((r).name = 'Sequence · RE Seq actief' and (r).route_type = 'sequence' and (r).status = 'running'
  and (r).created_source = 'system' and pg_temp.routes_of('00000000-0000-0000-0000-00000084e001') = 1, 'active sequence: a running route')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084e001') r) x;
select pg_temp.check((r).name = 'Sequence · RE Seq concept' and (r).status = 'planned', 'draft sequence: a planned route')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084e002') r) x;
select pg_temp.check((r).status = 'done' and (r).finished_at is not null and ((r).finish_result ->> 'imported')::boolean,
  'archived sequence: a route done at once')
from (select pg_temp.route_of('00000000-0000-0000-0000-00000084e003') r) x;
select pg_temp.check(public.sales_route_for_sequence('00000000-0000-0000-0000-00000084e001') = (pg_temp.route_of('00000000-0000-0000-0000-00000084e001')).id
  and pg_temp.routes_of('00000000-0000-0000-0000-00000084e001') = 1, 'no duplicate sequence route on a second call');

-- ---------------------------------------------------------------------------
-- 2. Occupied until processed
-- ---------------------------------------------------------------------------
insert into public.campaigns (id, name, provider, channel, status) values
  ('00000000-0000-0000-0000-00000084d030', 'RE Stop', 'instantly', 'mail', 'active');
select public.sales_triage(array['00000000-0000-0000-0000-00000084c010', '00000000-0000-0000-0000-00000084c011']::uuid[],
  'mail_campaign', '{"campaign_id": "00000000-0000-0000-0000-00000084d030"}', 'claude', null);
update public.campaign_members set status = 'active' where campaign_id = '00000000-0000-0000-0000-00000084d030';

-- While the campaign runs, the campaign occupies, not the route.
select pg_temp.check(o.occupied_by = 'mail_campaign' and o.occupied_label = 'RE Stop', 'running: occupied by the campaign')
from public.sales_company_occupation o where o.company_id = '00000000-0000-0000-0000-00000084c010';
select pg_temp.check(not exists (select 1 from public.sales_occupancy o
  where o.company_id = '00000000-0000-0000-0000-00000084c010' and o.kind = 'route'), 'running: no route row in occupancy');
select pg_temp.check(public.sales_open_route_of('00000000-0000-0000-0000-00000084c010') is null, 'running: no open route');

-- The campaign finishes, the daily run stops its route.
update public.campaigns set status = 'finished' where id = '00000000-0000-0000-0000-00000084d030';
select pg_temp.check(exists (select 1 from jsonb_array_elements(public.sales_finish_routes(pg_temp.today()) -> 'routes') x
  where x ->> 'name' = 'Instantly · RE Stop'), 'the route of the finished campaign stops');
select pg_temp.check(m.status = 'finished', 'the member rows say finished')
from public.campaign_members m where m.company_id = '00000000-0000-0000-0000-00000084c010';
select pg_temp.check(bucket = 'free', 'the bucket is free already')
from public.companies where id = '00000000-0000-0000-0000-00000084c010';

-- Still occupied by the route until it is processed.
select pg_temp.check(not public.sales_is_free(c), 'waiting: not free')
from public.companies c where c.id = '00000000-0000-0000-0000-00000084c010';
select pg_temp.check(o.occupied_by = 'route' and o.occupied_label = 'Instantly · RE Stop' and not o.free, 'waiting: occupation route')
from public.sales_company_occupation o where o.company_id = '00000000-0000-0000-0000-00000084c010';
select pg_temp.check(o.active and o.status = 'to_process' and o.label = 'Instantly · RE Stop' and o.channel = 'instantly',
  'waiting: an open route row in occupancy')
from public.sales_occupancy o where o.company_id = '00000000-0000-0000-0000-00000084c010' and o.kind = 'route';
select pg_temp.check(not (x ->> 'allowed')::boolean and x -> 'reasons' ? 'route Instantly · RE Stop', 'waiting: check_outreach says route Instantly · RE Stop')
from jsonb_array_elements(public.sales_check_outreach(array['re-stop-een-84.nl'])) x;

-- Not into another route unless forced.
insert into public.sales_routes (id, name, route_type) values ('00000000-0000-0000-0000-00000084b010', 'RE Max', 'max_call');
select pg_temp.check(r -> 'skipped' -> 0 ->> 'reason' = 'in the route Instantly · RE Stop' and (r ->> 'added')::int = 0,
  'add: refused as in the route')
from public.sales_add_route_members('00000000-0000-0000-0000-00000084b010', array['00000000-0000-0000-0000-00000084c010']::uuid[], false, 'claude', null) r;
select pg_temp.check((r ->> 'added')::int = 1, 'add: forced it goes')
from public.sales_add_route_members('00000000-0000-0000-0000-00000084b010', array['00000000-0000-0000-0000-00000084c011']::uuid[], true, 'claude', null) r;

-- Processed: free again; the forced one is skipped as in the other route.
select set_config('test.result', public.sales_process_route((pg_temp.route_of('00000000-0000-0000-0000-00000084d030')).id, false, 'claude', null)::text, true);
select pg_temp.check((current_setting('test.result')::jsonb ->> 'cooled_down')::int = 1
  and current_setting('test.result')::jsonb -> 'skipped' -> 0 ->> 'reason' = 'in the route RE Max', 'processed: one cooled down, one in another route');
select pg_temp.check(public.sales_is_free(c), 'processed: free again')
from public.companies c where c.id = '00000000-0000-0000-0000-00000084c010';
select pg_temp.check(o.occupied_by is null and o.free, 'processed: occupation free')
from public.sales_company_occupation o where o.company_id = '00000000-0000-0000-0000-00000084c010';
select pg_temp.check(not exists (select 1 from public.sales_occupancy o
  where o.company_id = '00000000-0000-0000-0000-00000084c010' and o.kind = 'route' and o.active), 'processed: no open route row');
select pg_temp.check(not (x -> 'reasons' ? 'route Instantly · RE Stop'), 'processed: check_outreach has no route')
from jsonb_array_elements(public.sales_check_outreach(array['re-stop-een-84.nl'])) x;
select pg_temp.check(public.sales_open_route_of('00000000-0000-0000-0000-00000084c011') = 'RE Max', 'the forced one is in RE Max now');

-- A company of a campaign that was finished before its route was made is not occupied.
insert into public.campaigns (id, name, provider, channel, status) values
  ('00000000-0000-0000-0000-00000084d031', 'RE Oude campagne', 'instantly', 'mail', 'active');
select public.sales_triage(array['00000000-0000-0000-0000-00000084c030']::uuid[],
  'mail_campaign', '{"campaign_id": "00000000-0000-0000-0000-00000084d031"}', 'claude', null);
reset role;
delete from public.sales_routes where campaign_id = '00000000-0000-0000-0000-00000084d031';
update public.campaigns set status = 'finished' where id = '00000000-0000-0000-0000-00000084d031';
set local role service_role;
select pg_temp.check(public.sales_route_for_campaign('00000000-0000-0000-0000-00000084d031') is not null
  and (pg_temp.route_of('00000000-0000-0000-0000-00000084d031')).status = 'done', 'made later: done at once');
select pg_temp.check(public.sales_open_route_of('00000000-0000-0000-0000-00000084c030') is null, 'an imported done route occupies nobody');

-- One route per campaign and per sequence: linking a second one is refused,
-- for Claude (service role) and for an admin, on insert and on update.
insert into public.campaigns (id, name, provider, channel, status) values
  ('00000000-0000-0000-0000-00000084d035', 'RE Dubbel', 'instantly', 'mail', 'active');
create function pg_temp.second_route_refused() returns void language plpgsql as $f$
declare
  v_msg_c constant text := 'The campaign already has the route Instantly · RE Dubbel; change that route instead';
  v_msg_s constant text := 'The sequence already has the route Sequence · RE Seq actief; change that route instead';
begin
  begin
    insert into public.sales_routes (name, campaign_id) values ('RE Dubbel twee', '00000000-0000-0000-0000-00000084d035');
    raise exception 'FAIL: a second route for a campaign added';
  exception when unique_violation then
    if sqlerrm <> v_msg_c then raise; end if;
  end;
  begin
    update public.sales_routes set campaign_id = '00000000-0000-0000-0000-00000084d035' where id = '00000000-0000-0000-0000-00000084b006';
    raise exception 'FAIL: a second route linked to a campaign';
  exception when unique_violation then
    if sqlerrm <> v_msg_c then raise; end if;
  end;
  begin
    insert into public.sales_routes (name, sequence_id) values ('RE Seq twee', '00000000-0000-0000-0000-00000084e001');
    raise exception 'FAIL: a second route for a sequence added';
  exception when unique_violation then
    if sqlerrm <> v_msg_s then raise; end if;
  end;
  begin
    update public.sales_routes set sequence_id = '00000000-0000-0000-0000-00000084e001' where id = '00000000-0000-0000-0000-00000084b006';
    raise exception 'FAIL: a second route linked to a sequence';
  exception when unique_violation then
    if sqlerrm <> v_msg_s then raise; end if;
  end;
end;
$f$;
grant execute on function pg_temp.second_route_refused() to authenticated;

select pg_temp.second_route_refused();
reset role;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000084a001", "role": "authenticated"}', true);
set local role authenticated;
select pg_temp.second_route_refused();
select pg_temp.check(pg_temp.routes_of('00000000-0000-0000-0000-00000084d035') = 1 and pg_temp.routes_of('00000000-0000-0000-0000-00000084e001') = 1
  and (select campaign_id is null and sequence_id is null from public.sales_routes where id = '00000000-0000-0000-0000-00000084b006'),
  'still one route each, the hand route unlinked');

-- Several routes on one call list stay possible.
insert into public.sales_views (id, entity, name, is_call_list) values
  ('00000000-0000-0000-0000-00000084f001', 'contacts', 'RE bellijst', true);
insert into public.sales_routes (name, view_id) values
  ('RE Bellen een', '00000000-0000-0000-0000-00000084f001'),
  ('RE Bellen twee', '00000000-0000-0000-0000-00000084f001');
select pg_temp.check((select count(*) from public.sales_routes where view_id = '00000000-0000-0000-0000-00000084f001') = 2,
  'two routes on one call list');

-- The admin unlinks the route of the campaign and links it again: that still works.
update public.sales_routes set campaign_id = null where campaign_id = '00000000-0000-0000-0000-00000084d035';
select pg_temp.check(pg_temp.routes_of('00000000-0000-0000-0000-00000084d035') = 0, 'unlinked');
update public.sales_routes set campaign_id = '00000000-0000-0000-0000-00000084d035' where name = 'Instantly · RE Dubbel';
select pg_temp.check(pg_temp.routes_of('00000000-0000-0000-0000-00000084d035') = 1
  and (pg_temp.route_of('00000000-0000-0000-0000-00000084d035')).name = 'Instantly · RE Dubbel', 'linked again');
reset role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
update public.sales_routes set sequence_id = null where sequence_id = '00000000-0000-0000-0000-00000084e001';
update public.sales_routes set sequence_id = '00000000-0000-0000-0000-00000084e001' where name = 'Sequence · RE Seq actief';
select pg_temp.check((pg_temp.route_of('00000000-0000-0000-0000-00000084e001')).name = 'Sequence · RE Seq actief', 'a sequence route unlinked and linked again');

-- ---------------------------------------------------------------------------
-- 3. A linked route without members shows the number by hand
-- ---------------------------------------------------------------------------
insert into public.campaigns (id, name, provider, channel, status) values
  ('00000000-0000-0000-0000-00000084d040', 'RE Hand', 'seleqt', 'linkedin', 'active');
select pg_temp.check(o.lead_count = 0 and o.company_total = 0 and not o.counted_by_hand and o.running_count = 0,
  'linked without members and without a number: 0, not by hand')
from public.sales_routes_overview o where o.campaign_id = '00000000-0000-0000-0000-00000084d040';

reset role;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000084a002", "role": "authenticated"}', true);
set local role authenticated;
update public.sales_routes set company_count = 120 where campaign_id = '00000000-0000-0000-0000-00000084d040';
select pg_temp.check(o.counted_by_hand and o.lead_count = 120 and o.company_total = 0
  and o.running_count is null and o.reply_count is null and o.open_reply_count is null, 'linked without members, with a number: by hand')
from public.sales_routes_overview o where o.campaign_id = '00000000-0000-0000-0000-00000084d040';

reset role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
select public.sales_triage(array['00000000-0000-0000-0000-00000084c020']::uuid[],
  'linkedin_campaign', '{"campaign_id": "00000000-0000-0000-0000-00000084d040"}', 'claude', null);
select pg_temp.check(not o.counted_by_hand and o.lead_count = 1 and o.company_total = 1 and o.running_count = 1
  and o.reply_count = 0 and o.open_reply_count = 0, 'members registered: counts from the campaign')
from public.sales_routes_overview o where o.campaign_id = '00000000-0000-0000-0000-00000084d040';

rollback;
