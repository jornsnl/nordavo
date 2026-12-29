-- Candidate import through Claude (feedback Julius, 29 December 2026).
--
-- The master Excels of the four roles (Agentic AI Engineer, Full Time
-- Automation, Freelance GTM, Freelance Backend) go into the portal through
-- the MCP. What they hold that the portal had no place for:
--
--   1. GitHub link and GitHub score on the candidate.
--   2. The overall rating of the final interview (Floris) with feedback.
--   3. Where a stored file came from: intro videos, CVs and assignments are
--      copied from the candidate's own Drive, GitHub or Airtable into the
--      private bucket, so a candidate can no longer delete them. The source
--      link is kept so the same file is not copied twice.
--
-- Freelance or fulltime and the hourly rate already live per application in
-- application_compensation (role_type, asked_hourly_inr).

-- ---------------------------------------------------------------------------
-- 1. GitHub on the candidate
-- ---------------------------------------------------------------------------

alter table public.candidates
  add column if not exists github_url text check (char_length(github_url) <= 500),
  add column if not exists github_score integer check (github_score between 0 and 100);

comment on column public.candidates.github_url is 'GitHub profile or main repository of the candidate.';
comment on column public.candidates.github_score is 'Score of the public GitHub work, 0 to 100 (a 7.5 out of 10 is 75).';

-- ---------------------------------------------------------------------------
-- 2. Overall rating of the final interview
-- ---------------------------------------------------------------------------

alter table public.application_assessments
  add column if not exists overall_score integer check (overall_score between 0 and 100),
  add column if not exists overall_feedback text check (char_length(overall_feedback) <= 5000),
  add column if not exists overall_by_name text check (char_length(overall_by_name) <= 200);

comment on column public.application_assessments.overall_score is 'Overall rating after the final interview, 0 to 100 (Floris 8.5 out of 10 is 85).';
comment on column public.application_assessments.overall_feedback is 'Feedback that goes with the overall rating.';
comment on column public.application_assessments.overall_by_name is 'Who gave the overall rating, by name.';

-- ---------------------------------------------------------------------------
-- 3. Source of a stored file
-- ---------------------------------------------------------------------------

alter table public.attachments
  add column if not exists source_url text check (char_length(source_url) <= 2000);

comment on column public.attachments.source_url is 'Link the file was copied from (Drive, GitHub, Airtable), so it is not copied twice.';

create index if not exists attachments_source_url_idx
  on public.attachments (entity_type, entity_id, source_url)
  where source_url is not null;
