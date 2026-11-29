-- One time cleanup: NO GO companies out of Incoming (ticket Julius, 29
-- november 2026, "NO GO bedrijven automatisch uit Incoming").
--
-- Since supabase/migrations/20261129000000_no_go_bucket.sql a NO_GO verdict
-- moves a company to bucket no_go by itself. This script moves the companies
-- that were NO_GO before that (the run of 23 November and older): every
-- company with icp_decision NO_GO that is not in bucket no_go, except own
-- contacts, companies in the pipeline (a stage other than lost) and do not
-- contact. Same rules as the trigger: through public.sales_icp_no_go_bucket,
-- which moves the bucket with sales_set_bucket (one 'change' row in
-- Activities per company, source system), ends the old flow like triage does,
-- and their lead status goes to no_go (logged by sales_log_changes).
--
-- Companies without a verdict stay where they are, also when their lead
-- status is no_go: they show in Incoming under "To judge" until someone gives
-- a verdict. Section 3 (commented out) moves those too, if Julius wants that.
--
-- How to run (SQL editor or psql, as the database owner):
--   1. Apply the migration 20261129000000_no_go_bucket.sql first.
--   2. Run section 1 alone and check the numbers.
--   3. Run section 2 as a whole. It ends with a check that rolls everything
--      back when a company that should have moved did not.

-- ===========================================================================
-- 1. Counts (read only)
-- ===========================================================================

-- 1a. The totals.
select
  count(*) filter (where lead_status = 'no_go') as lead_status_no_go,
  count(*) filter (where icp_decision = 'NO_GO') as icp_no_go,
  count(*) filter (where bucket = 'no_go') as bucket_no_go,
  count(*) filter (where icp_decision = 'NO_GO' and bucket <> 'no_go') as no_go_outside_bucket,
  count(*) filter (where icp_decision = 'NO_GO' and bucket = 'incoming') as no_go_in_incoming,
  count(*) filter (where bucket = 'incoming') as incoming_total,
  count(*) filter (where bucket = 'incoming' and icp_decision = 'GO') as incoming_go,
  count(*) filter (where bucket = 'incoming' and icp_decision is null) as incoming_without_verdict,
  count(*) filter (where bucket = 'incoming' and lead_status = 'do_not_contact') as incoming_do_not_contact
from public.companies;

-- 1b. NO_GO outside bucket no_go: per bucket, how many move and how many are an exception.
select
  bucket,
  count(*) as no_go_outside_bucket,
  count(*) filter (where not public.sales_icp_bucket_exempt(c)) as will_move,
  count(*) filter (where own_contact) as exception_own_contact,
  count(*) filter (where pipeline_stage is not null and pipeline_stage <> 'lost') as exception_pipeline,
  count(*) filter (where lead_status = 'do_not_contact') as exception_do_not_contact
from public.companies c
where icp_decision = 'NO_GO' and bucket <> 'no_go'
group by rollup (bucket)
order by bucket nulls last;

-- 1c. The exceptions one by one (a company can be more than one).
select
  c.id, c.name, c.bucket, c.lead_status, c.pipeline_stage, c.own_contact, c.own_contact_reason
from public.companies c
where c.icp_decision = 'NO_GO' and c.bucket <> 'no_go' and public.sales_icp_bucket_exempt(c)
order by c.name;

-- 1d. NO_GO companies whose lead status goes to no_go (now another status, not do not contact).
select lead_status, count(*)
from public.companies c
where icp_decision = 'NO_GO' and lead_status not in ('no_go', 'do_not_contact')
  and (lead_status in ('new', 'ready') or not public.sales_icp_bucket_exempt(c))
group by lead_status
order by count(*) desc;

-- 1e. Lead status no_go without a NO_GO verdict: per verdict and bucket. These stay (see section 3).
select coalesce(icp_decision, 'no verdict') as icp_decision, bucket, count(*)
from public.companies
where lead_status = 'no_go' and icp_decision is distinct from 'NO_GO'
group by 1, 2
order by 1, 2;

-- 1f. Per source list: total, GO, NO GO, without verdict, and NO GO still to move.
select
  coalesce(nullif(btrim(source_list), ''), 'No list') as source_list,
  count(*) as total,
  count(*) filter (where icp_decision = 'GO') as go,
  count(*) filter (where icp_decision = 'NO_GO') as no_go,
  count(*) filter (where icp_decision is null) as without_verdict,
  count(*) filter (where icp_decision = 'NO_GO' and bucket <> 'no_go' and not public.sales_icp_bucket_exempt(c)) as no_go_to_move
from public.companies c
group by 1
order by no_go_to_move desc, 1;

-- ===========================================================================
-- 2. The move (run as a whole)
-- ===========================================================================

begin;

-- Activities get source system; no person as actor.
select set_config('sales.source', 'system', true);
select set_config('sales.actor', '', true);

-- 2a. Lead status no_go (the same rule as the trigger companies_icp_lead_status).
update public.companies c
set lead_status = 'no_go'
where c.icp_decision = 'NO_GO' and c.lead_status not in ('no_go', 'do_not_contact')
  and (c.lead_status in ('new', 'ready') or not public.sales_icp_bucket_exempt(c));

-- 2b. Bucket no_go, one company at a time through sales_set_bucket.
select count(*) filter (where public.sales_icp_no_go_bucket(c.id, 'ICP NO GO (cleanup 29 November 2026)')) as moved
from public.companies c
where c.icp_decision = 'NO_GO' and c.bucket <> 'no_go' and not public.sales_icp_bucket_exempt(c);

-- 2c. Check: nothing that should move is left. Otherwise everything rolls back.
do $$
declare
  v_left integer;
begin
  select count(*) into v_left from public.companies c
  where c.icp_decision = 'NO_GO' and c.bucket <> 'no_go' and not public.sales_icp_bucket_exempt(c);
  if v_left > 0 then
    raise exception '% NO_GO companies did not move; nothing is changed', v_left;
  end if;
end;
$$;

commit;

-- After: the same totals as 1a.
select
  count(*) filter (where lead_status = 'no_go') as lead_status_no_go,
  count(*) filter (where icp_decision = 'NO_GO') as icp_no_go,
  count(*) filter (where bucket = 'no_go') as bucket_no_go,
  count(*) filter (where icp_decision = 'NO_GO' and bucket <> 'no_go') as no_go_outside_bucket,
  count(*) filter (where bucket = 'incoming') as incoming_total
from public.companies;

-- ===========================================================================
-- 3. Optional, not run: lead status no_go without a verdict to bucket no_go
-- ===========================================================================
--
-- The ticket says companies without a verdict stay. Under the older rules
-- (sales_triage no_go, the bucket backfill of 20261123400000) lead status
-- no_go did mean bucket no_go, so these may be leftovers of a triage that
-- failed. Only when Julius asks for it: remove the comment marks and run.
--
-- begin;
-- select set_config('sales.source', 'system', true);
-- select set_config('sales.actor', '', true);
-- select count(*) filter (where public.sales_set_bucket(c.id, 'no_go', null,
--          coalesce(nullif(btrim(c.icp_reason), ''), 'No go'),
--          p_note => 'Lead status no go (cleanup 29 November 2026)')) as moved
-- from public.companies c
-- where c.lead_status = 'no_go' and c.icp_decision is null and c.bucket = 'incoming';
-- commit;
