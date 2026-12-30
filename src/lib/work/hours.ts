/**
 * Small pure helpers for time tracking in Work (docs/time.md): reading what
 * people type as a duration, showing minutes as hours, and the day and month
 * arithmetic of the week and month views. No server-only, so the forms and
 * the tests use them too. Days are YYYY-MM-DD strings, treated as calendar
 * days without a time zone.
 */

/**
 * A duration as people type it, in minutes. Accepts 1,5 / 1.5 (hours),
 * 1:30, 90m, 2h, 2u, 1h30, 1u30m. Null when it cannot be read or is not
 * between 1 minute and 24 hours.
 */
export function parseDuration(input: string | null | undefined): number | null {
  const text = (input ?? "").trim().toLowerCase().replace(/\s+/g, "");
  if (!text) return null;
  let minutes: number | null = null;

  const clock = /^(\d{1,2}):(\d{2})$/.exec(text);
  const hoursAndMinutes = /^(\d{1,2})(?:h|u|uur)(\d{1,2})(?:m|min)?$/.exec(text);
  const onlyMinutes = /^(\d{1,4})(?:m|min)$/.exec(text);
  const onlyHours = /^(\d{1,2}(?:[.,]\d{1,2})?)(?:h|u|uur)?$/.exec(text);

  if (clock) {
    const m = Number(clock[2]);
    if (m < 60) minutes = Number(clock[1]) * 60 + m;
  } else if (hoursAndMinutes) {
    const m = Number(hoursAndMinutes[2]);
    if (m < 60) minutes = Number(hoursAndMinutes[1]) * 60 + m;
  } else if (onlyMinutes) {
    minutes = Number(onlyMinutes[1]);
  } else if (onlyHours) {
    minutes = Math.round(Number(onlyHours[1].replace(",", ".")) * 60);
  }
  if (minutes === null || !Number.isFinite(minutes) || minutes < 1 || minutes > 1440) return null;
  return minutes;
}

/** 90 → "1:30", 5 → "0:05". */
export function formatMinutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}

/** 90 → "1.5", 100 → "1.67" (decimal hours, for exports). */
export function decimalHours(minutes: number): string {
  return String(Math.round((minutes / 60) * 100) / 100);
}

/** "08:30" or "8:30" → "08:30"; anything else null. */
export function parseClock(input: string | null | undefined): string | null {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec((input ?? "").trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Minutes between two clock times of one day, or null when the end is not after the start. */
export function clockMinutes(start: string, end: string): number | null {
  const a = parseClock(start);
  const b = parseClock(end);
  if (!a || !b) return null;
  const diff = Number(b.slice(0, 2)) * 60 + Number(b.slice(3)) - (Number(a.slice(0, 2)) * 60 + Number(a.slice(3)));
  return diff > 0 ? diff : null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isDay(value: string | null | undefined): value is string {
  if (!value || !DAY.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Today in a time zone, YYYY-MM-DD. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The Monday of the week a day is in. */
export function weekStart(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const offset = (d.getUTCDay() + 6) % 7;
  return addDays(day, -offset);
}

/** The seven days of a week, Monday first. */
export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** "2026-12" or a day → "2026-12-01"; null when it cannot be read. */
export function monthStart(value: string | null | undefined): string | null {
  const match = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec((value ?? "").trim());
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return `${match[1]}-${match[2]}-01`;
}

/** Last day of the month of a YYYY-MM-01 day. */
export function monthEnd(firstDay: string): string {
  const d = new Date(`${firstDay}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
}

export function shiftMonth(firstDay: string, months: number): string {
  const d = new Date(`${firstDay}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months, 1);
  return d.toISOString().slice(0, 10);
}

/** "2026-12-01" → "December 2026". */
export function monthLabel(firstDay: string): string {
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${firstDay}T00:00:00Z`));
}

/** "2026-12-03" → "Thu 3 Dec". */
export function dayLabel(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

/** 6200, "INR" → "₹6,200.00". */
export function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(amount);
}

/** Rows to CSV (comma separated, quoted where needed), with a BOM for Excel. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const cell = (value: string | number | null | undefined) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
