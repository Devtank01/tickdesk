import type { RuleDiffItem } from "@/lib/domain/types";
import type { StrategyRuleSet } from "./schema";

const FIELD_LABELS: Record<string, string> = {
  symbol: "Symbol",
  timeframe: "Timeframe",
  priceBasis: "Signal price basis",
  direction: "Direction",
  "session.timezone": "Session timezone",
  "session.window": "Session window",
  "session.label": "Session label",
  requireMss: "MSS filter",
  "entry.orderType": "Entry order type",
  "entry.fvgRetraceFraction": "FVG retrace level",
  "entry.expiryBars": "Limit expiry (bars)",
  "entry.invalidateOnSweepBreach": "Invalidate on sweep breach",
  "stop.mode": "Stop mode",
  "stop.offsetTicks": "Stop offset (ticks)",
  "stop.offsetPrice": "Stop offset (price)",
  "stop.fixedDistancePrice": "Fixed stop distance",
  "stop.maxDistancePrice": "Max stop distance cap",
  "stop.atrPeriod": "Stop ATR period",
  "stop.atrMultiple": "Stop ATR multiple",
  "target.mode": "Target mode",
  "target.rMultiple": "Target R multiple",
  "target.fixedDistancePrice": "Fixed target distance",
  "risk.startingBalanceUsd": "Starting balance ($)",
  "risk.riskPerTradeUsd": "Risk per trade ($)",
  "risk.maxTradesPerDay": "Max trades/day",
  "risk.ignoreSignalsWhileActive": "Ignore while active",
  "risk.theoreticalSizing": "Theoretical sizing",
  "costs.commissionPerUnitUsd": "Commission/unit ($)",
  "costs.slippagePrice": "Slippage (price)",
  "costs.dailyFinancingPerUnitUsd": "Daily financing ($)",
  "costs.maxSpreadPrice": "Max spread cap",
  "costs.candleModeSpreadPrice": "Candle-mode spread",
  "costs.liquidateAtEnd": "Liquidate at range end",
  sequence: "Setup sequence",
  filters: "Standing filters",
  invalidation: "Invalidation rule",
};

function stableNormalize(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stableNormalize);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(v as Record<string, unknown>).sort()) {
      out[key] = stableNormalize((v as Record<string, unknown>)[key]);
    }
    return out;
  }
  return v;
}

function formatVal(v: unknown): string {
  if (v === null || v === undefined) return "none";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number" || typeof v === "string") return String(v);
  return JSON.stringify(stableNormalize(v));
}

function getAtPath(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".");
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur && typeof cur === "object" && p in cur) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return cur;
}

export function diffRuleSets(
  before: StrategyRuleSet,
  after: StrategyRuleSet
): RuleDiffItem[] {
  const diffs: RuleDiffItem[] = [];
  for (const path of Object.keys(FIELD_LABELS)) {
    const a = getAtPath(before as unknown as Record<string, unknown>, path);
    const b = getAtPath(after as unknown as Record<string, unknown>, path);
    const sa = formatVal(a);
    const sb = formatVal(b);
    if (sa !== sb) {
      diffs.push({
        path,
        label: FIELD_LABELS[path] ?? path,
        before: sa,
        after: sb,
      });
    }
  }
  return diffs;
}
