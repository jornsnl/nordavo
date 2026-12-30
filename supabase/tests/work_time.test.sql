-- Time tracking in Work (20261230000000_work_time.sql), played out with real RLS:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/work_time.test.sql
--
-- Julius is a portal admin and admin of the Nordavo workspace, Floris is a
-- member, Fred is a freelancer (guest in one project), Mira is a member who
-- is not in the private project. One transaction, rolled back at the end.

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000b1', 'julius@nordavo.nl', '{"full_name": "Julius"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'floris@nordavo.nl', '{"full_name": "Floris"}'),
  ('00000000-0000-0000-0000-0000000000b3', 'fred@freelance.dev', '{"full_name": "Fred"}'),
  ('00000000-0000-0000-0000-0000000000b4', 'mira@nordavo.nl', '{"full_name": "Mira"}');

update public.profiles set role = 'admin' where email = 'julius@nordavo.nl';
update public.profiles set role = 'member' where email in ('floris@nordavo.nl', 'mira@nordavo.nl');

create temporary table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated, service_role;

create or replace function pg_temp.act(p_email text) returns void language plpgsql security definer as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select id from auth.users where email = p_email),
    'role', 'authenticated',
    'email', p_email)::text, false);
end $$;
create or replace function pg_temp.id(p_name text) returns uuid language sql as $$ select id from ids where name = p_name $$;
create or replace function pg_temp.uid(p_email text) returns uuid language sql security definer as $$
  select id from auth.users where email = p_email $$;
create or replace function pg_temp.fails(p_sql text, p_what text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'FAIL: % should have been refused', p_what;
exception
  when raise_exception then
    if sqlerrm like 'FAIL:%' then raise; end if;
  when others then null;
end $$;
grant execute on function pg_temp.act(text), pg_temp.id(text), pg_temp.uid(text), pg_temp.fails(text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Setup: projects Sales (open) and Recruitment (private, Fred is in it)
-- ---------------------------------------------------------------------------

select pg_temp.act('julius@nordavo.nl');
set role authenticated;
insert into ids select 'nordavo', id from public.work_workspaces where slug = 'nordavo';
insert into ids values ('sales', public.work_create_project(pg_temp.id('nordavo'), 'Sales', null, 'open', false));
insert into ids values ('recruitment', public.work_create_project(pg_temp.id('nordavo'), 'Recruitment', null, 'private', false));
insert into ids values ('inbox', public.work_ensure_inbox());
insert into ids values ('inbox_project', (select id from public.work_projects where workspace_id = pg_temp.id('inbox')));

reset role;
insert into public.work_members (workspace_id, user_id, role) values
  (pg_temp.id('nordavo'), pg_temp.uid('floris@nordavo.nl'), 'member'),
  (pg_temp.id('nordavo'), pg_temp.uid('fred@freelance.dev'), 'guest'),
  (pg_temp.id('nordavo'), pg_temp.uid('mira@nordavo.nl'), 'member')
on conflict do nothing;
insert into public.work_project_members (project_id, user_id) values
  (pg_temp.id('recruitment'), pg_temp.uid('fred@freelance.dev'));

select pg_temp.act('julius@nordavo.nl');
set role authenticated;
insert into ids values ('screen_task', public.work_create_task(pg_temp.id('recruitment'), 'Screen CVs', null, 'normal', null, null,
  array[pg_temp.uid('fred@freelance.dev')]));
insert into ids values ('sales_task', public.work_create_task(pg_temp.id('sales'), 'Call list', null, 'normal', null, null,
  array[pg_temp.uid('julius@nordavo.nl')]));

-- ---------------------------------------------------------------------------
-- The team logs time without any approval step
-- ---------------------------------------------------------------------------

-- Julius logs a day block with clock times: the minutes follow from them.
insert into ids values ('j1', public.work_log_time(pg_temp.id('sales'), date '2026-12-01', null, 'Sales block and follow up',
  null, time '08:30', time '12:15'));
do $$ begin
  if (select minutes from public.work_time_entries where id = pg_temp.id('j1')) <> 225 then
    raise exception 'FAIL: 08:30 to 12:15 should be 225 minutes';
  end if;
end $$;

-- On a task, with only a duration.
insert into ids values ('j2', public.work_log_time(pg_temp.id('sales'), date '2026-12-02', 90, 'Called the list', pg_temp.id('sales_task')));

select pg_temp.fails($$select public.work_log_time(pg_temp.id('sales'), date '2026-12-02', 0, 'Nothing')$$, 'zero minutes');
select pg_temp.fails($$select public.work_log_time(pg_temp.id('sales'), date '2026-12-02', 60, '   ')$$, 'an empty description');
select pg_temp.fails($$select public.work_log_time(pg_temp.id('sales'), current_date + 5, 60, 'Later')$$, 'a day in the future');
select pg_temp.fails($$select public.work_log_time(pg_temp.id('sales'), date '2026-12-02', null, 'Half', null, time '09:00', null)$$, 'only a start time');
select pg_temp.fails($$select public.work_log_time(pg_temp.id('sales'), date '2026-12-02', null, 'Back', null, time '12:00', time '09:00')$$, 'end before start');
select pg_temp.fails($$select public.work_log_time(pg_temp.id('inbox_project'), date '2026-12-02', 60, 'Inbox')$$, 'time in the inbox');
select pg_temp.fails($$select public.work_log_time(pg_temp.id('sales'), date '2026-12-02', 60, 'Wrong task', pg_temp.id('screen_task'))$$, 'a task of another project');

-- Floris logs his own hours and cannot log for Julius.
select pg_temp.act('floris@nordavo.nl');
insert into ids values ('f1', public.work_log_time(pg_temp.id('sales'), date '2026-12-01', 120, 'Calls with candidates'));
select pg_temp.fails($$select public.work_log_time(pg_temp.id('sales'), date '2026-12-01', 60, 'For Julius', null, null, null, pg_temp.uid('julius@nordavo.nl'))$$, 'logging for someone else as a member');
-- Floris is not in the private project.
select pg_temp.fails($$select public.work_log_time(pg_temp.id('recruitment'), date '2026-12-01', 60, 'Screening')$$, 'a project you cannot open');

-- Floris sees only his own entries, never Julius's.
do $$ begin
  if (select count(*) from public.work_time_entries) <> 1 then
    raise exception 'FAIL: Floris should see only his own entry';
  end if;
end $$;
select pg_temp.fails($$select public.work_delete_time_entry(pg_temp.id('j1'))$$, 'deleting someone else''s entry');
select pg_temp.fails($$select public.work_update_time_entry(pg_temp.id('j1'), pg_temp.id('sales'), date '2026-12-01', 10, 'Changed')$$, 'changing someone else''s entry');

-- He corrects his own entry.
select public.work_update_time_entry(pg_temp.id('f1'), pg_temp.id('sales'), date '2026-12-01', 150, 'Calls with candidates and notes');
do $$ begin
  if (select minutes from public.work_time_entries where id = pg_temp.id('f1')) <> 150 then
    raise exception 'FAIL: Floris should be able to change his entry';
  end if;
end $$;

-- Members cannot set rates or approve.
select pg_temp.fails($$select public.work_set_time_rate(pg_temp.id('nordavo'), pg_temp.uid('fred@freelance.dev'), 800, 'INR', date '2026-12-01')$$, 'a rate by a member');
select pg_temp.fails($$select public.work_approve_time_month(pg_temp.id('nordavo'), pg_temp.uid('floris@nordavo.nl'), date '2026-12-01')$$, 'approving by a member');

-- ---------------------------------------------------------------------------
-- Fred, a freelancer: logs in his project only, sees only his own
-- ---------------------------------------------------------------------------

select pg_temp.act('fred@freelance.dev');
insert into ids values ('fr1', public.work_log_time(pg_temp.id('recruitment'), date '2026-12-03', 240, 'Screened 60 CVs', pg_temp.id('screen_task')));
insert into ids values ('fr2', public.work_log_time(pg_temp.id('recruitment'), date '2026-12-20', 180, 'Video reviews'));
select pg_temp.fails($$select public.work_log_time(pg_temp.id('sales'), date '2026-12-03', 60, 'Sales')$$, 'a guest in a project he is not in');
do $$ begin
  if (select count(*) from public.work_time_entries) <> 2 then
    raise exception 'FAIL: Fred should see only his own two entries';
  end if;
  if (select count(*) from public.work_time_rates) <> 0 then
    raise exception 'FAIL: Fred has no rate yet';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Julius sets Fred's rate and approves his month
-- ---------------------------------------------------------------------------

select pg_temp.act('julius@nordavo.nl');
do $$ begin
  if (select count(*) from public.work_time_entries) <> 5 then
    raise exception 'FAIL: the workspace admin should see every entry';
  end if;
end $$;

-- Without a rate the month cannot be approved.
select pg_temp.fails($$select public.work_approve_time_month(pg_temp.id('nordavo'), pg_temp.uid('fred@freelance.dev'), date '2026-12-01')$$, 'approving without a rate');

-- 800 INR an hour from 1 December, 1000 INR from the 15th.
select public.work_set_time_rate(pg_temp.id('nordavo'), pg_temp.uid('fred@freelance.dev'), 800, 'INR', date '2026-12-01');
select public.work_set_time_rate(pg_temp.id('nordavo'), pg_temp.uid('fred@freelance.dev'), 1000, 'INR', date '2026-12-15');
select pg_temp.fails($$select public.work_set_time_rate(pg_temp.id('nordavo'), pg_temp.uid('fred@freelance.dev'), 10, 'USD', date '2026-12-01')$$, 'a currency other than EUR or INR');

-- The report: Fred 7 hours, 4 at 800 and 3 at 1000 = 6,200 INR. The team has no amount.
do $$
declare
  r jsonb := public.work_time_month_report(pg_temp.id('nordavo'), date '2026-12-10');
  fred jsonb;
  floris jsonb;
begin
  select p into fred from jsonb_array_elements(r -> 'people') p where p ->> 'user_id' = pg_temp.uid('fred@freelance.dev')::text;
  select p into floris from jsonb_array_elements(r -> 'people') p where p ->> 'user_id' = pg_temp.uid('floris@nordavo.nl')::text;
  if (fred ->> 'minutes')::int <> 420 or (fred ->> 'amount')::numeric <> 6200 or fred ->> 'currency' <> 'INR' then
    raise exception 'FAIL: Fred should have 420 minutes and 6200 INR, got %', fred;
  end if;
  if not (fred ->> 'has_rate')::boolean or (floris ->> 'has_rate')::boolean then
    raise exception 'FAIL: only Fred has a rate';
  end if;
  if (floris ->> 'amount')::numeric <> 0 or (floris ->> 'minutes')::int <> 150 then
    raise exception 'FAIL: Floris has hours and no amount, got %', floris;
  end if;
  if jsonb_array_length(r -> 'people') <> 3 then
    raise exception 'FAIL: three people logged time in December';
  end if;
end $$;

select public.work_approve_time_month(pg_temp.id('nordavo'), pg_temp.uid('fred@freelance.dev'), date '2026-12-31');
select pg_temp.fails($$select public.work_approve_time_month(pg_temp.id('nordavo'), pg_temp.uid('fred@freelance.dev'), date '2026-12-01')$$, 'approving twice');

-- Fred's December is locked now, also for the admin.
select pg_temp.act('fred@freelance.dev');
select pg_temp.fails($$select public.work_log_time(pg_temp.id('recruitment'), date '2026-12-21', 60, 'More')$$, 'logging in an approved month');
select pg_temp.fails($$select public.work_delete_time_entry(pg_temp.id('fr1'))$$, 'deleting in an approved month');
select pg_temp.fails($$select public.work_update_time_entry(pg_temp.id('fr2'), pg_temp.id('recruitment'), date '2026-12-20', 30, 'Less')$$, 'changing in an approved month');
-- Moving an entry from an open month into the approved one is refused too.
insert into ids values ('fr3', public.work_log_time(pg_temp.id('recruitment'), date '2025-11-28', 60, 'Old work'));
select pg_temp.fails($$select public.work_update_time_entry(pg_temp.id('fr3'), pg_temp.id('recruitment'), date '2026-12-05', 60, 'Old work')$$, 'moving into an approved month');
-- He sees his own approval and rate, nobody else's report.
do $$
declare r jsonb := public.work_time_month_report(pg_temp.id('nordavo'), date '2026-12-01');
begin
  if (select count(*) from public.work_time_approvals) <> 1 or (select count(*) from public.work_time_rates) <> 2 then
    raise exception 'FAIL: Fred should see his approval and his rates';
  end if;
  if jsonb_array_length(r -> 'people') <> 1 or (r ->> 'is_admin')::boolean then
    raise exception 'FAIL: Fred''s report should hold only himself';
  end if;
  if ((r -> 'people' -> 0 -> 'approval') ->> 'amount')::numeric <> 6200 then
    raise exception 'FAIL: the approval keeps the amount';
  end if;
end $$;

-- Floris, a member, does not see Fred's rate or approval.
select pg_temp.act('floris@nordavo.nl');
do $$ begin
  if (select count(*) from public.work_time_rates) <> 0 or (select count(*) from public.work_time_approvals) <> 0 then
    raise exception 'FAIL: a member should not see someone else''s rate or approval';
  end if;
end $$;

-- A rate change after the approval keeps the approved amount; reopening unlocks.
select pg_temp.act('julius@nordavo.nl');
select public.work_set_time_rate(pg_temp.id('nordavo'), pg_temp.uid('fred@freelance.dev'), 2000, 'INR', date '2026-12-15');
do $$ begin
  if (select amount from public.work_time_approvals where user_id = pg_temp.uid('fred@freelance.dev')) <> 6200 then
    raise exception 'FAIL: the approved amount should not change';
  end if;
end $$;
select public.work_reopen_time_month(pg_temp.id('nordavo'), pg_temp.uid('fred@freelance.dev'), date '2026-12-01');
select pg_temp.act('fred@freelance.dev');
select public.work_delete_time_entry(pg_temp.id('fr2'));

-- ---------------------------------------------------------------------------
-- The admin logs for a team member; the API sees what the token owner may see
-- ---------------------------------------------------------------------------

select pg_temp.act('julius@nordavo.nl');
insert into ids values ('for_mira', public.work_log_time(pg_temp.id('sales'), date '2026-12-04', 60, 'Logged for Mira', null, null, null,
  pg_temp.uid('mira@nordavo.nl')));
do $$ begin
  if (select user_id from public.work_time_entries where id = pg_temp.id('for_mira')) <> pg_temp.uid('mira@nordavo.nl') then
    raise exception 'FAIL: the entry should be Mira''s';
  end if;
end $$;
select pg_temp.fails($$select public.work_api_time_entries(pg_temp.uid('julius@nordavo.nl'), date '2026-01-01', date '2026-12-31')$$, 'the API function for a signed-in user');

reset role;
select set_config('request.jwt.claims', '{"role": "service_role"}', false);
set role service_role;
do $$ begin
  if (select count(*) from public.work_api_time_entries(pg_temp.uid('fred@freelance.dev'), date '2025-01-01', date '2026-12-31')) <> 2 then
    raise exception 'FAIL: the API should give Fred only his own entries';
  end if;
  if (select count(*) from public.work_api_time_entries(pg_temp.uid('julius@nordavo.nl'), date '2025-01-01', date '2026-12-31')) <> 6 then
    raise exception 'FAIL: the API should give the admin every entry';
  end if;
end $$;

-- An import with an external id runs once.
do $$
declare a uuid; b uuid;
begin
  a := public.work_log_time(pg_temp.id('sales'), date '2026-11-17', 180, 'Imported', null, null, null, null, 'clockify', 'abc', null, pg_temp.uid('julius@nordavo.nl'));
  b := public.work_log_time(pg_temp.id('sales'), date '2026-11-17', 180, 'Imported', null, null, null, null, 'clockify', 'abc', null, pg_temp.uid('julius@nordavo.nl'));
  if a <> b or (select count(*) from public.work_time_entries where external_id = 'abc') <> 1 then
    raise exception 'FAIL: the same external id should make one entry';
  end if;
end $$;

-- Imports from Clockify come over as they are: a block of 60 hours, no description.
do $$
declare a uuid; b uuid;
begin
  a := public.work_log_time(pg_temp.id('sales'), date '2026-11-09', 3600, 'Built the portal during the holiday', null, null, null, null, 'clockify', 'long', null, pg_temp.uid('julius@nordavo.nl'));
  if (select minutes from public.work_time_entries where id = a) <> 3600 then
    raise exception 'FAIL: an import may hold more than 24 hours';
  end if;
  b := public.work_log_time(pg_temp.id('sales'), date '2026-11-14', 30, '  ', null, null, null, null, 'clockify', 'empty', null, pg_temp.uid('julius@nordavo.nl'));
  if (select description from public.work_time_entries where id = b) <> '(no description)' then
    raise exception 'FAIL: an import without description gets a placeholder';
  end if;
end $$;
select pg_temp.fails($$select public.work_log_time(pg_temp.id('sales'), date '2026-11-10', 1500, 'Too long', null, null, null, null, null, null, null, pg_temp.uid('julius@nordavo.nl'))$$, 'more than 24 hours without an import');

-- ---------------------------------------------------------------------------
-- Hours without a project: they count for the workspace
-- ---------------------------------------------------------------------------

reset role;
select pg_temp.act('julius@nordavo.nl');
set role authenticated;
insert into ids values ('no_project', public.work_log_time(null, date '2026-12-07', 240, 'Sales block, calls and follow up', null, null, null, null, null, null, pg_temp.id('nordavo')));
do $$ begin
  if (select project_id from public.work_time_entries where id = pg_temp.id('no_project')) is not null then
    raise exception 'FAIL: the entry has no project';
  end if;
end $$;
select pg_temp.fails($$select public.work_log_time(null, date '2026-12-07', 60, 'Nowhere')$$, 'neither a project nor a workspace');
select pg_temp.fails($$select public.work_log_time(null, date '2026-12-07', 60, 'Task without project', pg_temp.id('sales_task'), null, null, null, null, null, pg_temp.id('nordavo'))$$, 'a task without its project');
select pg_temp.fails($$select public.work_log_time(null, date '2026-12-07', 60, 'Inbox', null, null, null, null, null, null, pg_temp.id('inbox'))$$, 'the inbox as workspace');
select pg_temp.fails($$select public.work_log_time(pg_temp.id('recruitment'), date '2026-12-07', 60, 'Mismatch', null, null, null, null, null, null, pg_temp.id('inbox'))$$, 'a project of another workspace');
-- Moving an entry to no project and back.
select public.work_update_time_entry(pg_temp.id('j2'), null, date '2026-12-02', 90, 'Called the list');
select public.work_update_time_entry(pg_temp.id('no_project'), pg_temp.id('sales'), date '2026-12-07', 240, 'Sales block');
-- The report has the no-project hours of December.
do $$
declare r jsonb := public.work_time_month_report(pg_temp.id('nordavo'), date '2026-12-01');
begin
  if not exists (
    select 1 from jsonb_array_elements(r -> 'people') p, jsonb_array_elements(p -> 'projects') pr
    where p ->> 'user_id' = pg_temp.uid('julius@nordavo.nl')::text and pr -> 'project_id' = 'null'::jsonb
  ) then
    raise exception 'FAIL: the report should hold hours without a project';
  end if;
end $$;

-- A freelancer may log in his workspace without a project too.
select pg_temp.act('fred@freelance.dev');
select public.work_log_time(null, date '2026-12-08', 60, 'Admin and invoicing', null, null, null, null, null, null, pg_temp.id('nordavo'));

reset role;
rollback;
