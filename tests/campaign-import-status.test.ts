import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addRegisterResult, emptyRegisterTotals, registerSummary } from "@/lib/sales/campaign-import";

// Import from campaign data sets in sequence or cooled down instead of new
// (supabase/migrations/20261129010000_campaign_import_status.sql; the database
// rules are tested in supabase/tests/campaign_import_status.test.sql).

const migration = readFileSync("supabase/migrations/20261129010000_campaign_import_status.sql", "utf8");
const script = readFileSync("scripts/sql/2026-11-29-old-campaign-companies.sql", "utf8");

test("addRegisterResult adds the counts and the lead status changes", () => {
  const totals = emptyRegisterTotals();
  addRegisterResult(totals, {
    added: 3,
    updated: 1,
    unknown: ["x@y.nl"],
    refused: [{ company_id: "c", reason: "Already in A" }],
    refused_own_contact: [{ company_id: "d", reason: "Own contact" }],
    lead_status: { in_sequence: 2, cooled_down: 1 },
  });
  // An old database answer without the new fields still adds up.
  addRegisterResult(totals, { added: 1, updated: 0, unknown: [], refused: [] });
  addRegisterResult(totals, null);
  assert.deepEqual(totals, { added: 4, updated: 1, unknown: 1, refused: 1, refusedOwnContact: 1, inSequence: 2, cooledDown: 1 });
  assert.equal(
    registerSummary(totals),
    "4 added, 1 updated, 1 not found as a contact, 1 already in another running campaign, 1 own contacts skipped, 2 companies now in sequence, 1 companies cooled down",
  );
  assert.equal(registerSummary(emptyRegisterTotals()), "0 added, 0 updated");
});

test("the migration cools down only new or ready companies and changes no data", () => {
  assert.match(migration, /create or replace function public\.sales_campaign_cooled_down/);
  assert.match(migration, /lead_status in \('new', 'ready'\)\s+and not own_contact\s+and \(pipeline_stage is null or pipeline_stage in \('lost', 'parked'\)\)/);
  // A reply (member or activity) is never cooled down.
  assert.match(migration, /m\.status = 'replied' or m\.replied_at is not null/);
  assert.match(migration, /a\.type = 'reply' or a\.outcome in \('reply_positief', 'reply_neutraal', 'reply_negatief'\)/);
  // A paused campaign still runs.
  assert.match(migration, /v_campaign\.status in \('active', 'paused'\)/);
  // A member of a finished campaign is finished, before the other triggers.
  assert.match(migration, /create trigger campaign_members_finished_campaign before insert or update of status/);
  assert.ok("campaign_members_finished_campaign" < "campaign_members_one_running");
  assert.ok("campaign_members_finished_campaign" < "campaign_members_own_contact");
  // An own contact is refused, not an error for the whole call.
  assert.match(migration, /sqlerrm not like 'Own contact:%'/);
  assert.match(migration, /'lead_status', jsonb_build_object\('in_sequence', v_in_sequence, 'cooled_down', v_cooled_down\)/);
  // No data changes in the migration.
  const code = migration.replace(/--.*$/gm, "");
  assert.doesNotMatch(code, /drop table|drop column|truncate|delete from/i);
  for (const statement of code.split(/\$\$[\s\S]*?\$\$/)) {
    assert.doesNotMatch(statement, /\bupdate public\.|insert into public\./i);
  }
});

test("the cleanup script reads first, changes data in one transaction and logs through the portal functions", () => {
  const update = script.indexOf("begin;");
  assert.ok(update > 0);
  const readOnly = script.slice(0, update).replace(/--.*$/gm, "");
  assert.doesNotMatch(readOnly, /\b(update|insert|delete)\b/i);
  for (const count of ["still_new", "new_in_running_campaign", "new_only_in_finished_campaigns", "new_without_campaign_record", "in_sequence_without_campaign_record", "running_but_other_bucket"]) {
    assert.match(readOnly, new RegExp(`as ${count}\\b`));
  }
  assert.match(script, /date '2026-11-14'/);
  assert.match(script, /set_config\('sales\.source', 'system', true\)/);
  for (const fn of ["sales_mark_in_sequence", "sales_set_bucket", "sales_campaign_cooled_down", "sales_route_ended"]) {
    assert.match(script, new RegExp(`public\\.${fn}\\(`));
  }
  // Never a direct lead status write: the functions keep the rules and the log.
  assert.doesNotMatch(script, /set lead_status/i);
  assert.match(script, /commit;/);
  assert.match(script, /Open question/);
});
