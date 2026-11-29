-- Routes linked to a campaign, sequence or call list, with the choice after
-- the end (supabase/migrations/20261129020000_sales_routes_linked.sql, with
-- the stop and the processing step of 20261130000000_routes_merged.sql).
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
  ('00000000-0000-0000-0000-0000000082d3', 'Route LinkedIn C', 'seleqt', 'linkedin', 'active'),
  ('00000000-0000-0000-0000-0000000082d4', 'Route mail D', 'instantly', 'mail', 'active');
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
  ('00000000-0000-0000-0000-0000000082c6', 'Route Zes', 'route-zes-82.nl', 'ready'),
  ('00000000-0000-0000-0000-0000000082c7', 'Route Zeven', 'route-zeven-82.nl', 'ready');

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
    update public.sales_routes set stopped_at = now() where id = '00000000-0000-0000-0000-0000000082b1';
    raise exception 'FAIL: a member stops a route';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.sales_routes set status = 'done' where id = '00000000-0000-0000-0000-0000000082b1';
    raise exception 'FAIL: a member sets done by hand';
  exception when invalid_parameter_value then null;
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

-- The admin cannot link the hand route to campaign A either: the campaign
-- has its own route already (20261130010000_routes_everything.sql).
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-0000000082a1", "role": "authenticated"}', true);
do $$
begin
  update public.sales_routes set campaign_id = '00000000-0000-0000-0000-0000000082d1' where id = '00000000-0000-0000-0000-0000000082b1';
  raise exception 'FAIL: a second route linked to campaign A';
exception when unique_violation then
  if sqlerrm <> 'The campaign already has the route Instantly · Route mail A; change that route instead' then raise; end if;
end $$;

-- So the notes go onto the route of campaign A, which takes over the id and
-- the name of the hand route (test plumbing); the hand route goes.
reset role;
delete from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b1';
update public.sales_routes set id = '00000000-0000-0000-0000-0000000082b1', name = 'Mail A'
where campaign_id = '00000000-0000-0000-0000-0000000082d1';
set local role authenticated;
update public.sales_routes set status_note = 'Loopt goed', next_action = 'Bellen met Floris', next_action_on = pg_temp.today() - 1,
  after_end = 'cooled_down', ends_on = pg_temp.today() - 1
where id = '00000000-0000-0000-0000-0000000082b1';
select pg_temp.check(route_type = 'instantly' and campaign_id = '00000000-0000-0000-0000-0000000082d1', 'the route of the campaign has its type')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b1';

-- The admin unlinks and links the same route again; the type stays.
update public.sales_routes set campaign_id = null where id = '00000000-0000-0000-0000-0000000082b1';
update public.sales_routes set campaign_id = '00000000-0000-0000-0000-0000000082d1' where id = '00000000-0000-0000-0000-0000000082b1';
select pg_temp.check(route_type = 'instantly' and campaign_id = '00000000-0000-0000-0000-0000000082d1', 'unlink and link the same route again')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b1';

-- At most one link, a call list must be a call list, done never by hand.
do $$
begin
  begin
    insert into public.sales_routes (name, campaign_id) values ('Mail A twee', '00000000-0000-0000-0000-0000000082d1');
    raise exception 'FAIL: a second route for campaign A added';
  exception when unique_violation then
    if sqlerrm not like 'The campaign already has the route Mail A;%' then raise; end if;
  end;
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
  begin
    update public.sales_routes set status = 'done' where id = '00000000-0000-0000-0000-0000000082b1';
    raise exception 'FAIL: an admin sets done by hand';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- The member still changes the rest of a linked route.
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-0000000082a2", "role": "authenticated"}', true);
update public.sales_routes set status_note = 'Halverwege', owner_text = 'Julius' where id = '00000000-0000-0000-0000-0000000082b1';
select pg_temp.check(status_note = 'Halverwege' and campaign_id is not null, 'a member edits the notes of a linked route')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b1';

-- The counts come from the campaign; the status follows it.
select pg_temp.check(o.link_kind = 'campaign' and o.link_name = 'Route mail A' and o.route_type = 'instantly'
  and o.lead_count = 3 and o.company_total = 3 and not o.counted_by_hand and o.running_count = 2
  and o.reply_count = 1 and o.open_reply_count = 1 and o.effective_status = 'running', 'overview: counts and status from the campaign')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-0000000082b1';

-- An unlinked route without companies of its own keeps its own number.
insert into public.sales_routes (id, name, company_count, ends_on) values
  ('00000000-0000-0000-0000-0000000082b9', 'Excel bellen', 40, pg_temp.today() - 10);
select pg_temp.check(o.link_kind is null and o.lead_count = 40 and o.company_total = 0 and o.counted_by_hand
  and o.running_count is null and o.reply_count is null and o.open_reply_count is null, 'unlinked: company_count by hand')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-0000000082b9';
-- An unlinked route without an end date: the next route of the call list.
insert into public.sales_routes (id, name, route_type) values
  ('00000000-0000-0000-0000-0000000082b7', 'Max bellen', 'max_call');

-- ---------------------------------------------------------------------------
-- More routes, by Claude (secret key)
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;

-- A sequence route that goes on to the route of campaign B.
-- Every campaign and sequence has its own route already
-- (20261130010000_routes_everything.sql); the test gives those a known id and
-- a short name, and sets their end and the choice after it, as Claude would.
select pg_temp.check((select count(*) from public.sales_routes where campaign_id = '00000000-0000-0000-0000-0000000082d1') = 1,
  'campaign A: one route');
update public.sales_routes set id = '00000000-0000-0000-0000-0000000082b3', name = 'Mail B', updated_source = 'claude'
where campaign_id = '00000000-0000-0000-0000-0000000082d2';
update public.sales_routes set id = '00000000-0000-0000-0000-0000000082b2', name = 'Sequence', ends_on = pg_temp.today() - 1,
  after_end = 'next_route', next_route_id = '00000000-0000-0000-0000-0000000082b3'
where sequence_id = '00000000-0000-0000-0000-0000000082e1';
select pg_temp.check(route_type = 'sequence', 'the type follows the sequence')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b2';
select public.sales_start_sequence('00000000-0000-0000-0000-0000000082e1', '00000000-0000-0000-0000-0000000082c4', null, null, 'claude', '00000000-0000-0000-0000-0000000082a1');

-- A call list route that goes on to an unlinked route: the company becomes one of its own.
insert into public.sales_routes (id, name, view_id, ends_on, after_end, next_route_id) values
  ('00000000-0000-0000-0000-0000000082b4', 'Bellijst', '00000000-0000-0000-0000-0000000082f1', pg_temp.today() - 1,
   'next_route', '00000000-0000-0000-0000-0000000082b7');
select public.sales_triage(array['00000000-0000-0000-0000-0000000082c5']::uuid[], 'call',
  '{"view_id": "00000000-0000-0000-0000-0000000082f1"}', 'claude', '00000000-0000-0000-0000-0000000082a1');
select pg_temp.check(o.link_kind = 'call_list' and o.lead_count = 1 and o.running_count = 1 and o.route_type = 'own_call', 'overview: counts from the call list')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-0000000082b4';

-- A LinkedIn route without end date whose campaign finishes: free.
update public.sales_routes set id = '00000000-0000-0000-0000-0000000082b5', name = 'LinkedIn C', after_end = 'free'
where campaign_id = '00000000-0000-0000-0000-0000000082d3';
select pg_temp.check(route_type = 'seleqt', 'the type follows the Seleqt campaign')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b5';
select public.sales_triage(array['00000000-0000-0000-0000-0000000082c6']::uuid[], 'linkedin_campaign',
  '{"campaign_id": "00000000-0000-0000-0000-0000000082d3"}', 'claude', '00000000-0000-0000-0000-0000000082a1');
update public.campaign_members set status = 'active' where company_id = '00000000-0000-0000-0000-0000000082c6';
update public.campaigns set status = 'finished' where id = '00000000-0000-0000-0000-0000000082d3';
select pg_temp.check(o.effective_status = 'to_process', 'a finished campaign: the route shows to process')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-0000000082b5';

-- A mail route that goes on to Mail A, which will be done by then: the fallback.
update public.sales_routes set id = '00000000-0000-0000-0000-0000000082b6', name = 'Mail D', ends_on = pg_temp.today() - 1,
  after_end = 'next_route', next_route_id = '00000000-0000-0000-0000-0000000082b1'
where campaign_id = '00000000-0000-0000-0000-0000000082d4';
select public.sales_triage(array['00000000-0000-0000-0000-0000000082c7']::uuid[], 'mail_campaign',
  '{"campaign_id": "00000000-0000-0000-0000-0000000082d4"}', 'claude', '00000000-0000-0000-0000-0000000082a1');

-- ---------------------------------------------------------------------------
-- The daily run: it only stops
-- ---------------------------------------------------------------------------
select set_config('test.run', public.sales_finish_routes()::text, true);
select pg_temp.check(current_setting('test.run')::jsonb -> 'errors' = '[]'::jsonb, 'the run has no errors');
select pg_temp.check((select array_agg(x ->> 'id' order by x ->> 'id') from jsonb_array_elements(current_setting('test.run')::jsonb -> 'routes') x
  where x ->> 'id' like '00000000-0000-0000-0000-0000000082b%')
  = array['00000000-0000-0000-0000-0000000082b1', '00000000-0000-0000-0000-0000000082b2', '00000000-0000-0000-0000-0000000082b4',
          '00000000-0000-0000-0000-0000000082b5', '00000000-0000-0000-0000-0000000082b6', '00000000-0000-0000-0000-0000000082b9'],
  'the six routes here that ended stop');
select pg_temp.check(exists (
  select 1 from jsonb_array_elements(current_setting('test.run')::jsonb -> 'routes') x
  where x ->> 'id' = '00000000-0000-0000-0000-0000000082b1' and (x ->> 'companies')::int = 3 and (x ->> 'open_replies')::int = 1
), 'the run reports companies and open replies of Mail A');

-- Every stopped route waits: to_process, stopped_at, nothing finished.
select pg_temp.check(bool_and(status = 'to_process' and stopped_at is not null and finished_at is null and finish_result is null
  and updated_source = 'system'), 'stopped routes wait to be processed')
from public.sales_routes where id in ('00000000-0000-0000-0000-0000000082b1', '00000000-0000-0000-0000-0000000082b2',
  '00000000-0000-0000-0000-0000000082b4', '00000000-0000-0000-0000-0000000082b5', '00000000-0000-0000-0000-0000000082b6',
  '00000000-0000-0000-0000-0000000082b9');
select pg_temp.check(next_action = 'Process the route' and next_action_on = pg_temp.today(), 'next action: process the route')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b2';
select pg_temp.check(next_action = 'Bellen met Floris' and next_action_on = pg_temp.today() - 1, 'an own next action stays')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b1';
select pg_temp.check(o.effective_status = 'to_process' and o.running_count = 0, 'overview: to process, nothing running')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-0000000082b1';

-- The outreach stopped: the running member finished, the enrollment finished with its open steps cancelled.
select pg_temp.check(m.status = 'finished', 'the running member finished')
from public.campaign_members m where m.company_id = '00000000-0000-0000-0000-0000000082c1';
select pg_temp.check(m.status = 'replied', 'the member with a reply is not stopped')
from public.campaign_members m where m.company_id = '00000000-0000-0000-0000-0000000082c2';
select pg_temp.check(e.status = 'finished', 'the enrollment finished')
from public.sequence_enrollments e where e.company_id = '00000000-0000-0000-0000-0000000082c4';
select pg_temp.check(not exists (select 1 from public.sequence_tasks t where t.company_id = '00000000-0000-0000-0000-0000000082c4' and t.status = 'open'),
  'open steps cancelled');
-- Nothing moved on: not into the next route, the call list keeps its company.
select pg_temp.check(not exists (select 1 from public.campaign_members m where m.company_id = '00000000-0000-0000-0000-0000000082c4'),
  'the run does not move to the next route');
select pg_temp.check(bucket = 'call' and bucket_view_id = '00000000-0000-0000-0000-0000000082f1', 'the call list keeps its company')
from public.companies where id = '00000000-0000-0000-0000-0000000082c5';
select pg_temp.check(bucket = 'mail_campaign' and lead_status = 'in_sequence', 'a lead with a reply is never moved')
from public.companies where id = '00000000-0000-0000-0000-0000000082c2';

-- Mail B runs on.
select pg_temp.check(stopped_at is null and finished_at is null, 'a running route is not touched')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b3';

-- Idempotent: a second run stops nothing.
select pg_temp.check((public.sales_finish_routes() ->> 'stopped')::int = 0, 'a second run stops nothing');

-- ---------------------------------------------------------------------------
-- Processing: only now the leads move on
-- ---------------------------------------------------------------------------

-- Mail A, by the member: the open reply blocks, forced it goes; cooled down.
reset role;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-0000000082a2", "role": "authenticated"}', true);
set local role authenticated;
do $$
begin
  perform public.sales_process_route('00000000-0000-0000-0000-0000000082b1');
  raise exception 'FAIL: processed with an open reply';
exception when raise_exception then
  if sqlerrm not like '1 reply still wait%' then raise; end if;
end $$;
select pg_temp.check((r ->> 'cooled_down')::int = 2 and (r ->> 'forced')::boolean and (r ->> 'open_replies')::int = 1,
  'processed with force: two cooled down')
from public.sales_process_route('00000000-0000-0000-0000-0000000082b1', true) r;
select pg_temp.check(bucket = 'free' and lead_status = 'cooled_down' and recontact_from = pg_temp.today() + 7, 'no reply: cooled down a week')
from public.companies where id = '00000000-0000-0000-0000-0000000082c1';
select pg_temp.check(bucket = 'free' and lead_status = 'cooled_down', 'queued without reply: cooled down')
from public.companies where id = '00000000-0000-0000-0000-0000000082c3';
select pg_temp.check(bucket = 'mail_campaign' and lead_status = 'in_sequence', 'a lead with a reply is still never moved')
from public.companies where id = '00000000-0000-0000-0000-0000000082c2';
select pg_temp.check(status = 'done' and finished_at is not null and updated_source = 'handmatig'
  and updated_by = '00000000-0000-0000-0000-0000000082a2'
  and (finish_result ->> 'cooled_down')::int = 2 and finish_result ->> 'processed_by' = '00000000-0000-0000-0000-0000000082a2',
  'the route is done with a summary')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b1';
select pg_temp.check(o.effective_status = 'done', 'overview: done')
from public.sales_routes_overview o where o.id = '00000000-0000-0000-0000-0000000082b1';
do $$
begin
  perform public.sales_process_route('00000000-0000-0000-0000-0000000082b1', true);
  raise exception 'FAIL: processed twice';
exception when raise_exception then
  if sqlerrm not like '%already processed%' then raise; end if;
end $$;

-- The rest, by Claude.
reset role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;

-- Sequence on to Mail B: a queued member, bucket mail campaign B.
select pg_temp.check((r ->> 'moved')::int = 1, 'sequence: one moved on')
from public.sales_process_route('00000000-0000-0000-0000-0000000082b2', false, 'claude', '00000000-0000-0000-0000-0000000082a1') r;
select pg_temp.check(m.status = 'queued', 'queued in the campaign of the next route')
from public.campaign_members m where m.company_id = '00000000-0000-0000-0000-0000000082c4' and m.campaign_id = '00000000-0000-0000-0000-0000000082d2';
select pg_temp.check(bucket = 'mail_campaign' and bucket_campaign_id = '00000000-0000-0000-0000-0000000082d2', 'bucket of the next route')
from public.companies where id = '00000000-0000-0000-0000-0000000082c4';
select pg_temp.check(exists (
  select 1 from public.activities a
  where a.company_id = '00000000-0000-0000-0000-0000000082c4' and a.field = 'bucket'
    and a.new_value = '"mail_campaign"'::jsonb and a.notes like 'Route Sequence processed without a reply: on to route Mail B%'
), 'the move is in Activities');
select pg_temp.check(updated_source = 'claude' and finish_result ->> 'processed_source' = 'claude', 'processed by Claude')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b2';

-- Call list on to an unlinked route: one of its own companies.
select pg_temp.check((r ->> 'moved')::int = 1, 'call list: one moved on')
from public.sales_process_route('00000000-0000-0000-0000-0000000082b4', false, 'claude', null) r;
select pg_temp.check(exists (select 1 from public.sales_route_members m
  where m.route_id = '00000000-0000-0000-0000-0000000082b7' and m.company_id = '00000000-0000-0000-0000-0000000082c5'),
  'the company is in the next route');
select pg_temp.check(bucket = 'free', 'off the call list')
from public.companies where id = '00000000-0000-0000-0000-0000000082c5';
select pg_temp.check(exists (select 1 from public.activities a
  where a.company_id = '00000000-0000-0000-0000-0000000082c5' and a.notes = 'Added to route Max bellen'), 'the add is in Activities');

-- LinkedIn C, free: ready again.
select public.sales_process_route('00000000-0000-0000-0000-0000000082b5', false, 'claude', null);
select pg_temp.check(bucket = 'free' and lead_status = 'ready' and recontact_from is null, 'free: bucket free and ready')
from public.companies where id = '00000000-0000-0000-0000-0000000082c6';

-- Mail D on to Mail A, which is done: cooled down, with the reason.
select public.sales_process_route('00000000-0000-0000-0000-0000000082b6', false, 'claude', null);
select pg_temp.check(bucket = 'free' and lead_status = 'cooled_down', 'next route not possible: cooled down')
from public.companies where id = '00000000-0000-0000-0000-0000000082c7';
select pg_temp.check(exists (
  select 1 from public.activities a
  where a.company_id = '00000000-0000-0000-0000-0000000082c7' and a.type = 'note'
    and a.notes like '%Could not go on to the next route (the next route Mail A is done)%'
), 'the fallback reason is in Activities');
select pg_temp.check(jsonb_array_length(finish_result -> 'fallbacks') = 1 and (finish_result ->> 'cooled_down')::int = 1,
  'the fallback is in the summary')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b6';

-- The unlinked route counted by hand is processed with nothing to move.
select pg_temp.check((r ->> 'moved')::int = 0 and (r ->> 'cooled_down')::int = 0, 'nothing to move')
from public.sales_process_route('00000000-0000-0000-0000-0000000082b9', false, 'claude', null) r;
select pg_temp.check(status = 'done', 'the unlinked route is done')
from public.sales_routes where id = '00000000-0000-0000-0000-0000000082b9';

-- A new link starts the route again (a campaign has one route, so: off and on again).
do $$
begin
  update public.sales_routes set campaign_id = '00000000-0000-0000-0000-0000000082d2' where id = '00000000-0000-0000-0000-0000000082b5';
  raise exception 'FAIL: linked to the campaign of Mail B';
exception when unique_violation then
  if sqlerrm not like 'The campaign already has the route Mail B;%' then raise; end if;
end $$;
update public.sales_routes set campaign_id = null where id = '00000000-0000-0000-0000-0000000082b5';
update public.sales_routes set campaign_id = '00000000-0000-0000-0000-0000000082d3' where id = '00000000-0000-0000-0000-0000000082b5';
select pg_temp.check(campaign_id = '00000000-0000-0000-0000-0000000082d3' and finished_at is null and finish_result is null
  and stopped_at is null and status = 'running', 'a new link starts again')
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
