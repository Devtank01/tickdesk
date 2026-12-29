import type { CoverageGap, CoverageReport, SymbolCode, Tick } from "@/lib/domain/types";
import { getInstrument } from "@/lib/domain/instruments";
import { getLocalParts, parseDateUtcEndExclusive, parseDateUtcStart } from "@/lib/domain/time";

const HOUR_MS = 3_600_000;
const GAP_THRESHOLD_MS = 10 * 60_000; // 10 minutes open-market gap warning

/**
 * Checks whether a UTC hour falls inside standard institutional FX / metals weekly hours
 * anchored to America/New_York (handles DST transitions automatically via IANA TZ):
 *   - Weekend closed: Fri 17:00 NY through Sun 17:00 NY
 *   - Spot metals (XAUUSD/XAGUSD): daily rollover break 17:00-18:00 NY
 */
export function isExpectedOpenHour(hourStartUtcMs: number, symbol: SymbolCode): boolean {
  const spec = getInstrument(symbol);
  const ny = getLocalParts(hourStartUtcMs, "America/New_York");
  const isSat = ny.weekday === "Sat";
  const isFriAfterClose = ny.weekday === "Fri" && ny.hour >= 17;
  const isSunBeforeOpen = ny.weekday === "Sun" && ny.hour < 17;
  if (isSat || isFriAfterClose || isSunBeforeOpen) return false;
  if (spec.dailyBreakNyHour !== null && ny.hour === spec.dailyBreakNyHour) return false;
  return true;
}

export function evaluateCoverage(params: {
  symbol: SymbolCode;
  startDate: string;
  endDate: string;
  ticks: Tick[];
  rejectedRows: number;
  duplicateTimestampCount: number;
  outOfOrderCount: number;
  impossibleQuoteCount: number;
  scaleErrorCount: number;
  unknownHolidayCalendar?: boolean;
}): CoverageReport {
  const startMs = parseDateUtcStart(params.startDate);
  const endExclMs = parseDateUtcEndExclusive(params.endDate);

  const hourStats = new Map<number, { count: number; first: number; last: number; maxGapMs: number }>();
  let firstTick: number | null = null;
  let lastTick: number | null = null;

  for (const t of params.ticks) {
    if (firstTick === null) firstTick = t.ts;
    lastTick = t.ts;
    const h = Math.floor(t.ts / HOUR_MS) * HOUR_MS;
    const rec = hourStats.get(h);
    if (!rec) {
      hourStats.set(h, { count: 1, first: t.ts, last: t.ts, maxGapMs: t.ts - h });
    } else {
      const gap = t.ts - rec.last;
      if (gap > rec.maxGapMs) rec.maxGapMs = gap;
      rec.count++;
      rec.last = t.ts;
    }
  }

  let expectedOpenHours = 0;
  let observedHours = 0;
  let emptyOpenHours = 0;
  let maxGapSeconds = 0;
  const gaps: CoverageGap[] = [];
  const warnings: string[] = [];

  for (let h = startMs; h < endExclMs; h += HOUR_MS) {
    const active = isExpectedOpenHour(h, params.symbol);
    if (active) expectedOpenHours++;
    const rec = hourStats.get(h);
    if (rec) {
      observedHours++;
      const tailGap = h + HOUR_MS - rec.last;
      let hourMaxGap = Math.max(rec.maxGapMs, tailGap);
      const prevRec = hourStats.get(h - HOUR_MS);
      if (active && prevRec && isExpectedOpenHour(h - HOUR_MS, params.symbol)) {
        hourMaxGap = Math.max(hourMaxGap, rec.first - prevRec.last);
      }
      if (active && hourMaxGap / 1000 > maxGapSeconds) {
        maxGapSeconds = Math.round((hourMaxGap / 1000) * 100) / 100;
      }
      if (active && hourMaxGap > GAP_THRESHOLD_MS) {
        gaps.push({
          startUtc: new Date(h).toISOString(),
          endUtc: new Date(h + HOUR_MS).toISOString(),
          durationMinutes: Math.round(hourMaxGap / 60_000),
          classification: "gap_over_threshold",
        });
      }
    } else if (active) {
      emptyOpenHours++;
      maxGapSeconds = Math.max(maxGapSeconds, 3600);
      gaps.push({
        startUtc: new Date(h).toISOString(),
        endUtc: new Date(h + HOUR_MS).toISOString(),
        durationMinutes: 60,
        classification: params.unknownHolidayCalendar ? "unknown_holiday" : "missing_open_market",
      });
    }
  }

  if (params.ticks.length === 0) {
    warnings.push("No usable quotes found in the selected UTC date range.");
  }
  if (emptyOpenHours > 0) {
    warnings.push(
      `${emptyOpenHours} expected open-market hour(s) had zero quotes (may include market holidays or missing data).`
    );
  }
  if (gaps.some((g) => g.classification === "gap_over_threshold")) {
    const count = gaps.filter((g) => g.classification === "gap_over_threshold").length;
    warnings.push(`${count} open-market hour(s) contained quote gaps exceeding 10 minutes.`);
  }
  if (params.rejectedRows > 0) {
    warnings.push(`${params.rejectedRows} invalid/out-of-order/out-of-scale row(s) were rejected.`);
  }

  const status: CoverageReport["status"] =
    params.ticks.length === 0
      ? "unknown"
      : params.unknownHolidayCalendar && emptyOpenHours > 0
        ? "unknown"
        : emptyOpenHours > 0 || gaps.length > 0
          ? "partial"
          : "complete";

  return {
    status,
    method: "ny_weekly_calendar_v1",
    expectedOpenHours,
    observedHours,
    emptyOpenHours,
    firstTickUtc: firstTick !== null ? new Date(firstTick).toISOString() : null,
    lastTickUtc: lastTick !== null ? new Date(lastTick).toISOString() : null,
    tickCount: params.ticks.length,
    rejectedRows: params.rejectedRows,
    duplicateTimestampCount: params.duplicateTimestampCount,
    outOfOrderCount: params.outOfOrderCount,
    impossibleQuoteCount: params.impossibleQuoteCount,
    scaleErrorCount: params.scaleErrorCount,
    maxGapSeconds,
    gaps: gaps.slice(0, 200),
    warnings,
    notes: [
      "Holidays and early market closes are not assumed complete without an exchange calendar.",
      "Distinct ticks sharing identical timestamps are preserved in exact source order.",
      "Missing ticks are never invented or silently forward-filled.",
    ],
  };
}
