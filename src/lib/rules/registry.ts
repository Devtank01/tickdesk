import type { AtomicCondition } from "./schema";

export interface ConditionDefinition {
  type: AtomicCondition["type"];
  label: string;
  category: "structure" | "indicators" | "levels" | "price_action";
  definition: string;
  lookaheadSafety: string;
  exampleEnglish: string;
}

/**
 * Extensible registry of allowlisted, unit-tested conditions.
 * Add a new entry here + Zod schema variant + engine evaluator + unit test.
 */
export const CONDITION_REGISTRY: ConditionDefinition[] = [
  {
    type: "liquidity_sweep_reclaim",
    label: "Liquidity Sweep & Reclaim",
    category: "structure",
    definition:
      "Bullish: candle low trades strictly below the reference low and closes back strictly above it. Bearish: candle high trades strictly above the reference high and closes back strictly below it.",
    lookaheadSafety:
      "Uses only completed prior bars / prior completed day / prior completed session / already-confirmed swings.",
    exampleEnglish: "Sweep below the lowest low of the previous 20 completed bars and close back above.",
  },
  {
    type: "fvg_three_candle",
    label: "Three-Candle Fair Value Gap (FVG)",
    category: "structure",
    definition:
      "Bullish FVG: bar 3 low is strictly above bar 1 high. Bearish FVG: bar 3 high is strictly below bar 1 low. Gap midpoint = 50% between those edges (distinct from bid/ask mid price).",
    lookaheadSafety:
      "Only known after candle 3 closes. Optional allThreeBarsAfterPrev enforces all three candles follow the sweep candle.",
    exampleEnglish:
      "Within 5 completed bars, find the first bullish FVG whose third candle low is above the first candle high.",
  },
  {
    type: "mss_confirm",
    label: "Market Structure Shift (MSS)",
    category: "structure",
    definition:
      "Optional directional confirmation requiring a bar close beyond the opposite pre-sweep range extreme (or last confirmed swing point).",
    lookaheadSafety: "Checked only on completed bar closes after the sweep.",
    exampleEnglish: "Require MSS close above the prior 20-bar high before taking the FVG.",
  },
  {
    type: "confirmed_swing",
    label: "Confirmed Swing Point",
    category: "structure",
    definition:
      "Fractal swing low/high with `leftBars` on the left and `rightBars` on the right that are strictly higher (or lower).",
    lookaheadSafety:
      "A swing with 2 bars to its right is knowable ONLY after those 2 right bars close. Never backdated.",
    exampleEnglish: "Confirmed swing low with 2 bars left and 2 bars right.",
  },
  {
    type: "ema_cross",
    label: "EMA Crossover",
    category: "indicators",
    definition:
      "Fast exponential moving average crosses above (bullish) or below (bearish) slow EMA on bar close.",
    lookaheadSafety: "Requires slowPeriod + 5 warm-up bars; evaluated strictly on bar close.",
    exampleEnglish: "Go long when the 9 EMA crosses above the 21 EMA.",
  },
  {
    type: "sma_cross",
    label: "SMA Crossover",
    category: "indicators",
    definition:
      "Fast simple moving average crosses above or below slow SMA on completed bar close.",
    lookaheadSafety: "Requires full slowPeriod window before signaling.",
    exampleEnglish: "SMA 10 crosses above SMA 30.",
  },
  {
    type: "ma_compare",
    label: "Trend MA Filter",
    category: "indicators",
    definition: "Completed bar close is strictly above or below an EMA/SMA period.",
    lookaheadSafety: "Computed incrementally from completed closes.",
    exampleEnglish: "Filter long trades with close above EMA 200.",
  },
  {
    type: "rsi_cross",
    label: "Wilder RSI Reversal / Cross",
    category: "indicators",
    definition:
      "Wilder smoothed RSI crosses back above lower threshold (bullish) or back below upper threshold (bearish).",
    lookaheadSafety: "Uses previous completed bar RSI vs current completed bar RSI.",
    exampleEnglish: "RSI 14 crosses back above 30 or below 70.",
  },
  {
    type: "rsi_threshold",
    label: "RSI Threshold Filter",
    category: "indicators",
    definition: "Wilder RSI is currently inside or outside lower/upper bounds.",
    lookaheadSafety: "Evaluated on completed bar close.",
    exampleEnglish: "RSI 14 below 30.",
  },
  {
    type: "atr_filter",
    label: "Wilder ATR Volatility Filter",
    category: "indicators",
    definition: "Wilder Average True Range is within configured min/max price distance.",
    lookaheadSafety: "Calculated from completed prior bars only.",
    exampleEnglish: "Require ATR 14 above 0.30.",
  },
  {
    type: "range_breakout",
    label: "Range Breakout",
    category: "levels",
    definition:
      "Completed bar close exceeds highest high (bullish) or falls below lowest low (bearish) of the prior N completed bars.",
    lookaheadSafety: "Excludes the signal candle itself from the reference range.",
    exampleEnglish: "Close outside the previous 20 completed bars.",
  },
  {
    type: "prior_day_level",
    label: "Prior Trading Day High / Low",
    category: "levels",
    definition:
      "Break-and-close or sweep-and-reclaim of the previous completed trading day high/low in the configured IANA timezone.",
    lookaheadSafety: "Updates day range only after previous day completes.",
    exampleEnglish: "Sweep and reclaim the previous day high or low.",
  },
  {
    type: "session_level",
    label: "Prior Session High / Low",
    category: "levels",
    definition:
      "Break-and-close or sweep-and-reclaim of a completed session window (DST-aware IANA timezone, e.g. London 07:00-11:00).",
    lookaheadSafety: "Freezes session range only after the session window closes.",
    exampleEnglish: "Sweep the London 07:00-11:00 session low.",
  },
  {
    type: "ohlc_compare",
    label: "OHLC Comparison",
    category: "price_action",
    definition: "Direct comparison between bar OHLC fields, prior bar H/L/C, or an explicit price.",
    lookaheadSafety: "Evaluated only on the completed bar.",
    exampleEnglish: "Close > prev_high.",
  },
];

export const AMBIGUOUS_TERMS_MAP: Record<string, { term: string; question: string; options: string[] }> = {
  all_liquidity: {
    term: "all liquidity",
    question: "Which exact liquidity reference should count as a sweep level?",
    options: [
      "Prior 20 completed bars low/high",
      "Previous trading day high/low",
      "Confirmed swing point (2L/2R)",
      "Specific session range (e.g. London)",
    ],
  },
  strong_candle: {
    term: "strong candle",
    question: "How do you define a 'strong candle' mathematically?",
    options: [
      "Body >= 65% of range",
      "Close beyond prior bar high/low",
      "Range >= 1.5× ATR(14)",
    ],
  },
  mid: {
    term: "at mid",
    question:
      "Does 'mid' mean the 50% midpoint of a fair value gap / range, or the midpoint between bid and ask quotes? (Note: TickDesk never fills orders at bid/ask mid — fills always use ask for buys and bid for sells.)",
    options: [
      "50% midpoint limit of a bullish/bearish FVG",
      "Market entry on next executable ask/bid quote",
      "Use mid-price candles for signals only",
    ],
  },
  mss: {
    term: "mss",
    question: "How should Market Structure Shift (MSS) be defined?",
    options: [
      "No MSS filter",
      "Close beyond opposite extreme of the pre-sweep range",
      "Close beyond last confirmed swing (2L/2R)",
    ],
  },
  liquidity_sweep_unbounded: {
    term: "liquidity sweep",
    question: "What lookback defines the swept level?",
    options: [
      "Lowest low / highest high of previous 20 completed bars",
      "Previous trading day high/low (PDH/PDL)",
      "Confirmed swing point (2 bars left / 2 bars right)",
    ],
  },
};
