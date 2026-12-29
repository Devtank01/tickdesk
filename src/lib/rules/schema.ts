import { z } from "zod";
import { isValidTimeZone, parseClockWindow } from "@/lib/domain/time";

export const RULE_SCHEMA_VERSION = "1.0.0" as const;

export const SymbolSchema = z.enum([
  "XAUUSDT",
  "XAGUSDT",
  "XAUTUSDT",
  "PAXGUSDT",
  "BTCUSDT",
  "ETHUSDT",
  "XAUUSD",
  "XAGUSD",
  "EURUSD",
  "GBPUSD",
]);
export const TimeframeSchema = z.enum(["1m", "5m", "15m", "30m", "1h", "4h", "1D"]);
export const PriceBasisSchema = z.enum(["bid", "ask", "mid"]);
export const DirectionSchema = z.enum(["long", "short", "both"]);

export const SessionFilterSchema = z.object({
  timezone: z.string().min(1).max(64).default("UTC"),
  /** Format HH:MM-HH:MM (24h). Use 00:00-24:00 for all sessions. */
  window: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d-(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/)
    .default("00:00-24:00"),
  label: z.string().max(64).default("All sessions"),
});

export const ReferenceLevelSchema = z.enum([
  "rolling_lookback",
  "prior_day",
  "session_range",
  "confirmed_swing",
]);

/**
 * Atomic, allowlisted, deterministically evaluated condition nodes.
 * Every node is pure data — never executable code, SQL, or expressions.
 */
export const OhlcCompareConditionSchema = z.object({
  type: z.literal("ohlc_compare"),
  left: z.enum(["open", "high", "low", "close"]),
  op: z.enum([">", ">=", "<", "<="]),
  right: z.enum(["open", "high", "low", "close", "price", "prev_high", "prev_low", "prev_close"]),
  priceValue: z.number().finite().positive().optional(),
});

export const MaCrossConditionSchema = z.object({
  type: z.enum(["ema_cross", "sma_cross"]),
  fastPeriod: z.number().int().min(1).max(500),
  slowPeriod: z.number().int().min(2).max(1000),
  direction: z.enum(["bullish", "bearish"]),
});

export const MaCompareConditionSchema = z.object({
  type: z.literal("ma_compare"),
  kind: z.enum(["ema", "sma"]),
  period: z.number().int().min(1).max(1000),
  relation: z.enum(["close_above", "close_below"]),
});

export const RsiConditionSchema = z.object({
  type: z.enum(["rsi_cross", "rsi_threshold"]),
  period: z.number().int().min(2).max(500),
  lower: z.number().min(0).max(99),
  upper: z.number().min(1).max(100),
  mode: z.enum(["recross_band", "oversold_or_overbought", "cross_above_lower", "cross_below_upper"]),
});

export const AtrFilterConditionSchema = z.object({
  type: z.literal("atr_filter"),
  period: z.number().int().min(2).max(500),
  minAtr: z.number().min(0).max(100000).optional(),
  maxAtr: z.number().positive().max(100000).optional(),
});

export const RangeBreakoutConditionSchema = z.object({
  type: z.literal("range_breakout"),
  lookbackBars: z.number().int().min(2).max(500),
  reference: ReferenceLevelSchema.default("rolling_lookback"),
  direction: z.enum(["bullish", "bearish", "both"]),
});

export const PriorDayLevelConditionSchema = z.object({
  type: z.literal("prior_day_level"),
  timezone: z.string().default("UTC"),
  mode: z.enum(["break_close", "sweep_reclaim"]),
  direction: z.enum(["bullish", "bearish", "both"]),
});

export const SessionLevelConditionSchema = z.object({
  type: z.literal("session_level"),
  timezone: z.string().default("Europe/London"),
  sessionWindow: z.string().default("07:00-11:00"),
  mode: z.enum(["break_close", "sweep_reclaim"]),
  direction: z.enum(["bullish", "bearish", "both"]),
});

export const ConfirmedSwingConditionSchema = z.object({
  type: z.literal("confirmed_swing"),
  leftBars: z.number().int().min(1).max(20).default(2),
  rightBars: z.number().int().min(1).max(20).default(2),
  kind: z.enum(["swing_low", "swing_high"]),
  action: z.enum(["formed", "swept_reclaimed", "broken_close"]).default("formed"),
});

export const LiquiditySweepConditionSchema = z.object({
  type: z.literal("liquidity_sweep_reclaim"),
  reference: ReferenceLevelSchema.default("rolling_lookback"),
  lookbackBars: z.number().int().min(2).max(500).default(20),
  direction: z.enum(["bullish", "bearish", "both"]).default("bullish"),
  swingLeftBars: z.number().int().min(1).max(20).default(2),
  swingRightBars: z.number().int().min(1).max(20).default(2),
  sessionWindow: z.string().default("07:00-11:00"),
  sessionTimezone: z.string().default("Europe/London"),
});

export const FvgThreeCandleConditionSchema = z.object({
  type: z.literal("fvg_three_candle"),
  direction: z.enum(["bullish", "bearish", "both"]).default("bullish"),
  minGapWidth: z.number().min(0).max(10000).default(0),
  /** If true, all three FVG candles must occur strictly AFTER the sweep bar. */
  allThreeBarsAfterPrev: z.boolean().default(true),
  requireMss: z.boolean().default(false),
});

export const MssConfirmConditionSchema = z.object({
  type: z.literal("mss_confirm"),
  mode: z.enum(["opposite_pre_sweep_extreme", "confirmed_swing"]).default("opposite_pre_sweep_extreme"),
});

export const AtomicConditionSchema = z.discriminatedUnion("type", [
  OhlcCompareConditionSchema,
  MaCrossConditionSchema,
  MaCompareConditionSchema,
  RsiConditionSchema,
  AtrFilterConditionSchema,
  RangeBreakoutConditionSchema,
  PriorDayLevelConditionSchema,
  SessionLevelConditionSchema,
  ConfirmedSwingConditionSchema,
  LiquiditySweepConditionSchema,
  FvgThreeCandleConditionSchema,
  MssConfirmConditionSchema,
]);

export type AtomicCondition = z.infer<typeof AtomicConditionSchema>;

/** Recursive boolean expression AST with bounded depth checked during semantic validation. */
export type ConditionExpr =
  | AtomicCondition
  | { op: "AND"; conditions: ConditionExpr[] }
  | { op: "OR"; conditions: ConditionExpr[] }
  | { op: "NOT"; condition: ConditionExpr };

export const ConditionExprSchema: z.ZodType<ConditionExpr> = z.lazy(() =>
  z.union([
    AtomicConditionSchema,
    z.object({
      op: z.literal("AND"),
      conditions: z.array(ConditionExprSchema).min(1).max(8),
    }),
    z.object({
      op: z.literal("OR"),
      conditions: z.array(ConditionExprSchema).min(1).max(8),
    }),
    z.object({
      op: z.literal("NOT"),
      condition: ConditionExprSchema,
    }),
  ])
);

export const SequenceStepSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().min(1).max(80),
  condition: ConditionExprSchema,
  /** Maximum completed bars allowed after the previous step completes. Null for step 0. */
  maxBarsAfterPrev: z.number().int().min(1).max(200).nullable().default(null),
});

export const EntryOrderSchema = z.object({
  orderType: z.enum(["market", "fvg_midpoint_limit", "fixed_offset_limit"]).default("market"),
  /** For fvg_midpoint_limit: percentage into the gap (0.5 = 50% midpoint of the gap, NOT bid/ask mid). */
  fvgRetraceFraction: z.number().min(0.05).max(0.95).default(0.5),
  /** Fixed offset from signal close if fixed_offset_limit. */
  limitOffsetPrice: z.number().min(0).max(10000).default(0),
  /** Cancel pending limit after N completed bars without fill. */
  expiryBars: z.number().int().min(1).max(500).default(3),
  /** Invalidate pending setup/limit if price breaches sweep wick before fill. */
  invalidateOnSweepBreach: z.boolean().default(true),
});

export const StopRuleSchema = z.object({
  mode: z.enum(["sweep_extreme", "signal_extreme", "fixed_distance", "atr_multiple"]).default("sweep_extreme"),
  /** Extra distance added beyond the extreme in quoted price units (e.g., 0.01 = 1 tick on XAUUSD). */
  offsetPrice: z.number().min(0).max(10000).default(0.01),
  /** Extra distance in integer ticks (used when offsetTicks > 0; preferred for exact phrasing like "one tick below"). */
  offsetTicks: z.number().int().min(0).max(1000).default(1),
  /** Used when mode === "fixed_distance". */
  fixedDistancePrice: z.number().positive().max(100000).default(0.5),
  /** Used when mode === "atr_multiple". */
  atrPeriod: z.number().int().min(2).max(500).default(14),
  atrMultiple: z.number().positive().max(20).default(1.5),
  /** Skip trade if entry-to-stop distance exceeds this (0 disables cap). NEVER moves the stop! */
  maxDistancePrice: z.number().min(0).max(100000).default(0.5),
});

export const TargetRuleSchema = z.object({
  mode: z.enum(["r_multiple", "fixed_distance"]).default("r_multiple"),
  rMultiple: z.number().positive().max(200).default(1.0),
  fixedDistancePrice: z.number().positive().max(100000).default(1.0),
});

export const RiskAndAccountSchema = z.object({
  startingBalanceUsd: z.number().positive().max(1e9).default(100),
  riskPerTradeUsd: z.number().positive().max(1e8).default(1),
  maxOpenPositions: z.number().int().min(1).max(1).default(1),
  ignoreSignalsWhileActive: z.boolean().default(true),
  maxTradesPerDay: z.number().int().min(0).max(1000).default(0),
  /** Round position volume down to lot step. If false, theoretical continuous sizing is explicitly labeled. */
  theoreticalSizing: z.boolean().default(false),
  marginRateOverride: z.number().gt(0).lte(1).nullable().default(null),
  accountCurrency: z.literal("USD").default("USD"),
  conversionRateToUsd: z.number().positive().max(1000).default(1),
});

export const ExecutionCostsSchema = z.object({
  /** Round-trip commission in USD per underlying unit (e.g., per oz for XAUUSD). */
  commissionPerUnitUsd: z.number().min(0).max(10000).default(0),
  /** Slippage in quoted price units applied adversely to market & stop fills. */
  slippagePrice: z.number().min(0).max(10000).default(0),
  /** Daily financing / swap USD per unit per UTC rollover (negative = cost). */
  dailyFinancingPerUnitUsd: z.number().min(-1000).max(1000).default(0),
  /** Skip entry if current ask - bid exceeds this value (0 disables cap). */
  maxSpreadPrice: z.number().min(0).max(10000).default(0),
  /** Approximate fixed spread assumed ONLY in candle CSV mode. */
  candleModeSpreadPrice: z.number().min(0).max(10000).default(0.1),
  /** Close any open position at end of tested date range (false keeps open P&L separate). */
  liquidateAtEnd: z.boolean().default(false),
});

export const StrategyRuleSetSchema = z.object({
  schemaVersion: z.literal(RULE_SCHEMA_VERSION).default(RULE_SCHEMA_VERSION),
  symbol: SymbolSchema.default("XAUUSD"),
  timeframe: TimeframeSchema.default("5m"),
  priceBasis: PriceBasisSchema.default("bid"),
  direction: DirectionSchema.default("long"),
  session: SessionFilterSchema.default({
    timezone: "UTC",
    window: "00:00-24:00",
    label: "All sessions",
  }),
  /** Primary ordered setup sequence (1..4 steps). Long/short mirrors when direction === "both". */
  sequence: z.array(SequenceStepSchema).min(1).max(4),
  /** Optional standing filters (ANDed with sequence completion, e.g., trend EMA 200, ATR filter). */
  filters: z.array(ConditionExprSchema).max(6).default([]),
  /** Optional invalidation condition checked while waiting for later sequence steps or pending fill. */
  invalidation: ConditionExprSchema.nullable().default(null),
  requireMss: z.boolean().default(false),
  entry: EntryOrderSchema,
  stop: StopRuleSchema,
  target: TargetRuleSchema,
  risk: RiskAndAccountSchema,
  costs: ExecutionCostsSchema,
  /** Optional unresolved clause markers that BLOCK execution until cleared. */
  unresolvedClauses: z.array(z.string()).default([]),
});

export type StrategyRuleSet = z.infer<typeof StrategyRuleSetSchema>;

export interface ValidationIssue {
  path: string;
  message: string;
  severity: "error" | "warning";
}

export function isLogicalExpr(
  expr: ConditionExpr
): expr is
  | { op: "AND"; conditions: ConditionExpr[] }
  | { op: "OR"; conditions: ConditionExpr[] }
  | { op: "NOT"; condition: ConditionExpr } {
  return !("type" in expr);
}

function measureDepth(expr: ConditionExpr, depth = 1): number {
  if (isLogicalExpr(expr)) {
    if (expr.op === "NOT") return measureDepth(expr.condition, depth + 1);
    return Math.max(...expr.conditions.map((c) => measureDepth(c, depth + 1)));
  }
  return depth;
}

function flattenAtomics(expr: ConditionExpr): AtomicCondition[] {
  if (isLogicalExpr(expr)) {
    if (expr.op === "NOT") return flattenAtomics(expr.condition);
    return expr.conditions.flatMap(flattenAtomics);
  }
  return [expr];
}

export function getAllAtomics(rules: StrategyRuleSet): AtomicCondition[] {
  const out: AtomicCondition[] = [];
  for (const s of rules.sequence) out.push(...flattenAtomics(s.condition));
  for (const f of rules.filters) out.push(...flattenAtomics(f));
  if (rules.invalidation) out.push(...flattenAtomics(rules.invalidation));
  return out;
}

/** Computes required indicator warm-up bars so signals never fire on under-warmed EMAs/RSI/lookbacks. */
export function computeWarmupBars(rules: StrategyRuleSet): number {
  let bars = 25;
  for (const a of getAllAtomics(rules)) {
    switch (a.type) {
      case "ema_cross":
      case "sma_cross":
        bars = Math.max(bars, a.slowPeriod + 5);
        break;
      case "ma_compare":
        bars = Math.max(bars, a.period + 5);
        break;
      case "rsi_cross":
      case "rsi_threshold":
        bars = Math.max(bars, a.period * 3);
        break;
      case "atr_filter":
        bars = Math.max(bars, a.period * 3);
        break;
      case "range_breakout":
      case "liquidity_sweep_reclaim":
        bars = Math.max(bars, a.lookbackBars + 5);
        break;
      case "confirmed_swing":
        bars = Math.max(bars, a.leftBars + a.rightBars + 10);
        break;
      default:
        break;
    }
  }
  if (rules.stop.mode === "atr_multiple") {
    bars = Math.max(bars, rules.stop.atrPeriod * 3);
  }
  return Math.min(bars, 1500);
}

/** Strict semantic validation beyond Zod shape checking. */
export function validateStrategyRules(input: unknown): {
  ok: true;
  rules: StrategyRuleSet;
  warnings: ValidationIssue[];
} | {
  ok: false;
  issues: ValidationIssue[];
} {
  const parsed = StrategyRuleSetSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join(".") || "rules",
        message: i.message,
        severity: "error",
      })),
    };
  }
  const rules = parsed.data;
  const issues: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  if (!isValidTimeZone(rules.session.timezone)) {
    issues.push({
      path: "session.timezone",
      message: `Unknown IANA timezone "${rules.session.timezone}".`,
      severity: "error",
    });
  }
  try {
    parseClockWindow(rules.session.window);
  } catch (e) {
    issues.push({
      path: "session.window",
      message: e instanceof Error ? e.message : "Invalid session window.",
      severity: "error",
    });
  }

  for (const [idx, step] of rules.sequence.entries()) {
    if (measureDepth(step.condition) > 4) {
      issues.push({
        path: `sequence.${idx}`,
        message: "Condition nesting depth exceeds maximum of 4.",
        severity: "error",
      });
    }
    if (idx > 0 && step.maxBarsAfterPrev === null) {
      issues.push({
        path: `sequence.${idx}.maxBarsAfterPrev`,
        message: "Follow-up sequence steps require maxBarsAfterPrev.",
        severity: "error",
      });
    }
  }
  for (const [idx, f] of rules.filters.entries()) {
    if (measureDepth(f) > 4) {
      issues.push({
        path: `filters.${idx}`,
        message: "Filter nesting depth exceeds maximum of 4.",
        severity: "error",
      });
    }
  }

  const atomics = getAllAtomics(rules);
  if (atomics.length > 20) {
    issues.push({
      path: "sequence",
      message: "Strategy exceeds maximum complexity limit (20 atomic conditions).",
      severity: "error",
    });
  }

  let hasSweep = false;
  let hasFvg = false;
  for (const a of atomics) {
    if (a.type === "liquidity_sweep_reclaim" || a.type === "prior_day_level" || a.type === "session_level") {
      if (a.type === "liquidity_sweep_reclaim" || a.mode === "sweep_reclaim") {
        hasSweep = true;
      }
    }
    if (a.type === "fvg_three_candle") hasFvg = true;
    if ((a.type === "ema_cross" || a.type === "sma_cross") && a.fastPeriod >= a.slowPeriod) {
      issues.push({
        path: a.type,
        message: `Fast period (${a.fastPeriod}) must be strictly less than slow period (${a.slowPeriod}).`,
        severity: "error",
      });
    }
    if ((a.type === "rsi_cross" || a.type === "rsi_threshold") && a.lower >= a.upper) {
      issues.push({
        path: a.type,
        message: `RSI lower (${a.lower}) must be strictly less than upper (${a.upper}).`,
        severity: "error",
      });
    }
    if (a.type === "atr_filter" && a.minAtr !== undefined && a.maxAtr !== undefined && a.minAtr >= a.maxAtr) {
      issues.push({
        path: "atr_filter",
        message: "ATR minimum must be strictly less than ATR maximum.",
        severity: "error",
      });
    }
    if (a.type === "session_level") {
      if (!isValidTimeZone(a.timezone)) {
        issues.push({ path: "session_level.timezone", message: "Invalid timezone.", severity: "error" });
      }
      try {
        parseClockWindow(a.sessionWindow);
      } catch (e) {
        issues.push({
          path: "session_level.sessionWindow",
          message: e instanceof Error ? e.message : "Invalid session window.",
          severity: "error",
        });
      }
    }
  }

  if (rules.entry.orderType === "fvg_midpoint_limit" && !hasFvg) {
    issues.push({
      path: "entry.orderType",
      message: "FVG midpoint limit entry requires a three-candle FVG condition.",
      severity: "error",
    });
  }
  if (rules.stop.mode === "sweep_extreme" && !hasSweep) {
    issues.push({
      path: "stop.mode",
      message: "Sweep extreme stop placement requires a liquidity sweep condition.",
      severity: "error",
    });
  }
  if (rules.requireMss && !hasSweep) {
    issues.push({
      path: "requireMss",
      message: "MSS confirmation requires a preceding sweep condition.",
      severity: "error",
    });
  }
  if (
    rules.stop.mode === "fixed_distance" &&
    rules.stop.maxDistancePrice > 0 &&
    rules.stop.maxDistancePrice < rules.stop.fixedDistancePrice
  ) {
    issues.push({
      path: "stop.maxDistancePrice",
      message:
        "Max stop distance filter is smaller than the fixed stop distance, which would skip every trade.",
      severity: "error",
    });
  }
  if (rules.risk.riskPerTradeUsd > rules.risk.startingBalanceUsd) {
    issues.push({
      path: "risk.riskPerTradeUsd",
      message: "Risk per trade cannot exceed starting account balance.",
      severity: "error",
    });
  }
  if (rules.unresolvedClauses.length > 0) {
    issues.push({
      path: "unresolvedClauses",
      message: `Resolve before running: ${rules.unresolvedClauses.join("; ")}`,
      severity: "error",
    });
  }
  if (rules.priceBasis === "mid") {
    warnings.push({
      path: "priceBasis",
      message:
        "Mid price basis is used strictly to build signal candles. Fills always execute on real bid (sell) or ask (buy) quotes.",
      severity: "warning",
    });
  }
  if (rules.risk.theoreticalSizing) {
    warnings.push({
      path: "risk.theoreticalSizing",
      message:
        "Theoretical continuous sizing is enabled — ignores broker minimum lot step and margin checks.",
      severity: "warning",
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, rules, warnings };
}

/** Human-readable plain-English summary rows used in Strategy Studio & reports. */
export function summarizeRules(rules: StrategyRuleSet): {
  key: string;
  value: string;
  lines: string[];
} {
  const rows: { key: string; value: string }[] = [];
  const step0 = rules.sequence[0];
  const step1 = rules.sequence[1];

  const summarizeCondition = (c: ConditionExpr): string => {
    if (isLogicalExpr(c)) {
      if (c.op === "NOT") return `NOT (${summarizeCondition(c.condition)})`;
      return c.conditions.map(summarizeCondition).join(` ${c.op} `);
    }
    switch (c.type) {
      case "liquidity_sweep_reclaim": {
        const ref =
          c.reference === "rolling_lookback"
            ? `${c.lookbackBars} closed bars`
            : c.reference === "prior_day"
              ? "Prior day range"
              : c.reference === "session_range"
                ? `Session (${c.sessionWindow})`
                : `Swing (${c.swingLeftBars}/${c.swingRightBars})`;
        return `${ref} · Reclaim`;
      }
      case "fvg_three_candle":
        return `${step1?.maxBarsAfterPrev ? `Next ${step1.maxBarsAfterPrev} bars · ` : ""}${c.direction === "bullish" ? "Bullish only" : c.direction === "bearish" ? "Bearish only" : "Both sides"}${c.minGapWidth > 0 ? ` · ≥ ${c.minGapWidth}` : ""}`;
      case "ema_cross":
        return `EMA ${c.fastPeriod}/${c.slowPeriod} ${c.direction} cross`;
      case "sma_cross":
        return `SMA ${c.fastPeriod}/${c.slowPeriod} ${c.direction} cross`;
      case "ma_compare":
        return `Close ${c.relation === "close_above" ? "above" : "below"} ${c.kind.toUpperCase()} ${c.period}`;
      case "rsi_cross":
      case "rsi_threshold":
        return `RSI ${c.period} (${c.lower}/${c.upper}) ${c.mode.replaceAll("_", " ")}`;
      case "atr_filter":
        return `ATR ${c.period} filter`;
      case "range_breakout":
        return `${c.lookbackBars}-bar ${c.direction} breakout`;
      case "prior_day_level":
        return `PDH/PDL ${c.mode.replaceAll("_", " ")}`;
      case "session_level":
        return `${c.sessionWindow} ${c.mode.replaceAll("_", " ")}`;
      case "confirmed_swing":
        return `${c.kind.replace("_", " ")} (${c.leftBars}/${c.rightBars})`;
      case "mss_confirm":
        return `MSS (${c.mode.replaceAll("_", " ")})`;
      case "ohlc_compare":
        return `${c.left} ${c.op} ${c.right === "price" ? c.priceValue : c.right}`;
    }
  };

  if (step0) rows.push({ key: step0.label, value: summarizeCondition(step0.condition) });
  if (step1) rows.push({ key: step1.label, value: summarizeCondition(step1.condition) });
  for (const extra of rules.sequence.slice(2)) {
    rows.push({ key: extra.label, value: summarizeCondition(extra.condition) });
  }

  const entryStr =
    rules.entry.orderType === "fvg_midpoint_limit"
      ? `${Math.round(rules.entry.fvgRetraceFraction * 100)}% limit · Expires in ${rules.entry.expiryBars} bars`
      : rules.entry.orderType === "fixed_offset_limit"
        ? `Limit ${rules.entry.limitOffsetPrice} offset · Expires in ${rules.entry.expiryBars} bars`
        : "Market on next quote";
  rows.push({ key: "Entry", value: entryStr });

  const stopStr =
    rules.stop.mode === "sweep_extreme"
      ? `Sweep ${rules.direction === "short" ? "high + " : "low – "}${rules.stop.offsetTicks > 0 ? `${rules.stop.offsetTicks} tick${rules.stop.offsetTicks === 1 ? "" : "s"}` : rules.stop.offsetPrice}`
      : rules.stop.mode === "signal_extreme"
        ? `Signal extreme ± ${rules.stop.offsetTicks > 0 ? `${rules.stop.offsetTicks} tick` : rules.stop.offsetPrice}`
        : rules.stop.mode === "fixed_distance"
          ? `Fixed ${rules.stop.fixedDistancePrice}`
          : `${rules.stop.atrMultiple}× ATR(${rules.stop.atrPeriod})`;
  rows.push({ key: "Stop", value: stopStr });

  const targetStr =
    rules.target.mode === "r_multiple"
      ? `${rules.target.rMultiple}R from entry`
      : `Fixed ${rules.target.fixedDistancePrice}`;
  rows.push({ key: "Target", value: targetStr });

  const filterBits = [
    rules.session.window === "00:00-24:00"
      ? "All sessions"
      : `${rules.session.window} ${rules.session.timezone}`,
    rules.requireMss ? "MSS req" : "No MSS",
  ];
  if (rules.risk.maxTradesPerDay > 0) filterBits.push(`Max ${rules.risk.maxTradesPerDay}/day`);
  for (const f of rules.filters) filterBits.push(summarizeCondition(f));
  rows.push({ key: "Filters", value: filterBits.join(" · ") });

  const lines = [
    `${rules.symbol} · ${rules.timeframe} ${rules.priceBasis} candles · ${rules.direction === "both" ? "Long & short" : rules.direction === "long" ? "Long only" : "Short only"}`,
    ...rows.map((r) => `${r.key}: ${r.value}`),
    `Account: $${rules.risk.startingBalanceUsd} start, $${rules.risk.riskPerTradeUsd} risk/trade, max SL cap ${rules.stop.maxDistancePrice > 0 ? `$${rules.stop.maxDistancePrice}` : "off"}`,
  ];

  return { key: rules.symbol, value: rules.timeframe, lines };
}

/** Build the UI rows directly for Strategy Studio "Confirmed rules" panel. */
export function buildRuleSummaryRows(rules: StrategyRuleSet): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  const step0 = rules.sequence[0];
  const step1 = rules.sequence[1];

  const describeStepValue = (c: ConditionExpr, maxBars: number | null): string => {
    if (isLogicalExpr(c)) {
      if (c.op === "NOT") return `Not ${describeStepValue(c.condition, null)}`;
      return c.conditions.map((x) => describeStepValue(x, null)).join(` ${c.op.toLowerCase()} `);
    }
    switch (c.type) {
      case "liquidity_sweep_reclaim":
        return c.reference === "rolling_lookback"
          ? `${c.lookbackBars} closed bars · Reclaim`
          : c.reference === "prior_day"
            ? "Prior day H/L · Reclaim"
            : c.reference === "session_range"
              ? `Session ${c.sessionWindow} · Reclaim`
              : `Swing ${c.swingLeftBars}/${c.swingRightBars} · Reclaim`;
      case "fvg_three_candle":
        return `${maxBars ? `Next ${maxBars} bars · ` : ""}${c.direction === "bullish" ? "Bullish only" : c.direction === "bearish" ? "Bearish only" : "Both sides"}`;
      case "ema_cross":
        return `EMA ${c.fastPeriod}/${c.slowPeriod} cross`;
      case "sma_cross":
        return `SMA ${c.fastPeriod}/${c.slowPeriod} cross`;
      case "range_breakout":
        return `${c.lookbackBars} closed bars · Close`;
      case "rsi_cross":
      case "rsi_threshold":
        return `RSI ${c.period} · ${c.lower}/${c.upper}`;
      case "ma_compare":
        return `${c.kind.toUpperCase()} ${c.period} filter`;
      case "atr_filter":
        return `ATR ${c.period}`;
      case "prior_day_level":
        return `Prior day · ${c.mode === "sweep_reclaim" ? "Reclaim" : "Close"}`;
      case "session_level":
        return `${c.sessionWindow} · ${c.mode === "sweep_reclaim" ? "Reclaim" : "Close"}`;
      case "confirmed_swing":
        return `Swing ${c.leftBars}/${c.rightBars}`;
      case "mss_confirm":
        return `MSS ${c.mode === "confirmed_swing" ? "swing" : "range"}`;
      case "ohlc_compare":
        return `${c.left} ${c.op} ${c.right === "price" ? c.priceValue : c.right}`;
    }
  };

  if (step0) rows.push({ label: step0.label, value: describeStepValue(step0.condition, step0.maxBarsAfterPrev) });
  if (step1) rows.push({ label: step1.label, value: describeStepValue(step1.condition, step1.maxBarsAfterPrev) });
  for (const extra of rules.sequence.slice(2)) {
    rows.push({ label: extra.label, value: describeStepValue(extra.condition, extra.maxBarsAfterPrev) });
  }

  rows.push({
    label: "Entry",
    value:
      rules.entry.orderType === "fvg_midpoint_limit"
        ? `${Math.round(rules.entry.fvgRetraceFraction * 100)}% limit · Expires in ${rules.entry.expiryBars} bars`
        : rules.entry.orderType === "fixed_offset_limit"
          ? `Limit −${rules.entry.limitOffsetPrice} · Expires in ${rules.entry.expiryBars} bars`
          : "Next quote · Market",
  });

  rows.push({
    label: "Stop",
    value:
      rules.stop.mode === "sweep_extreme"
        ? `Sweep ${rules.direction === "short" ? "high + " : "low – "}${rules.stop.offsetTicks > 0 ? `${rules.stop.offsetTicks} tick${rules.stop.offsetTicks === 1 ? "" : "s"}` : rules.stop.offsetPrice}`
        : rules.stop.mode === "signal_extreme"
          ? `Signal wick ± ${rules.stop.offsetTicks > 0 ? `${rules.stop.offsetTicks} tick` : rules.stop.offsetPrice}`
          : rules.stop.mode === "fixed_distance"
            ? `Fixed ${rules.stop.fixedDistancePrice}`
            : `${rules.stop.atrMultiple}× ATR(${rules.stop.atrPeriod})`,
  });

  rows.push({
    label: "Target",
    value:
      rules.target.mode === "r_multiple"
        ? `${rules.target.rMultiple}R from entry`
        : `Fixed ${rules.target.fixedDistancePrice}`,
  });

  const filters: string[] = [
    rules.session.window === "00:00-24:00"
      ? "All sessions"
      : `${rules.session.window} ${rules.session.timezone.split("/").pop()}`,
    rules.requireMss ? "MSS on" : "No MSS",
  ];
  if (rules.risk.maxTradesPerDay > 0) filters.push(`≤${rules.risk.maxTradesPerDay}/day`);
  for (const f of rules.filters) filters.push(describeStepValue(f, null));
  rows.push({ label: "Filters", value: filters.join(" · ") });

  return rows;
}
