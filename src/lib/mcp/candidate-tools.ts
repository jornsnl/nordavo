import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CandidateOrigin, CandidateSource, TablesInsert, TablesUpdate } from "@/lib/database.types";
import { fail, idSchema, ok, recordUrl, type McpDb, type McpToolContext } from "@/lib/mcp/shared";
import { hasRecruitment } from "@/lib/mcp/recruitment-ai-tools";
import { copyCandidateFile } from "@/lib/recruitment/file-copy";
import { SENIORITY_VALUES, parseNoticePeriod } from "@/lib/recruitment/candidate-fields";
import { FLOW_STAGES } from "@/lib/recruitment/pipeline";
import { CandidateIndex, cleanEmail, cleanLinkedin, cleanPhone, dedupeKeys } from "@/lib/screening/candidate-csv";
import { addToPipeline, findExistingCandidates } from "@/lib/screening/import";
import { findNameMatches } from "@/lib/screening/duplicates";
import { nameKey } from "@/lib/recruitment/candidate-fields";

/**
 * Candidate import through Claude (feedback Julius, 29 December 2026): the
 * master Excels of the recruitment team go into the portal through the MCP,
 * nothing by hand. Candidates are created or updated (matched on email,
 * phone and LinkedIn), vacancies are created, candidates go into a pipeline
 * in the right stage with their scores, and videos, CVs and assignments are
 * copied out of the candidate's own Drive or GitHub into the portal.
 *
 * Mails: a stage or the shortlist can trigger the Working Style Profile
 * invitation (docs/working-style-profile.md). Vacancies made here have it
 * off; add_to_vacancy refuses a vacancy that has it on unless the user asked
 * for invitations (allow_invitations).
 */

export const CANDIDATE_WRITE_TOOLS = ["add_to_vacancy", "create_vacancy", "save_assessment", "save_candidate_file", "update_vacancy", "upsert_candidates"] as const;

const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const sourceValues = ["linkedin", "naukri", "manatal", "indeed", "monster", "instagram", "referral", "website", "headhunted", "other"] as const satisfies readonly CandidateSource[];
const originValues = ["applied", "headhunted"] as const satisfies readonly CandidateOrigin[];
const stageValues = [...FLOW_STAGES, "parked", "rejected"] as const;

const httpsUrl = z.string().trim().max(500).regex(/^https?:\/\//i, "Use a full link that starts with https://");
const list = (max: number) => z.array(z.string().trim().min(1).max(200)).max(max);
/** A score as people give it, 0 to 10 (decimals allowed); stored as 0 to 100. */
const score10 = z.number().min(0).max(10);
const toHundred = (value: number | undefined) => (value === undefined ? undefined : Math.round(value * 10));

const candidateFields = {
  full_name: z.string().trim().min(2).max(200).optional().describe("Full name. Required for a new candidate."),
  email: z.string().trim().max(320).optional(),
  phone: z.string().trim().max(50).optional().describe("Any format; +91 and spaces are fine. Numbers in scientific notation (9.18E+11) are broken: leave them out."),
  linkedin_url: httpsUrl.optional(),
  github_url: httpsUrl.optional().describe("GitHub profile or main repository."),
  github_score: score10.optional().describe("GitHub score out of 10 (7.5 is stored as 75)."),
  location: z.string().trim().max(120).optional().describe("City, e.g. Bengaluru."),
  current_title: z.string().trim().max(200).optional(),
  current_company: z.string().trim().max(200).optional(),
  years_experience: z.number().min(0).max(60).optional().describe("Years of experience; rounded to whole years."),
  skills: list(100).optional(),
  employers: list(50).optional(),
  summary: z.string().trim().max(5000).optional().describe("Short profile text, e.g. the background and Floris's view."),
  seniority: z.enum(SENIORITY_VALUES).optional(),
  english_level: z.string().trim().max(100).optional().describe("E.g. 'Good (9/10)'."),
  availability: z.string().trim().max(200).optional().describe("E.g. 'Within 1 week' or 'From 2026-09-22'."),
  notice_period: z.string().trim().max(200).optional().describe("E.g. 'Immediate', '30 days', '60 days'."),
  willing_to_relocate: z.boolean().optional().describe("Willing to relocate (to Bangalore)."),
  current_ctc_inr_year: z.number().min(0).max(1_000_000_000).optional().describe("Current CTC in INR per YEAR. Convert: 12 LPA is 1200000; a monthly 45000 is 540000."),
  expected_ctc_inr_year: z.number().min(0).max(1_000_000_000).optional().describe("Expected CTC in INR per YEAR."),
  video_url: httpsUrl.optional().describe("Link to the intro video. To keep a copy in the portal, also call save_candidate_file."),
  profile_consent: z.boolean().optional().describe("May an anonymous profile be shared with clients."),
  source: z.enum(sourceValues).optional().describe("Channel: linkedin, naukri, manatal, referral, website, other ..."),
  origin: z.enum(originValues).optional().describe("applied (came in by themselves) or headhunted."),
};

type CandidateFields = { [K in keyof typeof candidateFields]?: z.infer<(typeof candidateFields)[K]> };

/** The candidate columns for these input fields (only what was given). */
export function candidateColumns(input: CandidateFields): TablesUpdate<"candidates"> {
  const row: TablesUpdate<"candidates"> = {};
  if (input.full_name !== undefined) row.full_name = input.full_name;
  if (input.email !== undefined) row.email = cleanEmail(input.email);
  if (input.phone !== undefined) row.phone = cleanPhone(input.phone);
  if (input.linkedin_url !== undefined) row.linkedin_url = cleanLinkedin(input.linkedin_url) ?? input.linkedin_url;
  if (input.github_url !== undefined) row.github_url = input.github_url;
  if (input.github_score !== undefined) row.github_score = toHundred(input.github_score);
  if (input.location !== undefined) row.location = input.location;
  if (input.current_title !== undefined) row.current_title = input.current_title;
  if (input.current_company !== undefined) row.current_company = input.current_company;
  if (input.years_experience !== undefined) row.years_experience = Math.round(input.years_experience);
  if (input.skills !== undefined) row.skills = uniqueList(input.skills);
  if (input.employers !== undefined) row.employers = uniqueList(input.employers);
  if (input.summary !== undefined) row.summary = input.summary;
  if (input.seniority !== undefined) row.seniority = input.seniority;
  if (input.english_level !== undefined) row.english_level = input.english_level;
  if (input.availability !== undefined) row.availability = input.availability;
  if (input.notice_period !== undefined) row.notice_period = parseNoticePeriod(input.notice_period) ?? input.notice_period;
  if (input.willing_to_relocate !== undefined) row.willing_to_relocate = input.willing_to_relocate;
  if (input.current_ctc_inr_year !== undefined) row.current_ctc_inr_year = input.current_ctc_inr_year;
  if (input.expected_ctc_inr_year !== undefined) row.expected_ctc_inr_year = input.expected_ctc_inr_year;
  if (input.video_url !== undefined) row.video_url = input.video_url;
  if (input.profile_consent !== undefined) row.profile_consent = input.profile_consent;
  if (input.source !== undefined) row.source = input.source;
  if (input.origin !== undefined) row.origin = input.origin;
  return row;
}

function uniqueList(items: string[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = item.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isEmpty(value: unknown) {
  return value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
}

/** Only the columns that are still empty on the existing candidate (never overwrite). */
export function onlyEmpty(existing: Record<string, unknown>, row: TablesUpdate<"candidates">): TablesUpdate<"candidates"> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (isEmpty(value)) continue;
    if (isEmpty(existing[key])) out[key] = value;
  }
  return out as TablesUpdate<"candidates">;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : "unknown error");

/** The application of this candidate on this vacancy. */
async function findApplication(db: McpDb, input: { application_id?: string; vacancy_id?: string; candidate_id?: string }) {
  let q = db.from("applications").select("id, vacancy_id, candidate_id, stage");
  if (input.application_id) q = q.eq("id", input.application_id);
  else if (input.vacancy_id && input.candidate_id) q = q.eq("vacancy_id", input.vacancy_id).eq("candidate_id", input.candidate_id);
  else return null;
  const { data } = await q.maybeSingle();
  return data;
}

export function registerCandidateTools(server: McpServer, ctx: McpToolContext) {
  if (!hasRecruitment(ctx) || ctx.access !== "write") return;
  const { db } = ctx;
  const url = (type: string, id: string) => recordUrl(ctx.siteUrl, type, id);

  // -------------------------------------------------------------------------
  server.registerTool(
    "upsert_candidates",
    {
      title: "Create or update candidates",
      description:
        "Create or update up to 50 candidates at once, as the token owner. Each one is matched to an existing candidate on candidate_id, or on email, phone or LinkedIn (normalised). A match is updated: by default only empty fields are filled; with overwrite true the given fields replace what is there. No match: a new candidate (full_name required). A new candidate whose name matches an existing one is still created, and the result lists the possible duplicates under name_matches: check them. Scores out of 10 (github_score) are stored out of 100. Pay is in INR per YEAR. Put candidates in a vacancy with add_to_vacancy; copy videos, CVs and assignments with save_candidate_file. Only call when the user asked for this import or change.",
      inputSchema: {
        candidates: z
          .array(z.object({ candidate_id: idSchema.optional().describe("Update this candidate."), ...candidateFields }))
          .min(1)
          .max(50),
        overwrite: z.boolean().default(false).describe("Replace existing values with the given ones. Default: only fill empty fields."),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    async ({ candidates, overwrite }) => {
      try {
        const rows = candidates.map((c) => ({ input: c, row: candidateColumns(c) }));
        const keys = rows.map(({ row }) => dedupeKeys({ email: row.email ?? null, phone: row.phone ?? null, linkedin_url: row.linkedin_url ?? null }));
        const found = await findExistingCandidates(db, keys);
        const index = new CandidateIndex(found);
        const byName = await findNameMatches(db, rows.map(({ row }) => row.full_name ?? null));

        const ids = new Set<string>(rows.flatMap(({ input }) => (input.candidate_id ? [input.candidate_id] : [])));
        for (let i = 0; i < rows.length; i += 1) {
          if (rows[i].input.candidate_id) continue;
          const hit = index.find(keys[i]);
          if (hit) ids.add(hit.id);
        }
        const { data: currentRows, error } = ids.size
          ? await db.from("candidates").select("*").in("id", [...ids])
          : { data: [], error: null };
        if (error) return fail(`Could not load the candidates: ${error.message}`);
        const current = new Map((currentRows ?? []).map((c) => [c.id, c as unknown as Record<string, unknown>]));

        const results: Record<string, unknown>[] = [];
        // Within one call, the second row with the same email points at the first.
        const createdKeys = new CandidateIndex();
        for (let i = 0; i < rows.length; i += 1) {
          const { input, row } = rows[i];
          const label = row.full_name ?? input.email ?? `row ${i + 1}`;
          const hitId = input.candidate_id ?? index.find(keys[i])?.id ?? createdKeys.find(keys[i])?.id ?? null;
          if (input.candidate_id && !current.has(input.candidate_id)) {
            results.push({ row: i + 1, name: label, outcome: "error", error: "candidate_id not found" });
            continue;
          }
          if (hitId) {
            const existing = current.get(hitId);
            const update: TablesUpdate<"candidates"> = overwrite || !existing ? { ...row } : onlyEmpty(existing, row);
            // The name is only replaced on purpose.
            if (!overwrite) delete update.full_name;
            if (Object.keys(update).length > 0) {
              const { error: updateError } = await db.from("candidates").update(update).eq("id", hitId);
              if (updateError) {
                results.push({ row: i + 1, name: label, outcome: "error", candidate_id: hitId, error: updateError.message });
                continue;
              }
            }
            results.push({
              row: i + 1,
              name: existing?.full_name ?? label,
              outcome: Object.keys(update).length > 0 ? "updated" : "unchanged",
              candidate_id: hitId,
              fields: Object.keys(update),
              url: url("candidate", hitId),
            });
            continue;
          }
          if (!row.full_name) {
            results.push({ row: i + 1, name: label, outcome: "error", error: "full_name is required for a new candidate" });
            continue;
          }
          const insert: TablesInsert<"candidates"> = { ...(row as TablesInsert<"candidates">), full_name: row.full_name, owner_id: ctx.userId };
          const { data: created, error: insertError } = await db.from("candidates").insert(insert).select("id").single();
          if (insertError || !created) {
            results.push({ row: i + 1, name: label, outcome: "error", error: insertError?.message ?? "not created" });
            continue;
          }
          createdKeys.add(created.id, keys[i]);
          const sameName = (byName.get(nameKey(row.full_name) ?? "") ?? []).map((m) => ({ id: m.id, name: m.full_name, email: m.email }));
          results.push({
            row: i + 1,
            name: row.full_name,
            outcome: "created",
            candidate_id: created.id,
            url: url("candidate", created.id),
            ...(sameName.length ? { name_matches: sameName } : {}),
          });
        }
        const count = (o: string) => results.filter((r) => r.outcome === o).length;
        return ok({ created: count("created"), updated: count("updated"), unchanged: count("unchanged"), errors: count("error"), results });
      } catch (error) {
        return fail(`The import failed: ${errorText(error)}`);
      }
    },
  );

  // -------------------------------------------------------------------------
  server.registerTool(
    "create_vacancy",
    {
      title: "Create a vacancy",
      description:
        "Create a vacancy, as the token owner. Without client_id it is a talent pool vacancy (no client yet, no three-week clock), e.g. 'Agentic AI Engineer (talent pool)'. The Working Style Profile is OFF unless send_wsp is true, so importing old candidates sends no mails. Check list_vacancies first so you do not make a second one. Only call when the user asked for it.",
      inputSchema: {
        title: z.string().trim().min(2).max(200),
        description: z.string().trim().max(20000).optional().describe("The job description."),
        stack: list(40).optional(),
        must_haves: list(40).optional(),
        nice_to_haves: list(40).optional(),
        seniority: z.enum(["medior", "senior", "lead"]).default("senior"),
        client_id: idSchema.optional().describe("Client of the vacancy. Leave out for the talent pool."),
        hours: z.number().int().min(1).max(60).optional().describe("Hours per week."),
        send_wsp: z.boolean().default(false).describe("Send the Working Style Profile invitation when a candidate reaches the trigger (shortlist)."),
      },
      annotations: WRITE,
    },
    async (input) => {
      const row = {
        title: input.title,
        description: input.description ?? null,
        stack: input.stack ?? [],
        must_haves: input.must_haves ?? [],
        nice_to_haves: input.nice_to_haves ?? [],
        seniority: input.seniority,
        client_id: input.client_id ?? null,
        is_talent_pool: !input.client_id,
        hours: input.hours ?? null,
        owner_id: ctx.userId,
        status: "open" as const,
        wsp_enabled: input.send_wsp,
      };
      const { data, error } = await db
        .from("vacancies")
        .insert(row as TablesInsert<"vacancies">)
        .select("id, title, is_talent_pool, status")
        .single();
      if (error || !data) return fail(`Could not create the vacancy: ${error?.message ?? "unknown error"}`);
      return ok({ created: { ...data, wsp_enabled: input.send_wsp }, url: url("vacancy", data.id) });
    },
  );

  // -------------------------------------------------------------------------
  server.registerTool(
    "update_vacancy",
    {
      title: "Update a vacancy",
      description:
        "Change a vacancy, as the token owner: title, description, stack, must haves, status (open, on_hold, filled, closed) and whether the Working Style Profile is sent (wsp_enabled). Only the given fields change. Only call when the user asked for it.",
      inputSchema: {
        id: idSchema,
        title: z.string().trim().min(2).max(200).optional(),
        description: z.string().trim().max(20000).optional(),
        stack: list(40).optional(),
        must_haves: list(40).optional(),
        nice_to_haves: list(40).optional(),
        status: z.enum(["open", "on_hold", "filled", "closed"]).optional(),
        wsp_enabled: z.boolean().optional(),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    async ({ id, ...fields }) => {
      const update: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(fields)) if (value !== undefined) update[key] = value;
      if (fields.status === "closed" || fields.status === "filled") update.closed_at = new Date().toISOString();
      if (Object.keys(update).length === 0) return fail("Nothing to change.");
      const { data, error } = await db
        .from("vacancies")
        .update(update as TablesUpdate<"vacancies">)
        .eq("id", id)
        .select("id, title, status")
        .maybeSingle();
      if (error) return fail(`Could not update the vacancy: ${error.message}`);
      if (!data) return fail("Vacancy not found.");
      return ok({ updated: data, fields: Object.keys(update), url: url("vacancy", data.id) });
    },
  );

  // -------------------------------------------------------------------------
  server.registerTool(
    "add_to_vacancy",
    {
      title: "Put candidates in a vacancy",
      description:
        "Put existing candidates (from upsert_candidates) in the pipeline of ONE vacancy, as the token owner, each in a stage (sourced, techstack_check, fill_out, video_review, technical_test, interview, matched, client_interview, final_screening, placed, parked, rejected), optionally on the shortlist, with freelance or fulltime and the hourly rate or CTC for this role. Candidates already on the vacancy are moved to the given stage. Map the tabs of a hiring sheet: Overall applicants = sourced, Airtable responses = video_review, Screening = interview, Assessment = technical_test, Floris round = final_screening, Shortlisted = final_screening with shortlisted true. MAILS: a vacancy with the Working Style Profile on (wsp_enabled) sends candidates an invitation at the shortlist; this tool refuses such a vacancy for anything past sourced unless allow_invitations is true, which you only set when the user explicitly wants the invitations sent. Only call when the user asked for it.",
      inputSchema: {
        vacancy_id: idSchema,
        candidates: z
          .array(
            z.object({
              candidate_id: idSchema,
              stage: z.enum(stageValues).default("sourced"),
              shortlisted: z.boolean().optional(),
              reason: z.string().trim().max(2000).optional().describe("Why, for parked or rejected."),
              role_type: z.enum(["fulltime", "freelance"]).optional(),
              hourly_rate_inr: z.number().min(0).max(1_000_000).optional().describe("Asked hourly rate in INR (freelance)."),
              current_ctc_inr_year: z.number().min(0).max(1_000_000_000).optional(),
              expected_ctc_inr_year: z.number().min(0).max(1_000_000_000).optional(),
            }),
          )
          .min(1)
          .max(200),
        source: z.enum(sourceValues).default("other").describe("Channel for new applications."),
        origin: z.enum(originValues).default("applied"),
        allow_invitations: z.boolean().default(false).describe("Allow Working Style Profile invitations on a vacancy that has them on."),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    async ({ vacancy_id, candidates, source, origin, allow_invitations }) => {
      try {
        const { data: vacancy, error: vacancyError } = await db.from("vacancies").select("*").eq("id", vacancy_id).maybeSingle();
        if (vacancyError) return fail(`Could not load the vacancy: ${vacancyError.message}`);
        if (!vacancy) return fail("Vacancy not found.");
        const wspOn = (vacancy as unknown as { wsp_enabled?: boolean }).wsp_enabled === true;
        const risky = candidates.some((c) => c.shortlisted || c.stage !== "sourced");
        if (wspOn && risky && !allow_invitations) {
          return fail(
            `The vacancy "${vacancy.title}" has the Working Style Profile on: candidates on the shortlist get an invitation mail. Turn it off first (update_vacancy wsp_enabled false) or, only if the user wants the mails, set allow_invitations true.`,
          );
        }

        const ids = [...new Set(candidates.map((c) => c.candidate_id))];
        const { data: known } = await db.from("candidates").select("id").in("id", ids);
        const knownIds = new Set((known ?? []).map((c) => c.id));
        const missing = ids.filter((id) => !knownIds.has(id));
        const wanted = candidates.filter((c) => knownIds.has(c.candidate_id));

        const { added, already } = await addToPipeline(db, { vacancyId: vacancy_id, source, origin }, wanted.map((c) => c.candidate_id));
        const { data: apps, error: appsError } = await db
          .from("applications")
          .select("id, candidate_id, stage, shortlisted_at")
          .eq("vacancy_id", vacancy_id)
          .in("candidate_id", wanted.map((c) => c.candidate_id));
        if (appsError) return fail(`Could not read the pipeline: ${appsError.message}`);
        const appOf = new Map((apps ?? []).map((a) => [a.candidate_id, a]));

        // Move per target stage, through the same function as the board (history, triggers).
        const moved: Record<string, number> = {};
        const groups = new Map<string, { stage: (typeof stageValues)[number]; ids: string[]; reason: string | null }>();
        for (const c of wanted) {
          const app = appOf.get(c.candidate_id);
          if (!app || app.stage === c.stage) continue;
          const key = `${c.stage}|${c.reason ?? ""}`;
          const group = groups.get(key) ?? { stage: c.stage, ids: [], reason: c.reason ?? null };
          group.ids.push(app.id);
          groups.set(key, group);
        }
        for (const group of groups.values()) {
          const stage = group.stage;
          const { data: count, error } = await db.rpc("move_applications_as", {
            p_actor: ctx.userId,
            p_application_ids: group.ids,
            p_stage: stage,
            p_reason: stage === "parked" || stage === "rejected" ? group.reason : null,
            p_park_until: null,
          });
          if (error) return fail(`Could not move to ${stage}: ${error.message}`);
          moved[stage] = (moved[stage] ?? 0) + (count ?? 0);
        }

        const shortlistOn = wanted.filter((c) => c.shortlisted === true && !appOf.get(c.candidate_id)?.shortlisted_at).map((c) => appOf.get(c.candidate_id)!.id);
        const shortlistOff = wanted.filter((c) => c.shortlisted === false && appOf.get(c.candidate_id)?.shortlisted_at).map((c) => appOf.get(c.candidate_id)!.id);
        if (shortlistOn.length) await db.from("applications").update({ shortlisted_at: new Date().toISOString() }).in("id", shortlistOn);
        if (shortlistOff.length) await db.from("applications").update({ shortlisted_at: null }).in("id", shortlistOff);

        const pay = wanted
          .filter((c) => c.role_type || c.hourly_rate_inr !== undefined || c.current_ctc_inr_year !== undefined || c.expected_ctc_inr_year !== undefined)
          .map((c) => {
            const app = appOf.get(c.candidate_id)!;
            const row: Record<string, unknown> = { application_id: app.id, candidate_id: c.candidate_id, vacancy_id };
            if (c.role_type) row.role_type = c.role_type;
            if (c.hourly_rate_inr !== undefined) row.asked_hourly_inr = c.hourly_rate_inr;
            if (c.current_ctc_inr_year !== undefined) row.current_ctc_inr_year = c.current_ctc_inr_year;
            if (c.expected_ctc_inr_year !== undefined) row.expected_ctc_inr_year = c.expected_ctc_inr_year;
            return row;
          });
        if (pay.length) {
          const { error } = await db.from("application_compensation").upsert(pay as never, { onConflict: "application_id" });
          if (error) return fail(`The candidates are in the vacancy, but the pay could not be saved: ${error.message}`);
        }

        return ok({
          vacancy: vacancy.title,
          added: added.size,
          already_on_vacancy: already.size,
          moved,
          shortlisted: shortlistOn.length,
          pay_saved: pay.length,
          not_found: missing,
          applications: wanted.map((c) => ({ candidate_id: c.candidate_id, application_id: appOf.get(c.candidate_id)?.id ?? null })),
          url: `${url("vacancy", vacancy_id)}/pipeline`,
        });
      } catch (error) {
        return fail(`Could not put the candidates in the vacancy: ${errorText(error)}`);
      }
    },
  );

  // -------------------------------------------------------------------------
  server.registerTool(
    "save_assessment",
    {
      title: "Save scores of an application",
      description:
        "Save the scores of one candidate on one vacancy (application_id, or vacancy_id plus candidate_id), as the token owner. All scores are out of 10 as the team gives them (8.5 is stored as 85): video_score (intro video, also sets the English score), communication_score (screening call), test_score (assignment or assessment; 21.8 out of 25 is 8.7), overall_score (final interview, e.g. Floris) with overall_feedback and overall_by_name. Notes go with each. Only the given fields change. CV scores go through save_cv_score. Only call when the user asked for it.",
      inputSchema: {
        application_id: idSchema.optional(),
        vacancy_id: idSchema.optional(),
        candidate_id: idSchema.optional(),
        video_score: score10.optional(),
        video_notes: z.string().trim().max(5000).optional(),
        communication_score: score10.optional().describe("Communication in the screening call, out of 10."),
        screening_notes: z.string().trim().max(5000).optional(),
        test_score: score10.optional().describe("Assignment or assessment score, out of 10."),
        test_notes: z.string().trim().max(5000).optional(),
        test_url: httpsUrl.optional().describe("Link to the assignment (the file itself: save_candidate_file)."),
        overall_score: score10.optional().describe("Overall rating after the final interview, out of 10."),
        overall_feedback: z.string().trim().max(5000).optional(),
        overall_by_name: z.string().trim().max(200).optional().describe("Who gave the overall rating, e.g. Floris."),
        assessment_notes: z.string().trim().max(5000).optional().describe("General notes on the card (points to check)."),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    async (input) => {
      const app = await findApplication(db, input);
      if (!app) return fail("Application not found. Give application_id, or vacancy_id and candidate_id of a candidate on that vacancy.");
      const now = new Date().toISOString();
      const appUpdate: TablesUpdate<"applications"> = {};
      if (input.video_score !== undefined) appUpdate.video_score = toHundred(input.video_score);
      if (input.video_notes !== undefined) appUpdate.video_notes = input.video_notes;
      if (input.assessment_notes !== undefined) appUpdate.assessment_notes = input.assessment_notes;
      if (Object.keys(appUpdate).length) {
        const { error } = await db.from("applications").update(appUpdate).eq("id", app.id);
        if (error) return fail(`Could not save the video score: ${error.message}`);
      }
      const assessment: Record<string, unknown> = { application_id: app.id, updated_by: ctx.userId };
      if (input.video_score !== undefined || input.video_notes !== undefined) {
        assessment.video_reviewed_by = ctx.userId;
        assessment.video_reviewed_at = now;
      }
      if (input.communication_score !== undefined) assessment.screening_communication_score = toHundred(input.communication_score);
      if (input.screening_notes !== undefined) assessment.screening_notes = input.screening_notes;
      if (input.communication_score !== undefined || input.screening_notes !== undefined) {
        assessment.screened_by = ctx.userId;
        assessment.screened_at = now;
      }
      if (input.test_score !== undefined) {
        assessment.test_score = toHundred(input.test_score);
        assessment.test_completed_at = now;
      }
      if (input.test_notes !== undefined) assessment.test_notes = input.test_notes;
      if (input.test_url !== undefined) assessment.test_url = input.test_url;
      if (input.overall_score !== undefined) assessment.overall_score = toHundred(input.overall_score);
      if (input.overall_feedback !== undefined) assessment.overall_feedback = input.overall_feedback;
      if (input.overall_by_name !== undefined) assessment.overall_by_name = input.overall_by_name;
      const changed = Object.keys(assessment).filter((k) => k !== "application_id" && k !== "updated_by");
      if (changed.length) {
        const { error } = await db.from("application_assessments").upsert(assessment as TablesInsert<"application_assessments">, { onConflict: "application_id" });
        if (error) return fail(`Could not save the scores: ${error.message}`);
      }
      if (!changed.length && !Object.keys(appUpdate).length) return fail("Nothing to save.");
      return ok({ application_id: app.id, saved: [...Object.keys(appUpdate), ...changed], url: `${url("vacancy", app.vacancy_id)}/pipeline` });
    },
  );

  // -------------------------------------------------------------------------
  server.registerTool(
    "save_candidate_file",
    {
      title: "Copy a candidate file into the portal",
      description:
        "Copy an intro video, CV or assignment from a link into the portal's own storage, so the candidate can no longer delete it. Works for Google Drive files (shared with 'Anyone with the link'), Google Docs, Sheets and Slides, GitHub repositories (stored as a zip), Airtable attachment download urls and Dropbox. Loom, YouTube, Veed, Google Vids, WeTransfer and Drive folders are refused with the reason: then the candidate has to send the file. kind: video (up to 200 MB, also mp3), cv (PDF/DOCX up to 20 MB; becomes the candidate's CV and is read into the CV text), assignment (up to 100 MB; give application_id or vacancy_id to file it on that application), other. The same link is not copied twice unless force is true. One file per call; a large video can take a minute. Only call when the user asked for it.",
      inputSchema: {
        candidate_id: idSchema,
        kind: z.enum(["video", "cv", "assignment", "other"]),
        url: z.string().trim().min(8).max(2000),
        application_id: idSchema.optional(),
        vacancy_id: idSchema.optional().describe("For an assignment: the vacancy, to find the application."),
        file_name: z.string().trim().max(150).optional().describe("Name to store the file under, e.g. 'Ashwin R Nair - intro video.mp4'."),
        force: z.boolean().default(false),
      },
      annotations: { ...WRITE, openWorldHint: true, idempotentHint: true },
    },
    async (input) => {
      const { data: candidate } = await db.from("candidates").select("id, full_name").eq("id", input.candidate_id).maybeSingle();
      if (!candidate) return fail("Candidate not found.");
      let applicationId: string | null = null;
      if (input.application_id || input.vacancy_id) {
        const app = await findApplication(db, { application_id: input.application_id, vacancy_id: input.vacancy_id, candidate_id: input.candidate_id });
        if (!app || app.candidate_id !== input.candidate_id) return fail("This candidate is not on that vacancy.");
        applicationId = app.id;
      }
      const result = await copyCandidateFile(db, {
        candidateId: input.candidate_id,
        applicationId,
        kind: input.kind,
        url: input.url,
        fileName: input.file_name,
        force: input.force,
        actorId: ctx.userId,
      });
      if (!result.ok) return fail(`${candidate.full_name}: ${result.reason}`);
      return ok({ candidate: candidate.full_name, kind: input.kind, ...result, url: url("candidate", candidate.id) });
    },
  );
}
