-- Content: every author of a workspace has the rights of its owner
-- (Julius, 14 December 2026).
--
-- A workspace can have more than one member with the role 'author' (Sabine is
-- an author in the workspace of Julius). Until now some rights were tied to
-- being the author_id of a post or an idea. From here on every author of the
-- workspace may do what the owner may:
--
--   1. approve every post of the workspace (admin approval required still
--      applies: then only an admin approves);
--   2. edit an approved post without it falling back, like the post's own
--      author always could;
--   3. accept and reject suggestions on every post of the workspace
--      (owns_post);
--   4. see every idea of the workspace, private ones too, and change, link
--      and unlink them.
--
-- Media, series, sources, results, comments, Drive folders and the workspace
-- settings already went by the role 'author', not by author_id or owner_id;
-- they need no change. What stays for admins only: changing the owner, the
-- address and archiving a workspace, admin approval required and members.
-- Reviewers and viewers keep exactly the rights they had.

-- ---------------------------------------------------------------------------
-- 1. Suggestions: every author of the workspace decides (was: the post's author)
-- ---------------------------------------------------------------------------

create or replace function content_private.owns_post(p_post uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select content_private.role_in(p.workspace_id, p_user) in ('admin', 'author')
    from public.content_posts p where p.id = p_post
  ), false);
$$;

-- ---------------------------------------------------------------------------
-- 2. Ideas: every author sees and changes every idea of the workspace
-- ---------------------------------------------------------------------------

create or replace function content_private.can_view_idea(p_idea uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
      when content_private.role_in(i.workspace_id, p_user) in ('admin', 'author', 'reviewer') then true
      when content_private.role_in(i.workspace_id, p_user) is null then false
      when i.author_id = p_user then true
      else not i.is_private
    end
    from public.content_ideas i where i.id = p_idea
  ), false);
$$;

drop policy "Content ideas are visible to who may see them" on public.content_ideas;
create policy "Content ideas are visible to who may see them"
  on public.content_ideas for select to authenticated
  using (
    public.content_my_role(workspace_id) in ('admin', 'author', 'reviewer')
    or (author_id = (select auth.uid()) and public.content_my_role(workspace_id) is not null)
    or (not is_private and public.content_my_role(workspace_id) = 'viewer')
  );

drop policy "Content ideas are changed by their author or the reviewer" on public.content_ideas;
create policy "Content ideas are changed by the authors or the reviewer"
  on public.content_ideas for update to authenticated
  using (author_id = (select auth.uid()) or public.content_my_role(workspace_id) in ('admin', 'author', 'reviewer'))
  with check (public.content_my_role(workspace_id) in ('admin', 'author', 'reviewer'));

drop policy "Idea links are made by the idea's author or the reviewer" on public.content_idea_posts;
create policy "Idea links are made by the authors or the reviewer"
  on public.content_idea_posts for insert to authenticated
  with check (
    exists (select 1 from public.content_ideas i where i.id = idea_id
            and (i.author_id = (select auth.uid()) or public.content_my_role(i.workspace_id) in ('admin', 'author', 'reviewer')))
    and exists (select 1 from public.content_posts p join public.content_ideas i on i.workspace_id = p.workspace_id
                where p.id = post_id and i.id = idea_id and public.content_my_role(p.workspace_id) in ('admin', 'author', 'reviewer'))
  );

-- The reviewer keeps the rule she had here (the idea's author or an admin).
drop policy "Idea links are removed by the idea's author" on public.content_idea_posts;
create policy "Idea links are removed by the authors"
  on public.content_idea_posts for delete to authenticated
  using (exists (select 1 from public.content_ideas i where i.id = idea_id
                 and (i.author_id = (select auth.uid()) or public.content_my_role(i.workspace_id) in ('admin', 'author'))));

-- ---------------------------------------------------------------------------
-- 3. Posts: every author approves, and edits an approved post like its author
-- ---------------------------------------------------------------------------
--
-- Same as 20261121010000, with two changes (marked "20261214"):
--   * "Only the author can approve this post" is gone: an author of the
--     workspace approves any post in it (admin approval required still holds);
--   * an author of the workspace editing an approved text keeps the approval,
--     as the post's own author always did.
create or replace function content_private.before_post_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := content_private.current_actor();
  v_role text;
  v_text_changed boolean;
  v_forced boolean := false;
  v_target record;
  v_ws record;
  v_can_approve boolean;
  v_published_at timestamptz := new.published_at;
begin
  v_role := case when v_actor is null then 'system' else content_private.role_in(old.workspace_id, v_actor) end;
  if v_role is null or v_role = 'viewer' then
    raise exception 'You cannot change this post' using errcode = '42501';
  end if;
  if v_role = 'reviewer' and old.submitted_at is null and old.created_by is distinct from v_actor then
    raise exception 'You cannot change this post' using errcode = '42501';
  end if;

  if new.workspace_id <> old.workspace_id then
    raise exception 'A post cannot move to another workspace';
  end if;
  if new.author_id is distinct from old.author_id and v_role not in ('admin', 'system') then
    raise exception 'Only an admin can change the author';
  end if;
  select * into v_ws from public.content_workspaces where id = old.workspace_id;
  -- The reviewer may polish an approved post without a new approval, unless
  -- an admin has to approve. Anyone else but an author still sends it back.
  v_can_approve := v_role = 'system' or (v_role = 'reviewer' and not v_ws.admin_approval_required);

  -- Bookkeeping columns follow the status, never the client.
  new.submitted_at := old.submitted_at;
  new.approved_at := old.approved_at;
  new.approved_by := old.approved_by;
  new.scheduled_at := old.scheduled_at;
  new.published_at := old.published_at;
  new.measured_at := old.measured_at;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  if v_role <> 'system' then
    new.version := old.version;
  end if;
  if new.archived_at is distinct from old.archived_at then
    new.archived_at := case when new.archived_at is null then null else coalesce(old.archived_at, now()) end;
    new.archived_by := case when new.archived_at is null then null else v_actor end;
  else
    new.archived_by := old.archived_by;
  end if;

  v_text_changed := (new.title, new.hook, new.body, new.closing_question, new.first_comment)
    is distinct from (old.title, old.hook, old.body, old.closing_question, old.first_comment);

  if v_text_changed then
    new.version := old.version + 1;
    -- Someone who could not approve it edits an approved text: back for approval.
    -- 20261214: every author of the workspace counts as the post's author here.
    if v_role not in ('system', 'author') and v_actor is distinct from old.author_id and not v_can_approve
       and old.status in ('approved', 'scheduled') and new.status = old.status then
      new.status := 'changes_requested';
      v_forced := true;
    end if;
  end if;

  if new.status is distinct from old.status then
    select * into v_target from public.content_statuses s
    where s.workspace_id = old.workspace_id and s.key = new.status;
    if not found or v_target.archived_at is not null then
      raise exception 'Unknown status %', new.status;
    end if;

    if not v_forced and v_role not in ('admin', 'system') then
      if not (v_role = any (v_target.allowed_roles)) then
        raise exception 'You cannot set a post to %', v_target.label using errcode = '42501';
      end if;
      if new.status not in ('parked', 'rejected') and not exists (
        select 1 from public.content_workflow_transitions t
        where t.workspace_id = old.workspace_id and t.from_status = old.status and t.to_status = new.status
      ) then
        raise exception 'A post cannot go from % to %',
          coalesce((select label from public.content_statuses where workspace_id = old.workspace_id and key = old.status), old.status),
          v_target.label;
      end if;
    end if;

    if new.status = 'approved' then
      -- 20261214: no longer "Only the author can approve this post".
      if v_ws.admin_approval_required and v_role not in ('admin', 'system') then
        raise exception 'Posts in this workspace need approval from an admin' using errcode = '42501';
      end if;
      new.approved_at := now();
      new.approved_by := v_actor;
    elsif new.status in ('draft', 'in_review', 'changes_requested') then
      new.approved_at := null;
      new.approved_by := null;
    end if;

    if new.status = 'in_review' then
      new.submitted_at := coalesce(old.submitted_at, now());
    end if;

    if new.status = 'scheduled' then
      if new.approved_at is null then
        raise exception 'A post needs approval before it can be scheduled';
      end if;
      if new.planned_date is null or new.time_slot is null then
        raise exception 'Pick a date and a time slot before scheduling';
      end if;
      if content_private.format_needs_media(old.workspace_id, new.format)
         and not exists (select 1 from public.content_post_media pm where pm.post_id = old.id) then
        raise exception 'This format needs media: choose it before scheduling';
      end if;
      new.scheduled_at := now();
    end if;

    if new.status = 'published' then
      if new.approved_at is null then
        raise exception 'A post needs approval before it can go live';
      end if;
      if new.linkedin_url is null then
        raise exception 'Paste the LinkedIn URL to mark the post as published';
      end if;
      new.published_at := coalesce(
        case when v_published_at is distinct from old.published_at and v_published_at <= now() then v_published_at end,
        old.published_at,
        now()
      );
    end if;

    if new.status = 'measured' then
      if new.published_at is null then
        raise exception 'Only published posts can be measured';
      end if;
      if not exists (select 1 from public.content_results r where r.post_id = old.id and r.measured_after = '7d') then
        raise exception 'Fill in the 7 day results first';
      end if;
      new.measured_at := now();
    end if;
  elsif v_published_at is distinct from old.published_at and old.published_at is not null
        and v_published_at is not null and v_published_at <= now() then
    -- Correcting when a live post went out.
    new.published_at := v_published_at;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Privileges (create or replace keeps them; stated again to be sure)
-- ---------------------------------------------------------------------------

revoke execute on function content_private.owns_post(uuid, uuid) from public, anon, authenticated;
revoke execute on function content_private.can_view_idea(uuid, uuid) from public, anon, authenticated;
revoke execute on function content_private.before_post_update() from public, anon, authenticated;
grant execute on function content_private.owns_post(uuid, uuid) to service_role;
grant execute on function content_private.can_view_idea(uuid, uuid) to service_role;
grant execute on function content_private.before_post_update() to service_role;
