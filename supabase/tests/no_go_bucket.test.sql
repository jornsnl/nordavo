-- NO GO companies out of Incoming by themselves (supabase/migrations/20261129000000_no_go_bucket.sql).
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/no_go_bucket.test.sql
--
-- Everything happens in one transaction that is rolled back at the end.

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000091a1', 'admin91@nordavo.nl', '{"full_name": "Admin"}');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000091a1';

create function pg_temp.check(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'FAIL: %', p_what;
  end if;
end;
$$;
create function pg_temp.co(p_id uuid) returns public.companies language sql as $$
  select * from public.companies where id = p_id;
$$;
create function pg_temp.verdict(p_id uuid, p_fields jsonb) returns integer language sql as $$
  select public.sales_update('company', array[p_id], p_fields, 'claude', '00000000-0000-0000-0000-0000000091a1');
$$;
create function pg_temp.bucket_moves(p_id uuid, p_to text) returns bigint language sql as $$
  select count(*) from public.activities
  where company_id = p_id and type = 'change' and field = 'bucket' and new_value = to_jsonb(p_to);
$$;
grant execute on function pg_temp.check(boolean, text), pg_temp.co(uuid) to authenticated;

select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;

insert into public.callers (id, name, email, status) values ('00000000-0000-0000-0000-0000000091b1', 'Beller 91', 'beller91@nordavo.nl', 'active');
insert into public.campaigns (id, name, provider, channel, status) values
  ('00000000-0000-0000-0000-0000000091d1', 'Mail 91', 'instantly', 'mail', 'active');
insert into public.companies (id, name, domain, lead_status) values
  ('00000000-0000-0000-0000-0000000091c1', 'Gewoon', 'gewoon-91.nl', 'new'),
  ('00000000-0000-0000-0000-0000000091c2', 'Eigen', 'eigen-91.nl', 'new'),
  ('00000000-0000-0000-0000-0000000091c3', 'Warm', 'warm-91.nl', 'new'),
  ('00000000-0000-0000-0000-0000000091c4', 'Nooit', 'nooit-91.nl', 'new'),
  ('00000000-0000-0000-0000-0000000091c5', 'Bellijst', 'bellijst-91.nl', 'ready'),
  ('00000000-0000-0000-0000-0000000091c6', 'Campagne', 'campagne-91.nl', 'ready'),
  ('00000000-0000-0000-0000-0000000091c7', 'Leeg', 'leeg-91.nl', 'new'),
  ('00000000-0000-0000-0000-0000000091c8', 'Oud', 'oud-91.nl', 'new'),
  ('00000000-0000-0000-0000-0000000091c9', 'Niet nu', 'nietnu-91.nl', 'new');
insert into public.contacts (id, company_id, first_name, last_name, email, phone, phone_type) values
  ('00000000-0000-0000-0000-0000000091e5', '00000000-0000-0000-0000-0000000091c5', 'Bea', 'Bel', 'bea@bellijst-91.nl', '+31612345691', 'mobiel'),
  ('00000000-0000-0000-0000-0000000091e6', '00000000-0000-0000-0000-0000000091c6', 'Cas', 'Mail', 'cas@campagne-91.nl', '+31612345692', 'mobiel');

-- The source list follows the run date: 23 November 2026 is ISO week 48.
select pg_temp.check(public.sales_default_source_list('apify', null, '2026-11-23 09:00+01') = 'Apify week 48', 'Apify week 48');
select pg_temp.check(public.sales_default_source_list('apify', null, '2026-11-29 23:30+01') = 'Apify week 48', 'Sunday is still week 48');

-- 1. A NO_GO verdict: lead status no go, bucket no go with the reason, logged.
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c1', '{"icp_decision": "NO_GO", "icp_reason": "Geen eigen IT team"}');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c1')).bucket = 'no_go', 'NO_GO moves to bucket no_go');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c1')).lead_status = 'no_go', 'NO_GO sets lead status no_go');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c1')).bucket_reason = 'ICP NO GO: Geen eigen IT team', 'bucket reason ICP NO GO');
select pg_temp.check(pg_temp.bucket_moves('00000000-0000-0000-0000-0000000091c1', 'no_go') = 1, 'the move is in Activities');
select pg_temp.check((select source = 'claude' and created_by = '00000000-0000-0000-0000-0000000091a1' from public.activities
  where company_id = '00000000-0000-0000-0000-0000000091c1' and field = 'bucket'), 'with source and actor');

-- The same verdict again moves nothing.
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c1', '{"icp_reason": "Geen eigen IT team, ook geen plannen"}');
select pg_temp.check(pg_temp.bucket_moves('00000000-0000-0000-0000-0000000091c1', 'no_go') = 1, 'no second move');

-- 5. NO_GO becomes GO: back to incoming, lead status ready.
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c1', '{"icp_decision": "GO", "segment": "A"}');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c1')).bucket = 'incoming', 'GO goes back to incoming');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c1')).lead_status = 'ready', 'GO is ready');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c1')).bucket_reason is null, 'no bucket reason in incoming');
select pg_temp.check(pg_temp.bucket_moves('00000000-0000-0000-0000-0000000091c1', 'incoming') = 1, 'the way back is in Activities');

-- Exceptions: own contact, pipeline, do not contact keep their bucket.
select public.sales_set_own_contact('00000000-0000-0000-0000-0000000091c2', true, 'Network', 'claude', '00000000-0000-0000-0000-0000000091a1');
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c2', '{"icp_decision": "NO_GO", "icp_reason": "Te klein"}');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c2')).bucket = 'incoming', 'own contact keeps its bucket');

select pg_temp.verdict('00000000-0000-0000-0000-0000000091c3', '{"pipeline_stage": "interested"}');
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c3', '{"icp_decision": "NO_GO", "icp_reason": "Te klein"}');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c3')).bucket = 'pipeline', 'pipeline keeps its bucket');

select pg_temp.verdict('00000000-0000-0000-0000-0000000091c4', '{"lead_status": "do_not_contact"}');
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c4', '{"icp_decision": "NO_GO", "icp_reason": "Te klein"}');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c4')).bucket = 'incoming', 'do not contact keeps its bucket');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c4')).lead_status = 'do_not_contact', 'do not contact keeps its status');

-- On a call list with a caller: out of the call list, the caller gives the contact back.
select public.sales_triage(array['00000000-0000-0000-0000-0000000091c5']::uuid[], 'call',
  '{"caller_id": "00000000-0000-0000-0000-0000000091b1"}', 'claude', '00000000-0000-0000-0000-0000000091a1');
select pg_temp.check((select assigned_caller_id is not null from public.contacts where id = '00000000-0000-0000-0000-0000000091e5'), 'with the caller first');
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c5', '{"icp_decision": "NO_GO", "icp_reason": "Detachering"}');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c5')).bucket = 'no_go', 'off the call list to no go');
select pg_temp.check((select assigned_caller_id is null from public.contacts where id = '00000000-0000-0000-0000-0000000091e5'), 'contact back from the caller');

-- Waiting in a mail campaign (lead status in sequence): the member stops, no detour via free.
select public.sales_triage(array['00000000-0000-0000-0000-0000000091c6']::uuid[], 'mail_campaign',
  '{"campaign_id": "00000000-0000-0000-0000-0000000091d1"}', 'claude', '00000000-0000-0000-0000-0000000091a1');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c6')).lead_status = 'in_sequence', 'in sequence first');
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c6', '{"icp_decision": "NO_GO", "icp_reason": "Detachering"}');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c6')).bucket = 'no_go', 'out of the campaign to no go');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c6')).lead_status = 'no_go', 'in sequence becomes no go');
select pg_temp.check((select status = 'stopped' from public.campaign_members where company_id = '00000000-0000-0000-0000-0000000091c6'), 'waiting member stopped');
select pg_temp.check(pg_temp.bucket_moves('00000000-0000-0000-0000-0000000091c6', 'free') = 0, 'not free in between');

-- Emptying a NO_GO: back to incoming and new (To judge in the portal).
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c7', '{"icp_decision": "NO_GO", "icp_reason": "Te klein"}');
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c7', '{"icp_decision": null}');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c7')).bucket = 'incoming', 'emptied verdict back to incoming');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c7')).lead_status = 'new', 'emptied verdict is new');

-- No go for another reason (not now from the call screen) stays when the verdict becomes GO.
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c9', '{"icp_decision": "NO_GO", "icp_reason": "Te klein"}');
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c9', '{"lead_status": "nu_niet"}');
select pg_temp.verdict('00000000-0000-0000-0000-0000000091c9', '{"icp_decision": "GO", "segment": "B"}');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c9')).bucket = 'no_go', 'not now stays in no go');

-- A company added with a NO_GO verdict starts in no go.
insert into public.companies (id, name, domain, lead_status, icp_decision, icp_reason) values
  ('00000000-0000-0000-0000-0000000091ca', 'Nieuw', 'nieuw-91.nl', 'new', 'NO_GO', 'Overheid');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091ca')).bucket = 'no_go', 'insert with NO_GO in no go');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091ca')).lead_status = 'no_go', 'insert with NO_GO is no go');

-- The cleanup path (scripts/sql/2026-11-29-no-go-cleanup.sql): a NO_GO from before the
-- migration (written with the triggers off).
reset role;
set local session_replication_role = replica;
update public.companies set icp_decision = 'NO_GO', icp_reason = 'Oud oordeel' where id = '00000000-0000-0000-0000-0000000091c8';
set local session_replication_role = origin;
set local role service_role;
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c8')).bucket = 'incoming', 'old NO_GO still in incoming');
select pg_temp.check(public.sales_icp_no_go_bucket('00000000-0000-0000-0000-0000000091c8', 'cleanup'), 'cleanup moves it');
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c8')).bucket = 'no_go', 'cleanup to no go');
select pg_temp.check(pg_temp.bucket_moves('00000000-0000-0000-0000-0000000091c8', 'no_go') = 1, 'cleanup in Activities');
select pg_temp.check(not public.sales_icp_no_go_bucket('00000000-0000-0000-0000-0000000091c8', 'cleanup'), 'cleanup twice moves nothing');
select pg_temp.check(not public.sales_icp_no_go_bucket('00000000-0000-0000-0000-0000000091c2', 'cleanup'), 'cleanup skips an own contact');

-- The lead page writes the verdict directly as the signed in user.
reset role;
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000091a1', 'role', 'authenticated')::text, true);
set local role authenticated;
update public.companies set icp_decision = 'NO_GO', icp_reason = 'Via de leadpagina', segment = null
where id = '00000000-0000-0000-0000-0000000091c1';
select pg_temp.check((pg_temp.co('00000000-0000-0000-0000-0000000091c1')).bucket = 'no_go', 'lead page NO_GO in no go');

-- The helpers are not for the API.
reset role;
select pg_temp.check(not has_function_privilege('authenticated', 'public.sales_icp_no_go_bucket(uuid, text)', 'execute'), 'helper closed');
select pg_temp.check(not has_function_privilege('authenticated', 'public.companies_icp_bucket()', 'execute'), 'trigger function closed');

select 'no go bucket tests passed';

rollback;
