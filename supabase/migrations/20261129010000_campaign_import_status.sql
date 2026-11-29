-- Companies from old campaigns came in on new (ticket "Bedrijven uit oude
-- campagnes kwamen binnen op new", 29 November 2026).
--
-- On 14 November about 2,136 companies from Instantly and Seleqt campaigns
-- were added with upsert_companies (source apify, the only source that tool
-- takes) and start as lead status new. Registering them in their campaign
-- did not always move them on:
--   * a member registered as finished (or stopped, bounced, unsubscribed),
--     or in a finished campaign, left a new or ready company on new or ready:
--     sales_route_ended only cools down from in_sequence;
--   * a member registered as active in a finished campaign stayed running
--     there for good;
--   * a member in a paused campaign did not make the company in_sequence;
--   * an own contact in the list made the whole call fail.
--
-- From now on every import from campaign data (register_campaign_members,
-- the Seleqt or CSV import on the campaign page, the Instantly fallback job)
-- puts the company where it is:
--   * still in a running campaign (active or paused): lead status
--     in_sequence, bucket mail_campaign or linkedin_campaign with
--     bucket_campaign_id, and a campaign member (as before);
--   * in the campaign but it ended without a reply: cooled_down, with
--     recontact_from today + 7 (leadregels deel 6), bucket free when it was
--     still incoming.
-- Never touched: do_not_contact, no_go, nee_geen_interesse, nu_niet, an own
-- contact, a company in the pipeline, and a company that replied.
--
-- No data changes here: the one time cleanup of the 14 November companies is
-- scripts/sql/2026-11-29-old-campaign-companies.sql.

-- ---------------------------------------------------------------------------
-- 1. Cooled down after a campaign that ended without a reply
-- ---------------------------------------------------------------------------

/**
 * A company that was in a campaign that ended without a reply, and that was
 * still new or ready: cooled down (recontact_from from companies_lead_rules).
 * Nothing when something still runs, the company replied, is an own contact
 * or is in the pipeline. An incoming bucket becomes free.
 */
create or replace function public.sales_campaign_cooled_down(p_company uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bucket text;
begin
  if exists (
    select 1 from public.campaign_members m join public.campaigns c on c.id = m.campaign_id
    where m.company_id = p_company and m.status in ('queued', 'active') and c.status in ('active', 'paused')
  ) or exists (
    select 1 from public.sequence_enrollments e where e.company_id = p_company and e.status in ('active', 'paused')
  ) then
    return false;
  end if;
  if exists (
    select 1 from public.campaign_members m
    where m.company_id = p_company and (m.status = 'replied' or m.replied_at is not null)
  ) or exists (
    select 1 from public.activities a
    where a.company_id = p_company
      and (a.type = 'reply' or a.outcome in ('reply_positief', 'reply_neutraal', 'reply_negatief'))
  ) then
    return false;
  end if;

  update public.companies set lead_status = 'cooled_down'
  where id = p_company
    and lead_status in ('new', 'ready')
    and not own_contact
    and (pipeline_stage is null or pipeline_stage in ('lost', 'parked'))
  returning bucket into v_bucket;
  if not found then
    return false;
  end if;
  if v_bucket = 'incoming' then
    perform public.sales_set_bucket(p_company, 'free', p_note => 'Campaign ended without a reply');
  end if;
  return true;
end;
$$;

revoke execute on function public.sales_campaign_cooled_down(uuid) from public, anon, authenticated;
grant execute on function public.sales_campaign_cooled_down(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 2. A member of a finished campaign is finished
-- ---------------------------------------------------------------------------

-- Runs before the other before triggers (names sort: finished < one_running
-- < own_contact), so a lead in an old campaign is never refused as running.
create or replace function public.campaign_members_finished_campaign()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('queued', 'active')
     and exists (select 1 from public.campaigns c where c.id = new.campaign_id and c.status = 'finished') then
    new.status := 'finished';
  end if;
  return new;
end;
$$;

revoke execute on function public.campaign_members_finished_campaign() from public, anon, authenticated;

drop trigger if exists campaign_members_finished_campaign on public.campaign_members;
create trigger campaign_members_finished_campaign before insert or update of status on public.campaign_members
  for each row execute function public.campaign_members_finished_campaign();

-- ---------------------------------------------------------------------------
-- 3. The lead status follows the member
-- ---------------------------------------------------------------------------

-- As in 20261126000000_leadregels.sql, plus: a paused campaign also runs, and
-- a member that comes in as ended (an import of an old campaign) or that was
-- active and ends cools a new or ready company down. A queued member that
-- stops was never sent and changes nothing.
create or replace function public.campaign_members_after_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company public.companies;
  v_campaign public.campaigns;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return null;
  end if;
  select * into v_campaign from public.campaigns where id = new.campaign_id;
  if new.status in ('queued', 'active') and v_campaign.status in ('active', 'paused') then
    perform public.sales_mark_in_sequence(new.company_id);
  end if;
  if new.status in ('finished', 'stopped', 'bounced', 'unsubscribed') and new.replied_at is null then
    select * into v_company from public.companies where id = new.company_id;
    if v_company.bucket in ('mail_campaign', 'linkedin_campaign')
       and (v_company.bucket_campaign_id is null or v_company.bucket_campaign_id = new.campaign_id)
       and public.sales_running_campaign(new.company_id) is null then
      perform public.sales_set_bucket(new.company_id, 'free', p_note => 'Campaign ended without a reply');
    end if;
    perform public.sales_route_ended(new.company_id);
    if tg_op = 'INSERT' or old.status = 'active' then
      perform public.sales_campaign_cooled_down(new.company_id);
    end if;
  end if;
  return null;
end;
$$;

revoke execute on function public.campaign_members_after_change() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. register_campaign_members
-- ---------------------------------------------------------------------------

-- As in 20261123400000_sales_triage_occupancy.sql, plus:
--   * a member of a finished campaign is registered as finished;
--   * an own contact is refused (refused_own_contact) instead of failing the
--     whole call, and its bucket is never moved;
--   * the result counts the companies whose lead status changed
--     (lead_status: { in_sequence, cooled_down }).
create or replace function public.sales_register_campaign_members(
  p_campaign uuid,
  p_members jsonb,
  p_force boolean default false,
  p_source text default 'claude',
  p_actor uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.sales_actor(p_actor, p_source);
  v_campaign public.campaigns;
  v_item jsonb;
  v_contact uuid;
  v_company uuid;
  v_status text;
  v_before text;
  v_after text;
  v_existing public.campaign_members;
  v_added integer := 0;
  v_updated integer := 0;
  v_in_sequence integer := 0;
  v_cooled_down integer := 0;
  v_unknown jsonb := '[]';
  v_refused jsonb := '[]';
  v_refused_own jsonb := '[]';
  v_other text;
begin
  if public.caller_id_for(v_uid) is not null then
    raise exception 'Callers cannot change campaigns' using errcode = '42501';
  end if;
  select * into v_campaign from public.campaigns where id = p_campaign;
  if v_campaign.id is null then
    raise exception 'Campaign not found';
  end if;
  if p_members is null or jsonb_typeof(p_members) <> 'array' then
    raise exception 'Members must be a list';
  end if;
  if jsonb_array_length(p_members) > 1000 then
    raise exception 'At most 1000 members at once';
  end if;
  if p_force then
    perform set_config('sales.allow_double', 'on', true);
  end if;

  for v_item in select * from jsonb_array_elements(p_members) loop
    v_contact := nullif(v_item ->> 'contact_id', '')::uuid;
    v_company := nullif(v_item ->> 'company_id', '')::uuid;
    if v_contact is null and nullif(btrim(v_item ->> 'email'), '') is not null then
      select id, company_id into v_contact, v_company from public.contacts
      where lower(email) = lower(btrim(v_item ->> 'email'))
      order by created_at limit 1;
    end if;
    if v_contact is not null and v_company is null then
      select company_id into v_company from public.contacts where id = v_contact;
    end if;
    select lead_status into v_before from public.companies where id = v_company;
    if v_company is null or not found then
      v_unknown := v_unknown || jsonb_build_array(coalesce(v_item ->> 'email', v_item ->> 'contact_id', v_item ->> 'company_id', '?'));
      continue;
    end if;
    v_status := coalesce(nullif(v_item ->> 'status', ''), case when v_item ? 'replied_at' then 'replied' else 'active' end);
    if v_status not in ('queued', 'active', 'replied', 'finished', 'stopped', 'bounced', 'unsubscribed') then
      v_status := 'active';
    end if;
    -- A finished campaign runs nobody any more.
    if v_campaign.status = 'finished' and v_status in ('queued', 'active') then
      v_status := 'finished';
    end if;

    select * into v_existing from public.campaign_members
    where campaign_id = p_campaign
      and ((v_contact is not null and contact_id = v_contact) or (v_contact is null and contact_id is null and company_id = v_company))
    limit 1;

    if v_existing.id is null and v_contact is not null then
      -- A queued membership without contact for the same company is the same lead.
      select * into v_existing from public.campaign_members
      where campaign_id = p_campaign and company_id = v_company and contact_id is null
      limit 1;
    end if;

    begin
      if v_existing.id is null then
        insert into public.campaign_members (campaign_id, company_id, contact_id, status, replied_at, reply_outcome, external_id, source, added_by)
        values (
          p_campaign, v_company, v_contact, v_status,
          nullif(v_item ->> 'replied_at', '')::timestamptz,
          nullif(v_item ->> 'reply_outcome', ''),
          nullif(v_item ->> 'external_id', ''),
          case when p_source in ('handmatig', 'claude', 'instantly', 'seleqt', 'import', 'system') then p_source else 'claude' end,
          v_uid
        );
        v_added := v_added + 1;
      else
        update public.campaign_members
        set status = case when status = 'replied' and v_status in ('active', 'queued') then status else v_status end,
            contact_id = coalesce(contact_id, v_contact),
            replied_at = coalesce(nullif(v_item ->> 'replied_at', '')::timestamptz, replied_at),
            reply_outcome = coalesce(nullif(v_item ->> 'reply_outcome', ''), reply_outcome),
            external_id = coalesce(nullif(v_item ->> 'external_id', ''), external_id)
        where id = v_existing.id;
        v_updated := v_updated + 1;
      end if;
    exception
      when exclusion_violation then
        v_other := public.sales_running_campaign(v_company, p_campaign);
        v_refused := v_refused || jsonb_build_object('company_id', v_company, 'reason', 'Already in ' || coalesce(v_other, 'another campaign'));
        v_existing := null;
        continue;
      when raise_exception then
        if sqlerrm not like 'Own contact:%' then
          raise;
        end if;
        v_refused_own := v_refused_own || jsonb_build_object('company_id', v_company, 'reason', sqlerrm);
        v_existing := null;
        continue;
    end;
    v_existing := null;

    -- The bucket follows a running membership (unless the lead is warm, out or our own contact).
    if v_status in ('queued', 'active') then
      perform public.sales_set_bucket(v_company,
        case v_campaign.channel when 'linkedin' then 'linkedin_campaign' else 'mail_campaign' end,
        null, null, null, null, p_campaign, 'Campaign: ' || v_campaign.name)
      from public.companies where id = v_company and bucket not in ('pipeline', 'no_go', 'parked') and not own_contact;
    end if;

    select lead_status into v_after from public.companies where id = v_company;
    if v_after is distinct from v_before then
      if v_after = 'in_sequence' then
        v_in_sequence := v_in_sequence + 1;
      elsif v_after = 'cooled_down' then
        v_cooled_down := v_cooled_down + 1;
      end if;
    end if;
  end loop;

  update public.campaigns set synced_at = now() where id = p_campaign;
  return jsonb_build_object(
    'added', v_added,
    'updated', v_updated,
    'unknown', v_unknown,
    'refused', v_refused,
    'refused_own_contact', v_refused_own,
    'lead_status', jsonb_build_object('in_sequence', v_in_sequence, 'cooled_down', v_cooled_down)
  );
end;
$$;

revoke execute on function public.sales_register_campaign_members(uuid, jsonb, boolean, text, uuid) from public, anon;
grant execute on function public.sales_register_campaign_members(uuid, jsonb, boolean, text, uuid) to authenticated, service_role;
