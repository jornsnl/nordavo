-- Import from campaign data sets in sequence or cooled down instead of new
-- (supabase/migrations/20261129010000_campaign_import_status.sql).
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/campaign_import_status.test.sql
--
-- Everything happens in one transaction that is rolled back at the end.

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000071a1', 'member71@nordavo.nl', '{"full_name": "Member"}');
update public.profiles set role = 'member', modules = array['sales'] where id = '00000000-0000-0000-0000-0000000071a1';

create function pg_temp.act(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, false);
$$;
create function pg_temp.check(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'FAIL: %', p_what;
  end if;
end;
$$;
grant execute on function pg_temp.act(uuid), pg_temp.check(boolean, text) to authenticated;

-- c1 new, in a running campaign; c2 new, in a finished campaign; c3 new, ended
-- member in a running campaign; c4 do not contact; c5 no go; c6 own contact;
-- c7 in the pipeline; c8 replied; c9 new, in a paused campaign; c10 ready with
-- a queued member that stops.
insert into public.companies (id, name, domain) values
  ('00000000-0000-0000-0000-0000000071c1', 'Loopt', 'loopt71.nl'),
  ('00000000-0000-0000-0000-0000000071c2', 'Klaar', 'klaar71.nl'),
  ('00000000-0000-0000-0000-0000000071c3', 'Uitgelopen', 'uitgelopen71.nl'),
  ('00000000-0000-0000-0000-0000000071c4', 'Nooit', 'nooit71.nl'),
  ('00000000-0000-0000-0000-0000000071c5', 'Nogo', 'nogo71.nl'),
  ('00000000-0000-0000-0000-0000000071c6', 'Eigen', 'eigen71.nl'),
  ('00000000-0000-0000-0000-0000000071c7', 'Warm', 'warm71.nl'),
  ('00000000-0000-0000-0000-0000000071c8', 'Antwoord', 'antwoord71.nl'),
  ('00000000-0000-0000-0000-0000000071c9', 'Gepauzeerd', 'gepauzeerd71.nl'),
  ('00000000-0000-0000-0000-0000000071ca', 'Wachtrij', 'wachtrij71.nl');
insert into public.contacts (id, company_id, first_name, email) values
  ('00000000-0000-0000-0000-0000000071d1', '00000000-0000-0000-0000-0000000071c1', 'Ans', 'ans@loopt71.nl'),
  ('00000000-0000-0000-0000-0000000071d2', '00000000-0000-0000-0000-0000000071c2', 'Bas', 'bas@klaar71.nl'),
  ('00000000-0000-0000-0000-0000000071d3', '00000000-0000-0000-0000-0000000071c3', 'Cor', 'cor@uitgelopen71.nl'),
  ('00000000-0000-0000-0000-0000000071d6', '00000000-0000-0000-0000-0000000071c6', 'Eva', 'eva@eigen71.nl');
update public.companies set lead_status = 'do_not_contact' where id = '00000000-0000-0000-0000-0000000071c4';
update public.companies set icp_decision = 'NO_GO', icp_reason = 'Geen IT team' where id = '00000000-0000-0000-0000-0000000071c5';
update public.companies set own_contact = true, own_contact_reason = 'Partner' where id = '00000000-0000-0000-0000-0000000071c6';
update public.companies set pipeline_stage = 'interested' where id = '00000000-0000-0000-0000-0000000071c7';
update public.companies set lead_status = 'ready' where id = '00000000-0000-0000-0000-0000000071ca';

insert into public.campaigns (id, name, channel, provider, status) values
  ('00000000-0000-0000-0000-0000000071f1', 'Campaigne 2', 'mail', 'instantly', 'active'),
  ('00000000-0000-0000-0000-0000000071f2', 'Oude campagne', 'mail', 'instantly', 'finished'),
  ('00000000-0000-0000-0000-0000000071f3', 'LinkedIn pauze', 'linkedin', 'seleqt', 'paused'),
  ('00000000-0000-0000-0000-0000000071f4', 'Concept', 'mail', 'instantly', 'draft');

set local role authenticated;
select pg_temp.act('00000000-0000-0000-0000-0000000071a1');

-- Running campaign: in sequence, mail campaign bucket, a member.
select pg_temp.check((
  select (r -> 'lead_status' ->> 'in_sequence')::int = 1 and (r ->> 'added')::int = 2
  from public.sales_register_campaign_members('00000000-0000-0000-0000-0000000071f1',
    '[{"email": "ans@loopt71.nl", "status": "active"}, {"email": "cor@uitgelopen71.nl", "status": "finished"}]', false, 'instantly') r
), 'register counts the company that went in sequence');
select pg_temp.check((select lead_status = 'in_sequence' and bucket = 'mail_campaign' and bucket_campaign_id = '00000000-0000-0000-0000-0000000071f1'
  from public.companies where id = '00000000-0000-0000-0000-0000000071c1'), 'a running campaign: in sequence with the campaign bucket');
select pg_temp.check(exists (select 1 from public.campaign_members where company_id = '00000000-0000-0000-0000-0000000071c1' and status = 'active'),
  'and a campaign member');
select pg_temp.check(exists (select 1 from public.activities where company_id = '00000000-0000-0000-0000-0000000071c1'
  and field = 'lead_status' and new_value = '"in_sequence"' and source = 'instantly'), 'the change is in Activities');

-- Ended in a running campaign without reply: cooled down, a week, free.
select pg_temp.check((select lead_status = 'cooled_down' and recontact_from = current_date + 7 and bucket = 'free'
  from public.companies where id = '00000000-0000-0000-0000-0000000071c3'), 'an ended member cools down');

-- Finished campaign: an active member becomes finished, the company cools down.
select pg_temp.check((
  select (r -> 'lead_status' ->> 'cooled_down')::int = 1
  from public.sales_register_campaign_members('00000000-0000-0000-0000-0000000071f2',
    '[{"email": "bas@klaar71.nl", "status": "active"}]', false, 'instantly') r
), 'register counts the company that cooled down');
select pg_temp.check((select status = 'finished' from public.campaign_members where company_id = '00000000-0000-0000-0000-0000000071c2'),
  'a member of a finished campaign is finished');
select pg_temp.check((select lead_status = 'cooled_down' and recontact_from = current_date + 7 and bucket = 'free'
  from public.companies where id = '00000000-0000-0000-0000-0000000071c2'), 'a finished campaign without reply cools down');

-- Registering the same finished member again changes nothing (no loop after the week).
reset role;
update public.companies set lead_status = 'ready' where id = '00000000-0000-0000-0000-0000000071c2';
set local role authenticated;
select public.sales_register_campaign_members('00000000-0000-0000-0000-0000000071f2', '[{"email": "bas@klaar71.nl", "status": "finished"}]', false, 'instantly');
select pg_temp.check((select lead_status = 'ready' from public.companies where id = '00000000-0000-0000-0000-0000000071c2'),
  'the same finished member again leaves ready alone');

-- Never touched: do not contact, no go, own contact, pipeline, a reply.
select public.sales_register_campaign_members('00000000-0000-0000-0000-0000000071f2', jsonb_build_array(
  jsonb_build_object('company_id', '00000000-0000-0000-0000-0000000071c4', 'status', 'finished'),
  jsonb_build_object('company_id', '00000000-0000-0000-0000-0000000071c5', 'status', 'finished'),
  jsonb_build_object('company_id', '00000000-0000-0000-0000-0000000071c7', 'status', 'finished'),
  jsonb_build_object('company_id', '00000000-0000-0000-0000-0000000071c8', 'status', 'replied', 'replied_at', now(), 'reply_outcome', 'reply_neutraal')
), false, 'instantly');
select pg_temp.check((select lead_status = 'do_not_contact' from public.companies where id = '00000000-0000-0000-0000-0000000071c4'), 'do not contact stays');
select pg_temp.check((select lead_status = 'no_go' from public.companies where id = '00000000-0000-0000-0000-0000000071c5'), 'no go stays');
select pg_temp.check((select lead_status = 'new' and pipeline_stage = 'interested' from public.companies where id = '00000000-0000-0000-0000-0000000071c7'), 'the pipeline stays');
select pg_temp.check((select lead_status = 'new' from public.companies where id = '00000000-0000-0000-0000-0000000071c8'), 'a reply is not cooled down');

-- An own contact in a running campaign is refused and named; the rest of the call goes on.
select pg_temp.check((
  select jsonb_array_length(r -> 'refused_own_contact') = 1
  from public.sales_register_campaign_members('00000000-0000-0000-0000-0000000071f1',
    '[{"email": "eva@eigen71.nl", "status": "active"}]', false, 'instantly') r
), 'an own contact is refused, not an error');
select pg_temp.check((select lead_status = 'new' and bucket <> 'mail_campaign' from public.companies where id = '00000000-0000-0000-0000-0000000071c6'),
  'the own contact keeps its status and bucket');
select public.sales_register_campaign_members('00000000-0000-0000-0000-0000000071f2', '[{"email": "eva@eigen71.nl", "status": "finished"}]', false, 'instantly');
select pg_temp.check((select lead_status = 'new' from public.companies where id = '00000000-0000-0000-0000-0000000071c6'),
  'an own contact in a finished campaign is not cooled down');

-- A paused campaign still runs: in sequence, LinkedIn bucket.
select public.sales_register_campaign_members('00000000-0000-0000-0000-0000000071f3',
  jsonb_build_array(jsonb_build_object('company_id', '00000000-0000-0000-0000-0000000071c9', 'status', 'active')), false, 'seleqt');
select pg_temp.check((select lead_status = 'in_sequence' and bucket = 'linkedin_campaign' from public.companies where id = '00000000-0000-0000-0000-0000000071c9'),
  'a paused campaign is in sequence');

-- A queued member (sent from the portal, never in Instantly) that stops changes nothing.
select public.sales_register_campaign_members('00000000-0000-0000-0000-0000000071f4',
  jsonb_build_array(jsonb_build_object('company_id', '00000000-0000-0000-0000-0000000071ca', 'status', 'queued')), false, 'claude');
select public.sales_register_campaign_members('00000000-0000-0000-0000-0000000071f4',
  jsonb_build_array(jsonb_build_object('company_id', '00000000-0000-0000-0000-0000000071ca', 'status', 'stopped')), false, 'claude');
select pg_temp.check((select lead_status = 'ready' from public.companies where id = '00000000-0000-0000-0000-0000000071ca'),
  'a queued member that stops leaves ready alone');

-- An active member that ends later cools a company down that was still new.
reset role;
update public.companies set lead_status = 'new' where id = '00000000-0000-0000-0000-0000000071c1';
update public.campaigns set status = 'finished' where id = '00000000-0000-0000-0000-0000000071f1';
select pg_temp.check((select lead_status = 'cooled_down' and bucket = 'free' from public.companies where id = '00000000-0000-0000-0000-0000000071c1'),
  'an active member that ends cools a new company down');

rollback;
