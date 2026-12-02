import { test } from "node:test";
import assert from "node:assert/strict";
import {
  callBackAction,
  comparePipelineRows,
  defaultFollowUp,
  dueGroup,
  endOfWeek,
  followUpProblem,
  followUpRule,
  isCloseToMoney,
  isWorkStage,
  nextWorkday,
} from "@/lib/sales/pipeline-work";
import { buildSheetRows, groupSheetRows, matchesSheetFilter, sheetFiltersFor, type SheetCompany, type SheetContact } from "@/lib/sales/call-sheet";

// Working through the pipeline from the call sheet (feedback Julius, december
// 2026): groups by when the next action is due, close to money first, and a
// next action after every call.

// Wednesday 2 December 2026.
const TODAY = "2026-12-02";

test("the week runs Monday to Sunday", () => {
  assert.equal(endOfWeek("2026-12-02"), "2026-12-06");
  assert.equal(endOfWeek("2026-12-06"), "2026-12-06");
  assert.equal(endOfWeek("2026-11-30"), "2026-12-06");
});

test("the next working day skips the weekend", () => {
  assert.equal(nextWorkday("2026-12-02"), "2026-12-03");
  assert.equal(nextWorkday("2026-12-04"), "2026-12-07");
  assert.equal(nextWorkday("2026-12-05"), "2026-12-07");
});

test("a next action date falls in overdue, today, this week, later or none", () => {
  assert.equal(dueGroup("2026-12-01", TODAY), "overdue");
  assert.equal(dueGroup("2026-12-02", TODAY), "today");
  assert.equal(dueGroup("2026-12-02T15:00:00Z", TODAY), "today");
  assert.equal(dueGroup("2026-12-06", TODAY), "this_week");
  assert.equal(dueGroup("2026-12-07", TODAY), "later");
  assert.equal(dueGroup(null, TODAY), "none");
});

test("close to money and the stages worked on the sheet", () => {
  assert.equal(isCloseToMoney("profiles_sent"), true);
  assert.equal(isCloseToMoney("interested"), false);
  assert.equal(isWorkStage("meeting_held"), true);
  for (const stage of ["won", "lost", "parked", null]) assert.equal(isWorkStage(stage), false);
});

test("the sheet order: group first, then close to money, then the date, then the furthest stage", () => {
  const rows = [
    { company: "Later", nextActionDate: "2026-12-20", stage: "candidate_interviews" },
    { company: "None", nextActionDate: null, stage: "agreed_paid" },
    { company: "Today cold", nextActionDate: "2026-12-02", stage: "contact" },
    { company: "Today money", nextActionDate: "2026-12-02", stage: "profiles_sent" },
    { company: "Overdue", nextActionDate: "2026-11-20", stage: "contact" },
    { company: "Today interested", nextActionDate: "2026-12-02", stage: "interested" },
  ];
  rows.sort((a, b) => comparePipelineRows(a, b, TODAY));
  assert.deepEqual(
    rows.map((r) => r.company),
    ["Overdue", "Today money", "Today interested", "Today cold", "Later", "None"],
  );
});

test("which outcomes ask for the next action of the company", () => {
  assert.equal(followUpRule("no_answer"), "required");
  assert.equal(followUpRule("wrong_number"), "required");
  assert.equal(followUpRule("reached_not_interested"), "required");
  assert.equal(followUpRule("reached_interested"), "own");
  assert.equal(followUpRule("call_back"), "derived");
  assert.equal(followUpRule("meeting_planned"), "none");
  assert.equal(followUpRule("do_not_contact"), "none");
});

test("No answer suggests calling again the next working day", () => {
  assert.deepEqual(defaultFollowUp("no_answer", "2026-12-04"), { nextAction: "Call again", nextActionDate: "2026-12-07" });
  assert.deepEqual(defaultFollowUp("referred", TODAY), {});
});

test("a pipeline call needs a next action with a date of today or later, unless it is lost or won", () => {
  assert.equal(followUpProblem("no_answer", {}, null, TODAY), "Write the next action for this company.");
  assert.equal(followUpProblem("no_answer", { nextAction: "Call again" }, null, TODAY), "Pick the date of the next action.");
  assert.equal(followUpProblem("no_answer", { nextAction: "Call again", nextActionDate: "2026-12-01" }, null, TODAY), "Pick a date of today or later.");
  assert.equal(followUpProblem("no_answer", { nextAction: "Call again", nextActionDate: TODAY }, null, TODAY), null);
  // Lost needs the note as its reason, and no next action.
  assert.match(followUpProblem("reached_not_interested", { stage: "lost" }, "", TODAY) ?? "", /lost reason/);
  assert.equal(followUpProblem("reached_not_interested", { stage: "lost" }, "Hired in house", TODAY), null);
  assert.equal(followUpProblem("referred", { stage: "won" }, null, TODAY), null);
  // Call back and Reached: interested set the next action themselves.
  assert.equal(followUpProblem("call_back", {}, null, TODAY), null);
  assert.equal(followUpProblem("reached_interested", {}, null, TODAY), null);
});

test("a call back becomes the next action of the company", () => {
  assert.equal(callBackAction("Pieter", "14:00", null), "Call back Pieter at 14:00");
  assert.equal(callBackAction("Pieter", null, "Eva"), "Call back Eva");
});

const company = (id: string, extra: Partial<SheetCompany> = {}): SheetCompany => ({
  id,
  name: id.toUpperCase(),
  openingLine: null,
  redFlags: [],
  generalPhone: null,
  website: null,
  linkedinUrl: null,
  ...extra,
});

const contact = (id: string, companyId: string): SheetContact => ({
  id,
  company_id: companyId,
  full_name: id,
  title: null,
  phone: "06 1",
  email: null,
  linkedin_url: null,
  status: "new",
  attempts: 0,
  last_attempt_at: null,
  callback_at: null,
});

test("the Pipeline sheet filters on the next action, close to money and open vacancies", () => {
  const companies = [
    company("a", { nextActionDate: "2026-11-30", pipelineStage: "interested" }),
    company("b", { nextActionDate: TODAY, pipelineStage: "profiles_sent" }),
    company("c", { nextActionDate: "2026-12-05", pipelineStage: "contact" }),
    company("d", { nextActionDate: null, pipelineStage: "contact" }),
  ];
  const rows = groupSheetRows(
    buildSheetRows(
      ["a", "b", "c", "d"].map((id) => contact(`${id}1`, id)),
      new Map(companies.map((c) => [c.id, c])),
      new Map([["c", [{ title: "Python developer", url: null, since: "2026-11-01" }]]]),
      new Set(["a1", "b1", "c1", "d1"]),
      Date.parse("2026-12-02T12:00:00Z"),
    ),
  );
  const pick = (filter: Parameters<typeof matchesSheetFilter>[1]) => rows.filter((r) => matchesSheetFilter(r, filter, TODAY)).map((r) => r.companyId);
  assert.deepEqual(pick("overdue"), ["a"]);
  assert.deepEqual(pick("due_today"), ["b"]);
  assert.deepEqual(pick("this_week"), ["a", "b", "c"]);
  assert.deepEqual(pick("close_to_money"), ["b"]);
  assert.deepEqual(pick("has_vacancies"), ["c"]);
  assert.equal(rows[1].stage, "profiles_sent");
  assert.deepEqual(
    sheetFiltersFor("pipeline").map((f) => f.value),
    ["all", "overdue", "due_today", "this_week", "close_to_money", "has_vacancies", "callable"],
  );
  assert.deepEqual(
    sheetFiltersFor("list").map((f) => f.value),
    ["all", "callable", "callback_today", "no_answer", "interested"],
  );
});
