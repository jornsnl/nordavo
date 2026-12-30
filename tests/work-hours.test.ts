import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  clockMinutes,
  dayLabel,
  decimalHours,
  formatMinutes,
  isDay,
  monthEnd,
  monthStart,
  parseClock,
  parseDuration,
  shiftMonth,
  toCsv,
  todayIn,
  weekDays,
  weekStart,
} from "@/lib/work/hours";

test("parseDuration reads what people type", () => {
  assert.equal(parseDuration("1,5"), 90);
  assert.equal(parseDuration("1.5"), 90);
  assert.equal(parseDuration("2"), 120);
  assert.equal(parseDuration("1:30"), 90);
  assert.equal(parseDuration("0:05"), 5);
  assert.equal(parseDuration("90m"), 90);
  assert.equal(parseDuration("45 min"), 45);
  assert.equal(parseDuration("2h"), 120);
  assert.equal(parseDuration("2u"), 120);
  assert.equal(parseDuration("1h30"), 90);
  assert.equal(parseDuration("1u30m"), 90);
  assert.equal(parseDuration("0,25"), 15);
});

test("parseDuration refuses nonsense and limits", () => {
  for (const bad of ["", "  ", "abc", "1:75", "0", "0:00", "25", "1500m", "-1", "1,5,5"]) {
    assert.equal(parseDuration(bad), null, bad);
  }
  assert.equal(parseDuration("24"), 1440);
});

test("formatMinutes and decimalHours", () => {
  assert.equal(formatMinutes(90), "1:30");
  assert.equal(formatMinutes(5), "0:05");
  assert.equal(formatMinutes(0), "0:00");
  assert.equal(formatMinutes(600), "10:00");
  assert.equal(decimalHours(90), "1.5");
  assert.equal(decimalHours(100), "1.67");
});

test("clock times", () => {
  assert.equal(parseClock("8:30"), "08:30");
  assert.equal(parseClock("08:30:00"), "08:30");
  assert.equal(parseClock("24:00"), null);
  assert.equal(parseClock("9"), null);
  assert.equal(clockMinutes("08:30", "12:15"), 225);
  assert.equal(clockMinutes("12:00", "09:00"), null);
  assert.equal(clockMinutes("09:00", "09:00"), null);
});

test("days, weeks and months", () => {
  assert.ok(isDay("2026-12-30"));
  assert.ok(!isDay("2026-02-30"));
  assert.ok(!isDay("30-12-2026"));
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(weekStart("2026-12-30"), "2026-12-28");
  assert.equal(weekStart("2026-12-28"), "2026-12-28");
  assert.equal(weekStart("2027-01-03"), "2026-12-28");
  assert.deepEqual(weekDays("2026-12-28").slice(-1), ["2027-01-03"]);
  assert.equal(monthStart("2026-12"), "2026-12-01");
  assert.equal(monthStart("2026-12-17"), "2026-12-01");
  assert.equal(monthStart("2026-13"), null);
  assert.equal(monthEnd("2026-02-01"), "2026-02-28");
  assert.equal(monthEnd("2028-02-01"), "2028-02-29");
  assert.equal(shiftMonth("2026-12-01", 1), "2027-01-01");
  assert.equal(shiftMonth("2026-01-01", -1), "2025-12-01");
  assert.equal(dayLabel("2026-12-03"), "Thu 3 Dec");
});

test("todayIn uses the time zone", () => {
  const lateEvening = new Date("2026-12-30T23:30:00Z");
  assert.equal(todayIn("Europe/Amsterdam", lateEvening), "2026-12-31");
  assert.equal(todayIn("UTC", lateEvening), "2026-12-30");
});

test("toCsv quotes where needed", () => {
  assert.equal(toCsv([["a", "b,c", 'say "hi"'], [1, null, "x\ny"]]), '\uFEFFa,"b,c","say ""hi"""\r\n1,,"x\ny"\r\n');
});
