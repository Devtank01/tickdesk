import { RULE_SCHEMA_VERSION, type StrategyRuleSet } from "./schema";

export interface StrategyExample {
  id: string;
  label: string;
  tag: string;
  description: string;
  english: string;
  /** True only for the intentionally ambiguous clarification test prompt. */
  isAmbiguousTest?: boolean;
  presetRules?: StrategyRuleSet;
}

/**
 * Exact English acceptance case from the product spec.
 * Treated strictly as an editable illustration, never a confirmed personal strategy.
 */
export const ACCEPTANCE_CASE_ENGLISH =
  "On XAUUSD 5-minute bid candles, trade long only. A sweep is a low below the lowest low of the previous 20 completed bars with a close back above that level. Within the next five completed bars, find the first bullish fair value gap whose third candle low is above the first candle high. All three candles must follow the sweep. After the third closes, place a buy limit halfway between the first high and third low. Cancel after three more bars if unfilled. Set the stop one tick below the sweep low. Skip if planned entry-to-stop distance exceeds $0.50 per ounce. Target 1R from the fill. Risk $1 from $100. Ignore new signals while a setup, order or trade is active. No MSS filter. All sessions.";

export const ACCEPTANCE_CASE_RULES: StrategyRuleSet = {
  schemaVersion: RULE_SCHEMA_VERSION,
  symbol: "XAUUSD",
  timeframe: "5m",
  priceBasis: "bid",
  direction: "long",
  session: {
    timezone: "UTC",
    window: "00:00-24:00",
    label: "All sessions",
  },
  sequence: [
    {
      id: "step_sweep",
      label: "Sweep",
      maxBarsAfterPrev: null,
      condition: {
        type: "liquidity_sweep_reclaim",
        reference: "rolling_lookback",
        lookbackBars: 20,
        direction: "bullish",
        swingLeftBars: 2,
        swingRightBars: 2,
        sessionWindow: "07:00-11:00",
        sessionTimezone: "Europe/London",
      },
    },
    {
      id: "step_fvg",
      label: "Gap",
      maxBarsAfterPrev: 5,
      condition: {
        type: "fvg_three_candle",
        direction: "bullish",
        minGapWidth: 0,
        allThreeBarsAfterPrev: true,
        requireMss: false,
      },
    },
  ],
  filters: [],
  invalidation: null,
  requireMss: false,
  entry: {
    orderType: "fvg_midpoint_limit",
    fvgRetraceFraction: 0.5,
    limitOffsetPrice: 0,
    expiryBars: 3,
    invalidateOnSweepBreach: true,
  },
  stop: {
    mode: "sweep_extreme",
    offsetPrice: 0,
    offsetTicks: 1,
    fixedDistancePrice: 0.5,
    atrPeriod: 14,
    atrMultiple: 1.5,
    maxDistancePrice: 0.5,
  },
  target: {
    mode: "r_multiple",
    rMultiple: 1.0,
    fixedDistancePrice: 1.0,
  },
  risk: {
    startingBalanceUsd: 100,
    riskPerTradeUsd: 1,
    maxOpenPositions: 1,
    ignoreSignalsWhileActive: true,
    maxTradesPerDay: 0,
    theoreticalSizing: false,
    /** 0.005 = 200:1 retail spot gold CFD margin so 2 oz @ $3,000 ($6,000 notional) uses $30 margin on $100. */
    marginRateOverride: 0.005,
    accountCurrency: "USD",
    conversionRateToUsd: 1,
  },
  costs: {
    commissionPerUnitUsd: 0,
    slippagePrice: 0,
    dailyFinancingPerUnitUsd: 0,
    maxSpreadPrice: 0,
    candleModeSpreadPrice: 0.1,
    liquidateAtEnd: false,
  },
  unresolvedClauses: [],
};

export const EMA_CROSS_RULES: StrategyRuleSet = {
  ...ACCEPTANCE_CASE_RULES,
  priceBasis: "bid",
  direction: "both",
  sequence: [
    {
      id: "step_ema",
      label: "EMA Cross",
      maxBarsAfterPrev: null,
      condition: {
        type: "ema_cross",
        fastPeriod: 9,
        slowPeriod: 21,
        direction: "bullish",
      },
    },
  ],
  entry: {
    orderType: "market",
    fvgRetraceFraction: 0.5,
    limitOffsetPrice: 0,
    expiryBars: 1,
    invalidateOnSweepBreach: false,
  },
  stop: {
    mode: "fixed_distance",
    offsetPrice: 0,
    offsetTicks: 0,
    fixedDistancePrice: 2.0,
    atrPeriod: 14,
    atrMultiple: 1.5,
    maxDistancePrice: 0,
  },
  target: {
    mode: "r_multiple",
    rMultiple: 2.0,
    fixedDistancePrice: 4.0,
  },
  session: {
    timezone: "America/New_York",
    window: "08:00-12:00",
    label: "NY Morning",
  },
};

export const STRATEGY_EXAMPLES: StrategyExample[] = [
  {
    id: "ema-cross-bybit",
    label: "EMA 9/21 · Bybit XAUUSDT",
    tag: "Live",
    description: "Classic EMA crossover on live Bybit Gold perpetual (5m), fixed $2 stop, 2R target.",
    english:
      "On XAUUSDT 5-minute bid candles, go long when the 9 EMA crosses above the 21 EMA and short on the reverse. Enter at market. Fixed stop $2.00. Target 2R. All sessions. Risk $1 from $100.",
    presetRules: {
      ...EMA_CROSS_RULES,
      symbol: "XAUUSDT",
      session: { timezone: "UTC", window: "00:00-24:00", label: "All sessions" },
    },
  },
  {
    id: "sweep-fvg-acceptance",
    label: "Sweep + FVG (Acceptance Case)",
    tag: "Multi-step",
    description: "20-bar bullish sweep & reclaim → first bullish FVG in 5 bars → 50% limit → 1R.",
    english: ACCEPTANCE_CASE_ENGLISH,
    presetRules: ACCEPTANCE_CASE_RULES,
  },
  {
    id: "ema-cross",
    label: "EMA 9/21 Crossover",
    tag: "Trend",
    description: "Classic crossover on 5m candles, both sides, fixed $2 stop, 2R target.",
    english:
      "On XAUUSD 5-minute bid candles, go long when the 9 EMA crosses above the 21 EMA and short on the reverse. Enter at market. Fixed stop $2.00. Target 2R. Trade 08:00-12:00 New York time. Risk $1 from $100.",
    presetRules: EMA_CROSS_RULES,
  },
  {
    id: "range-breakout",
    label: "20-Bar Range Breakout",
    tag: "Breakout",
    description: "Close outside previous 20 completed bars on EURUSD 15m, max 2 trades/day.",
    english:
      "On EURUSD 15-minute bid candles, both directions, enter at market on a close outside the previous 20 completed bars. Fixed stop 0.0015. Target 2R. Risk $5 from $1000. Max 2 trades per day. All sessions.",
  },
  {
    id: "rsi-reversal",
    label: "RSI 14 Reversal",
    tag: "Mean rev.",
    description: "Wilder RSI 14 crosses back above 30 or below 70 with 1.5R target.",
    english:
      "On XAUUSD 5-minute bid candles, both directions. RSI 14 crosses back above 30 or below 70. Enter at market. Fixed stop $2.50. Target 1.5R. Risk $1 from $100. All sessions.",
  },
  {
    id: "ambiguous-sweep",
    label: "Ambiguous prompt test",
    tag: "Clarify",
    description: "Tests clarification flow — blocks running until exact rules are confirmed.",
    english: "Buy after a liquidity sweep at mid",
    isAmbiguousTest: true,
  },
];
