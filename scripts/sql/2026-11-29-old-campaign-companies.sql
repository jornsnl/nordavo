-- One time cleanup: companies from old Instantly and Seleqt campaigns that came
-- in on 14 November 2026 as lead status new (ticket "Bedrijven uit oude
-- campagnes kwamen binnen op new").
--
-- They were added with upsert_companies, source apify (the only source that
-- tool takes), so source alone does not say "from a campaign". On 27 November
-- most were set to in_sequence by hand, without a campaign member or a
-- campaign bucket. This script puts each company where it is, with the rule of
-- supabase/migrations/20261129010000_campaign_import_status.sql (run that
-- migration first):
--   * still in a running campaign (active or paused): in_sequence, bucket
--     mail_campaign or linkedin_campaign with bucket_campaign_id;
--   * only in campaigns that ended, without a reply: cooled_down
--     (recontact_from today + 7), bucket free when it was incoming;
--   * never touched: do_not_contact, no_go, nee_geen_interesse, nu_niet, own
--     contacts, the pipeline, and companies that replied.
-- Companies without any campaign member are left alone and only listed
-- (part 3): open question, see the end.
--
-- Part 1 and 3 only read. Part 2 changes data: run it once, in the SQL editor
-- of Supabase, as one transaction. Every change is logged in Activities
-- (field lead_status or bucket, source system) through the same functions the
-- portal uses (sales_mark_in_sequence, sales_campaign_cooled_down,
-- sales_route_ended, sales_set_bucket).

-- ===========================================================================
-- Part 1. Read only: where the 14 November companies are
-- ===========================================================================

-- The batch: created on 14 November (Amsterdam), from apify, instantly or seleqt.
-- Check the sources and lists first; narrow the batch on source_list if needed.
select source, source_list, count(*) as companies
from public.companies
where (created_at at time zone 'Europe/Amsterdam')::date = date '2026-11-14'
  and (source in ('apify', 'instantly', 'seleqt') or sources && array['apify', 'instantly', 'seleqt'])
group by 1, 2
order by 3 desc;

with batch as (
  select co.* from public.companies co
  where (co.created_at at time zone 'Europe/Amsterdam')::date = date '2026-11-14'
    and (co.source in ('apify', 'instantly', 'seleqt') or co.sources && array['apify', 'instantly', 'seleqt'])
),
place as (
  select b.id, b.lead_status, b.bucket, b.own_contact, b.pipeline_stage,
    exists (select 1 from public.campaign_members m join public.campaigns c on c.id = m.campaign_id
            where m.company_id = b.id and m.status in ('queued', 'active') and c.status in ('active', 'paused')) as in_running,
    exists (select 1 from public.campaign_members m join public.campaigns c on c.id = m.campaign_id
            where m.company_id = b.id and (m.status in ('finished', 'stopped', 'bounced', 'unsubscribed') or c.status = 'finished')) as in_finished,
    exists (select 1 from public.campaign_members m where m.company_id = b.id) as has_member,
    exists (select 1 from public.campaign_members m where m.company_id = b.id and (m.status = 'replied' or m.replied_at is not null))
      or exists (select 1 from public.activities a where a.company_id = b.id
                 and (a.type = 'reply' or a.outcome in ('reply_positief', 'reply_neutraal', 'reply_negatief'))) as replied
  from batch b
)
select
  count(*) as batch_total,
  count(*) filter (where lead_status = 'new') as still_new,
  count(*) filter (where lead_status = 'new' and in_running) as new_in_running_campaign,
  count(*) filter (where lead_status = 'new' and not in_running and in_finished) as new_only_in_finished_campaigns,
  count(*) filter (where lead_status = 'new' and not has_member) as new_without_campaign_record,
  count(*) filter (where lead_status = 'in_sequence') as in_sequence,
  count(*) filter (where lead_status = 'in_sequence' and in_running) as in_sequence_in_running_campaign,
  count(*) filter (where lead_status = 'in_sequence' and not in_running and in_finished) as in_sequence_only_in_finished_campaigns,
  count(*) filter (where lead_status = 'in_sequence' and not has_member) as in_sequence_without_campaign_record,
  count(*) filter (where in_running and bucket not in ('mail_campaign', 'linkedin_campaign')) as running_but_other_bucket,
  count(*) filter (where bucket in ('mail_campaign', 'linkedin_campaign') and not in_running) as campaign_bucket_but_not_running,
  count(*) filter (where lead_status = 'in_sequence' and bucket in ('incoming', 'free')) as in_sequence_with_bucket_incoming_or_free,
  count(*) filter (where replied) as replied,
  count(*) filter (where own_contact) as own_contact,
  count(*) filter (where pipeline_stage is not null and pipeline_stage not in ('lost', 'parked')) as in_pipeline
from place;

-- Lead status against bucket for the batch.
select co.lead_status, co.bucket, count(*) as companies
from public.companies co
where (co.created_at at time zone 'Europe/Amsterdam')::date = date '2026-11-14'
  and (co.source in ('apify', 'instantly', 'seleqt') or co.sources && array['apify', 'instantly', 'seleqt'])
group by 1, 2
order by 1, 2;

-- ===========================================================================
-- Part 2. The update (changes data, run once)
-- ===========================================================================

begin;

select set_config('sales.source', 'system', true);
-- Optional: the person shown in Activities (a profile id), else empty.
select set_config('sales.actor', '', true);

do $$
declare
  v_row record;
  v_in_sequence integer := 0;
  v_bucket integer := 0;
  v_members integer := 0;
  v_cooled integer := 0;
begin
  create temporary table cleanup_batch on commit drop as
  select co.id from public.companies co
  where (co.created_at at time zone 'Europe/Amsterdam')::date = date '2026-11-14'
    and (co.source in ('apify', 'instantly', 'seleqt') or co.sources && array['apify', 'instantly', 'seleqt']);

  -- a. A running member in a finished campaign is finished (the triggers cool
  --    the company down or free it, as the portal does).
  update public.campaign_members m set status = 'finished'
  from public.campaigns c
  where c.id = m.campaign_id and c.status = 'finished' and m.status in ('queued', 'active')
    and m.company_id in (select id from cleanup_batch);
  get diagnostics v_members = row_count;

  -- b. Still in a running campaign: in sequence and the campaign bucket.
  for v_row in
    select distinct on (co.id) co.id, co.bucket, co.bucket_campaign_id, co.own_contact, c.id as campaign_id, c.name, c.channel
    from public.companies co
    join public.campaign_members m on m.company_id = co.id and m.status in ('queued', 'active')
    join public.campaigns c on c.id = m.campaign_id and c.status in ('active', 'paused')
    where co.id in (select id from cleanup_batch)
    order by co.id, m.added_at desc
  loop
    if public.sales_mark_in_sequence(v_row.id) then
      v_in_sequence := v_in_sequence + 1;
    end if;
    if not v_row.own_contact and v_row.bucket not in ('pipeline', 'no_go', 'parked')
       and public.sales_set_bucket(v_row.id,
         case v_row.channel when 'linkedin' then 'linkedin_campaign' else 'mail_campaign' end,
         null, null, null, null, v_row.campaign_id, 'Campaign: ' || v_row.name) then
      v_bucket := v_bucket + 1;
    end if;
  end loop;

  -- c. Only in campaigns that ended, without a reply: cooled down.
  for v_row in
    select co.id, co.lead_status from public.companies co
    where co.id in (select id from cleanup_batch)
      and co.lead_status in ('new', 'ready', 'in_sequence')
      and not co.own_contact
      and exists (select 1 from public.campaign_members m join public.campaigns c on c.id = m.campaign_id
                  where m.company_id = co.id and (m.status in ('finished', 'stopped', 'bounced', 'unsubscribed') or c.status = 'finished'))
      and not exists (select 1 from public.campaign_members m where m.company_id = co.id and (m.status = 'replied' or m.replied_at is not null))
      and not exists (select 1 from public.activities a where a.company_id = co.id
                      and (a.type = 'reply' or a.outcome in ('reply_positief', 'reply_neutraal', 'reply_negatief')))
  loop
    if v_row.lead_status = 'in_sequence' then
      -- Nothing runs any more (sales_route_ended checks campaigns and sequences).
      if public.sales_route_ended(v_row.id) then
        v_cooled := v_cooled + 1;
        perform public.sales_set_bucket(v_row.id, 'free', p_note => 'Campaign ended without a reply')
        from public.companies where id = v_row.id and bucket in ('incoming', 'mail_campaign', 'linkedin_campaign');
      end if;
    elsif public.sales_campaign_cooled_down(v_row.id) then
      v_cooled := v_cooled + 1;
    end if;
  end loop;

  raise notice 'Members of finished campaigns finished (their company cooled down by the trigger): %, in sequence: %, campaign bucket: %, cooled down here: %',
    v_members, v_in_sequence, v_bucket, v_cooled;
end;
$$;

-- Check part 1 again here (same transaction) before you commit.
commit;

-- ===========================================================================
-- Part 3. Read only: the companies without any campaign link
-- ===========================================================================

-- Not changed by part 2. They came in with the 14 November batch but have no
-- campaign member, so the portal does not know in which campaign they were.
-- To find them in Instantly or Seleqt: by mail address of a contact
-- (search_campaigns_by_contact in Instantly, export_campaign_leads in Seleqt),
-- else by LinkedIn link or domain.
select co.id, co.name, co.domain, co.source, co.source_list, co.lead_status, co.bucket,
  (select string_agg(c.email, ', ') from public.contacts c where c.company_id = co.id and c.email is not null) as emails,
  (select count(*) from public.contacts c where c.company_id = co.id and c.linkedin_url is not null) as contacts_with_linkedin
from public.companies co
where (co.created_at at time zone 'Europe/Amsterdam')::date = date '2026-11-14'
  and (co.source in ('apify', 'instantly', 'seleqt') or co.sources && array['apify', 'instantly', 'seleqt'])
  and not exists (select 1 from public.campaign_members m where m.company_id = co.id)
order by co.lead_status, co.name;

-- Open question: what should happen with these? Options: (1) register them in
-- their campaign with register_campaign_members once they are found there
-- (the status then follows by itself); (2) if they were set to in_sequence by
-- hand on 27 November and are not in a running campaign, set them to
-- cooled_down; (3) leave them as they are.
