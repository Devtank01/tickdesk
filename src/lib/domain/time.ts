import type { DisplayTimezone, Timeframe } from "./types";
import { TIMEFRAME_MS } from "./instruments";

export const DISPLAY_TIMEZONES: { value: DisplayTimezone; label: string; short: string }[] = [
  { value: "Asia/Kolkata", label: "India (Asia/Kolkata)", short: "IST" },
  { value: "UTC", label: "UTC", short: "UTC" },
  { value: "America/New_York", label: "New York (America/New_York)", short: "NY" },
  { value: "Europe/London", label: "London (Europe/London)", short: "LDN" },
];

export const DEFAULT_DISPLAY_TIMEZONE: DisplayTimezone = "Asia/Kolkata";

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(tz: string, includeSeconds = true): Intl.DateTimeFormat {
  const key = `${tz}:${includeSeconds ? "s" : "m"}`;
  let fmt = formatterCache.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: includeSeconds ? "2-digit" : undefined,
      weekday: "short",
      hour12: false,
    });
    formatterCache.set(key, fmt);
  }
  return fmt;
}

export interface LocalParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
  second: number; // 0..59
  weekday: string; // Mon..Sun
  dateKey: string; // YYYY-MM-DD
  minuteOfDay: number; // 0..1439
}

/** DST-safe local clock decomposition using IANA timezones. */
export function getLocalParts(tsMs: number, tz: string): LocalParts {
  const parts = getFormatter(tz, true).formatToParts(new Date(tsMs));
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  // Some locales render midnight as "24" in hour12:false; normalize to 0.
  const rawHour = Number(map.hour);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.minute);
  const second = Number(map.second);
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday: map.weekday ?? "Mon",
    dateKey: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    minuteOfDay: hour * 60 + minute,
  };
}

export function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function parseClockWindow(windowStr: string): { startMin: number; endMin: number } {
  const m = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(windowStr.trim());
  if (!m) throw new Error(`Invalid session window "${windowStr}". Expected HH:MM-HH:MM.`);
  const sh = Number(m[1]);
  const sm = Number(m[2]);
  const eh = Number(m[3]);
  const em = Number(m[4]);
  if (sh > 23 || sm > 59 || em > 59 || eh > 24 || (eh === 24 && em > 0)) {
    throw new Error(`Invalid clock time in "${windowStr}".`);
  }
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (startMin === endMin) {
    throw new Error(`Start and end cannot match in "${windowStr}". Use 00:00-24:00 for all hours.`);
  }
  return { startMin, endMin };
}

export function isWithinSession(
  tsMs: number,
  windowStr: string,
  tz: string
): boolean {
  if (windowStr === "00:00-24:00") return true;
  const { startMin, endMin } = parseClockWindow(windowStr);
  const { minuteOfDay } = getLocalParts(tsMs, tz);
  if (startMin < endMin) {
    return minuteOfDay >= startMin && minuteOfDay < endMin;
  }
  // Overnight wrap (e.g., 22:00-02:00)
  return minuteOfDay >= startMin || minuteOfDay < endMin;
}

export function classifySessionLabel(tsMs: number): "Asia" | "London" | "NY Overlap" | "New York" | "Off-hours" {
  const ldn = getLocalParts(tsMs, "Europe/London").hour;
  const ny = getLocalParts(tsMs, "America/New_York").hour;
  const ldnOpen = ldn >= 8 && ldn < 16;
  const nyOpen = ny >= 8 && ny < 17;
  if (ldnOpen && nyOpen) return "NY Overlap";
  if (nyOpen) return "New York";
  if (ldnOpen) return "London";
  const utc = new Date(tsMs).getUTCHours();
  if (utc >= 0 && utc < 8) return "Asia";
  return "Off-hours";
}

export function utcIso(tsMs: number): string {
  return new Date(tsMs).toISOString();
}

export function parseDateUtcStart(dateStr: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) throw new Error(`Invalid UTC date "${dateStr}". Expected YYYY-MM-DD.`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d, 0, 0, 0, 0);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mo - 1 ||
    check.getUTCDate() !== d
  ) {
    throw new Error(`Invalid calendar date "${dateStr}".`);
  }
  return ms;
}

/** Inclusive end date converted to exclusive UTC end timestamp (next day 00:00:00.000Z). */
export function parseDateUtcEndExclusive(dateStr: string): number {
  return parseDateUtcStart(dateStr) + 86_400_000;
}

export function floorToTimeframe(tsMs: number, timeframe: Timeframe): number {
  const width = TIMEFRAME_MS[timeframe];
  return Math.floor(tsMs / width) * width;
}

export function listUtcDays(startDate: string, endDateInclusive: string): string[] {
  const start = parseDateUtcStart(startDate);
  const endExcl = parseDateUtcEndExclusive(endDateInclusive);
  const days: string[] = [];
  for (let t = start; t < endExcl; t += 86_400_000) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  return days;
}

export function lastSixCompleteCalendarMonths(now = new Date()): {
  startDate: string;
  endDate: string;
} {
  const firstOfCurrentMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const lastOfPrevMonth = new Date(firstOfCurrentMonth.getTime() - 86_400_000);
  const startMonth = new Date(
    Date.UTC(lastOfPrevMonth.getUTCFullYear(), lastOfPrevMonth.getUTCMonth() - 5, 1)
  );
  return {
    startDate: startMonth.toISOString().slice(0, 10),
    endDate: lastOfPrevMonth.toISOString().slice(0, 10),
  };
}

export function formatShortDateTime(tsIsoOrMs: string | number, tz: string): string {
  const ms = typeof tsIsoOrMs === "number" ? tsIsoOrMs : Date.parse(tsIsoOrMs);
  if (!Number.isFinite(ms)) return "—";
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  return fmt.format(new Date(ms));
}

export function formatAxisTime(tsMs: number, tz: string, includeDate = false): string {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    ...(includeDate ? { day: "2-digit", month: "short" } : {}),
    hour: includeDate ? undefined : "2-digit",
    minute: includeDate ? undefined : "2-digit",
    hour12: false,
  });
  return fmt.format(new Date(tsMs));
}

export function formatDateRangeLabel(startDate: string, endDate: string): string {
  const s = new Date(parseDateUtcStart(startDate));
  const e = new Date(parseDateUtcStart(endDate));
  const sm = s.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  const em = e.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  const sd = String(s.getUTCDate()).padStart(2, "0");
  const ed = String(e.getUTCDate()).padStart(2, "0");
  const sy = s.getUTCFullYear();
  const ey = e.getUTCFullYear();
  if (sy === ey && sm === em) {
    return `${sd} – ${ed} ${em} ${ey}`;
  }
  if (sy === ey) {
    return `${sd} ${sm} – ${ed} ${em} ${ey}`;
  }
  return `${sd} ${sm} ${sy} – ${ed} ${em} ${ey}`;
}

export function shiftUtcDays(dateStr: string, deltaDays: number): string {
  const ms = parseDateUtcStart(dateStr) + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}
