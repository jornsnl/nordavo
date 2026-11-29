-- NO GO companies out of Incoming by themselves (ticket Julius, 29 november
-- 2026, "NO GO bedrijven automatisch uit Incoming").
--
-- Until now the ICP verdict and the bucket were two steps: set_icp_verdict
-- NO_GO did not move a company, a separate triage_leads to no_go did. When
-- that step failed (the run of 23 November) NO GO companies stayed in
-- Incoming. Now the database does it on every entry point (set_icp_verdict,
-- update_companies, the lead page, an insert with a verdict):
--
--   1. A NO_GO verdict sets lead status no_go and moves the company to bucket
--      no_go with bucket_reason "ICP NO GO: <reason>", through
--      sales_set_bucket, so the move is in Activities. The old flow is left
--      like sales_triage() does: a caller gives the contacts back, waiting
--      campaign members stop.
--   2. A verdict that leaves NO_GO (GO, or emptied) moves a company in bucket
--      no_go back to incoming; GO makes the lead status ready again (as
--      before, 20261126000000_leadregels.sql). A company that is no go for
--      another reason (nee_geen_interesse, nu_niet from the call screen) stays.
--   3. Exceptions, in both directions: an own contact, a company in the
--      pipeline (a stage other than lost) and do not contact. Their bucket
--      stays; do not contact keeps its lead status.
--
-- What Incoming shows (GO without destination, a separate tab for no verdict
-- yet) is in the portal: src/lib/sales/triage.ts. The one time move of the
-- companies that are NO_GO today is not in this migration: see
-- scripts/sql/2026-11-29-no-go-cleanup.sql. No data changes here.

-- ---------------------------------------------------------------------------
-- 1. Which companies the verdict moves
-- ---------------------------------------------------------------------------

-- Own contact, in the pipeline or do not contact: the verdict leaves the bucket alone.
create or replace function public.sales_icp_bucket_exempt(p_company public.companies)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_company.own_contact, false)
    or (p_company.pipeline_stage is not null and p_company.pipeline_stage <> 'lost')
    or p_company.lead_status = 'do_not_contact';
$$;

revoke execute on function public.sales_icp_bucket_exempt(public.companies) from public, anon, authenticated;
grant execute on function public.sales_icp_bucket_exempt(public.companies) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Lead status: NO_GO is no go
-- ---------------------------------------------------------------------------

-- The ICP verdict moves the lead status. GO is ready and empty is new, only
-- while the company was only judged (new, ready, no go). NO_GO is no go from
-- any status, except do not contact, and an own contact or a company in the
-- pipeline that is being approached (they keep their status as before).
-- A NO_GO or empty verdict has no segment. (The exception is written out here,
-- not through sales_icp_bucket_exempt: this trigger runs as the person.)
create or replace function public.companies_icp_lead_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.icp_decision = 'NO_GO' and new.lead_status in ('new', 'ready') then
      new.lead_status := 'no_go';
    end if;
    if new.icp_decision is distinct from 'GO' then
      new.segment := null;
    end if;
    return new;
  end if;

  if new.icp_decision is distinct from old.icp_decision then
    if new.icp_decision = 'NO_GO' and new.lead_status <> 'do_not_contact'
       and (new.lead_status in ('new', 'ready', 'no_go')
            or not (new.own_contact or (new.pipeline_stage is not null and new.pipeline_stage <> 'lost'))) then
      new.lead_status := 'no_go';
    elsif new.lead_status = old.lead_status and new.lead_status in ('new', 'ready', 'no_go') then
      new.lead_status := case new.icp_decision
        when 'GO' then 'ready'
        when 'NO_GO' then 'no_go'
        else 'new'
      end;
    end if;
    if new.icp_decision is distinct from 'GO' then
      new.segment := null;
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.companies_icp_lead_status() from public, anon, authenticated;

-- Also on insert now (a company added with a verdict). Runs before
-- companies_lead_rules and companies_track_stage (alphabetical), so the date
-- to approach again and the timestamp follow.
drop trigger if exists companies_icp_lead_status on public.companies;
create trigger companies_icp_lead_status before insert or update of icp_decision on public.companies
  for each row execute function public.companies_icp_lead_status();

-- ---------------------------------------------------------------------------
-- 3. Bucket: NO_GO to no go, out of NO_GO back to incoming
-- ---------------------------------------------------------------------------

-- Moves one NO_GO company to bucket no_go, logged in Activities through
-- sales_set_bucket (actor and source from earlier in the transaction). The old
-- flow ends like in sales_triage(): a caller gives the contacts back, waiting
-- campaign members stop (after the bucket moved, so the campaign does not make
-- the company free first). Returns false when nothing moved. Internal: the
-- trigger below and the cleanup script call it.
create or replace function public.sales_icp_no_go_bucket(p_company uuid, p_note text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company public.companies;
begin
  select * into v_company from public.companies where id = p_company;
  if v_company.id is null or v_company.icp_decision is distinct from 'NO_GO'
     or v_company.bucket = 'no_go' or public.sales_icp_bucket_exempt(v_company) then
    return false;
  end if;

  perform public.sales_set_bucket(
    v_company.id, 'no_go', null,
    left(coalesce('ICP NO GO: ' || nullif(btrim(v_company.icp_reason), ''), 'ICP NO GO'), 2000),
    p_note => coalesce(p_note, 'ICP NO GO')
  );

  if v_company.bucket = 'call' and v_company.bucket_caller_id is not null then
    update public.contacts set assigned_caller_id = null, assigned_until = null
    where company_id = v_company.id and assigned_caller_id = v_company.bucket_caller_id;
  end if;
  if v_company.bucket in ('mail_campaign', 'linkedin_campaign') then
    update public.campaign_members set status = 'stopped'
    where company_id = v_company.id and status = 'queued'
      and (v_company.bucket_campaign_id is null or campaign_id = v_company.bucket_campaign_id);
  end if;
  return true;
end;
$$;

revoke execute on function public.sales_icp_no_go_bucket(uuid, text) from public, anon, authenticated;
grant execute on function public.sales_icp_no_go_bucket(uuid, text) to service_role;

create or replace function public.companies_icp_bucket()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.icp_decision is not distinct from old.icp_decision then
    return null;
  end if;
  if new.icp_decision = 'NO_GO' then
    perform public.sales_icp_no_go_bucket(new.id, 'ICP NO GO');
  elsif tg_op = 'UPDATE' and old.icp_decision = 'NO_GO' and new.bucket = 'no_go'
        and not public.sales_icp_bucket_exempt(new)
        -- No go for another reason (a call outcome: no interest, not now) stays.
        and new.lead_status not in ('no_go', 'nee_geen_interesse', 'nu_niet') then
    perform public.sales_set_bucket(new.id, 'incoming',
      p_note => case when new.icp_decision = 'GO' then 'ICP GO: back to incoming' else 'ICP verdict emptied: back to incoming' end);
  end if;
  return null;
end;
$$;

revoke execute on function public.companies_icp_bucket() from public, anon, authenticated;

-- On every real change of the verdict, also one set by another trigger (rule 9,
-- companies_normalize: a client contact risk is NO_GO), so no "update of".
drop trigger if exists companies_icp_bucket on public.companies;
create trigger companies_icp_bucket after update on public.companies
  for each row when (old.icp_decision is distinct from new.icp_decision)
  execute function public.companies_icp_bucket();

drop trigger if exists companies_icp_bucket_insert on public.companies;
create trigger companies_icp_bucket_insert after insert on public.companies
  for each row when (new.icp_decision = 'NO_GO')
  execute function public.companies_icp_bucket();
