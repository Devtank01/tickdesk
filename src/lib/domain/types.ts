export type SymbolCode =
  | "XAUUSDT"
  | "XAGUSDT"
  | "XAUTUSDT"
  | "PAXGUSDT"
  | "BTCUSDT"
  | "ETHUSDT"
  | "XAUUSD"
  | "XAGUSD"
  | "EURUSD"
  | "GBPUSD";

export type Timeframe = "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1D";

export type DisplayTimezone =
  | "Asia/Kolkata"
  | "UTC"
  | "America/New_York"
  | "Europe/London";

export type DataSourceType =
  | "bybit_live"
  | "csv_ticks"
  | "csv_candles"
  | "synthetic_demo";

export type DataMode = "tick" | "approximate_candle";

export type CoverageStatus = "complete" | "partial" | "unknown";

export type PriceBasis = "bid" | "ask" | "mid";

export type Side = "long" | "short";

export type RunStatus =
  | "queued"
  | "running"
  | "completed"
  | "cancelled"
  | "failed";

export type ParserMode = "gemini" | "local" | "manual";

export interface InstrumentSpec {
  symbol: SymbolCode;
  displayName: string;
  shortName: string;
  assetClass: "metal" | "fx" | "crypto";
  /** Source provider tag for honest symbol labelling. */
  provider?: "bybit_linear" | "csv_spot";
  /** Legacy CSV scaling factor for integer exports (optional). */
  dukascopyBi5Scale: number;
  /** Minimum quoted price increment used by the strategy engine (e.g., 0.01 for XAUUSD). */
  tickSize: string;
  /** Display decimal places for prices. */
  displayDecimals: number;
  /** Base units per 1.0 lot/unit (1 oz for XAUUSD spot, 100000 for FX standard lot). */
  contractSize: string;
  /** Volume rounding step (always rounded down). */
  lotStep: string;
  /** Minimum executable volume. */
  minVolume: string;
  /** Volume unit label shown in UI. */
  volumeUnit: string;
  baseCurrency: string;
  quoteCurrency: string;
  /** Default margin fraction (0.05 = 20:1 leverage). */
  defaultMarginRate: string;
  /** Plausible price sanity range for scale validation. */
  sanityMin: number;
  sanityMax: number;
  /** Has this symbol been independently verified against a real Dukascopy export? */
  verified: boolean;
  verificationNote: string;
  /** Daily rollover break in America/New_York hour (17 means 17:00-18:00 NY break). */
  dailyBreakNyHour: number | null;
}

/**
 * Chronological quote tick. Prices are exact decimal numbers stored as strings
 * or scaled integer points in engine internals. For high-throughput parsing,
 * `bidInt`/`askInt` are scaled by `priceScale` (integer ticks).
 */
export interface Tick {
  /** UTC epoch milliseconds. */
  ts: number;
  /** Source sequence index preserving distinct ticks with identical timestamps. */
  seq: number;
  bid: number;
  ask: number;
  bidVol?: number;
  askVol?: number;
}

/** Compact serialized tick tuple: [tsMs, seq, bid, ask, bidVol, askVol] */
export type CompactTick = [number, number, number, number, number, number];

export interface Candle {
  /** Bar open timestamp in UTC epoch milliseconds. */
  openTime: number;
  /** Bar close timestamp (exclusive) in UTC epoch milliseconds. */
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  tickCount: number;
  /** Optional synthetic/approximate spread when loaded from candle CSV. */
  spread?: number;
  isComplete: boolean;
}

export interface CoverageGap {
  startUtc: string;
  endUtc: string;
  durationMinutes: number;
  classification: "missing_open_market" | "gap_over_threshold" | "unknown_holiday";
}

export interface CoverageReport {
  status: CoverageStatus;
  method: "ny_weekly_calendar_v1" | "unknown";
  expectedOpenHours: number;
  observedHours: number;
  emptyOpenHours: number;
  firstTickUtc: string | null;
  lastTickUtc: string | null;
  tickCount: number;
  rejectedRows: number;
  duplicateTimestampCount: number;
  outOfOrderCount: number;
  impossibleQuoteCount: number;
  scaleErrorCount: number;
  maxGapSeconds: number;
  gaps: CoverageGap[];
  warnings: string[];
  notes: string[];
}

export interface EvidenceItem {
  id: string;
  kind:
    | "sweep"
    | "fvg"
    | "mss"
    | "swing"
    | "ema_cross"
    | "sma_cross"
    | "rsi"
    | "atr"
    | "breakout"
    | "prior_day"
    | "session_level"
    | "ohlc"
    | "limit_placed"
    | "entry_filled"
    | "exit_hit"
    | "filter_pass";
  title: string;
  detail: string;
  timestampUtc: string;
  price?: string;
}

export interface ChartOverlayData {
  priorLevel?: {
    label: string;
    price: number;
    startTime: number;
    endTime: number;
  };
  sweepPoint?: {
    label: string;
    time: number;
    price: number;
    direction: Side;
  };
  fvgZone?: {
    label: string;
    startTime: number;
    endTime: number;
    low: number;
    high: number;
    midpoint: number;
    direction: Side;
  };
  limitOrder?: {
    placedTime: number;
    endTime: number;
    price: number;
    direction: Side;
    filled: boolean;
  };
}

export interface TradeRecord {
  tradeSeq: number;
  chunkIndex: number;
  side: Side;
  status: "closed" | "open";
  signalUtc: string;
  entryUtc: string;
  exitUtc: string | null;
  entryPrice: string;
  stopLoss: string;
  takeProfit: string;
  exitPrice: string | null;
  sizeUnits: string;
  volumeUnit: string;
  plannedRiskUsd: string;
  realizedRiskUsd: string;
  grossPnlUsd: string;
  commissionUsd: string;
  slippageUsd: string;
  financingUsd: string;
  netPnlUsd: string;
  realizedR: string | null;
  runningBalanceUsd: string;
  mfeUsd: string;
  maeUsd: string;
  holdingSeconds: number;
  entrySpread: string;
  entryReason: string;
  exitReason: string | null;
  sameBarAmbiguity: boolean;
  riskTargetRatioLabel: string;
  evidence: EvidenceItem[];
  overlay: ChartOverlayData;
}

export interface SkippedSignal {
  seq: number;
  timestampUtc: string;
  category:
    | "max_stop_distance_exceeded"
    | "min_size_exceeded"
    | "insufficient_margin"
    | "insufficient_risk_budget"
    | "spread_cap_exceeded"
    | "session_filter"
    | "daily_trade_limit"
    | "position_busy"
    | "limit_expired"
    | "invalidated"
    | "stop_wrong_side"
    | "invalid_price"
    | "gap_cancelled"
    | "double_sweep_ignored";
  message: string;
  details: Record<string, string | number | boolean | null>;
}

export interface RunEventLog {
  eventSeq: number;
  level: "info" | "warning" | "skip" | "error" | "checkpoint";
  category: string;
  message: string;
  eventUtc: string | null;
  details?: Record<string, unknown>;
}

export interface EquityPoint {
  ts: number;
  balance: number;
  equity: number;
  drawdownUsd: number;
  drawdownPct: number;
  tradeSeq: number | null;
}

export interface BacktestStats {
  startingBalance: string;
  endingBalance: string;
  endingEquity: string;
  grossProfit: string;
  grossLoss: string;
  totalCommission: string;
  totalSlippage: string;
  totalFinancing: string;
  totalCosts: string;
  netRealizedPnl: string;
  openPnl: string;
  returnPct: string;
  closedTrades: number;
  openTrades: number;
  wins: number;
  losses: number;
  breakevens: number;
  longCount: number;
  shortCount: number;
  winRatePct: string | null;
  winRateNote: string;
  avgWinUsd: string | null;
  avgLossUsd: string | null;
  bestTradeUsd: string | null;
  worstTradeUsd: string | null;
  avgRealizedR: string | null;
  expectancyUsd: string | null;
  profitFactor: string | null;
  profitFactorNote: string;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  avgHoldingSeconds: number | null;
  exposurePct: string;
  maxDrawdownEquityUsd: string;
  maxDrawdownEquityPct: string;
  maxDrawdownClosedUsd: string;
  maxDrawdownClosedPct: string;
  immediateStops: number;
  overRiskLosses: number;
  sameBarAmbiguities: number;
  meanEntrySpread: string | null;
  skippedSignalsCount: number;
  reconciliationDiffUsd: string;
}

export interface BreakdownBucket {
  key: string;
  label: string;
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number | null;
  netPnl: number;
  avgR: number | null;
  profitFactor: number | null;
}

export interface MonthlyHeatmapCell {
  year: number;
  month: number; // 1..12
  label: string;
  trades: number;
  wins: number;
  losses: number;
  netPnl: number;
  closingBalance: number;
  returnPct: number;
}

export interface BacktestBreakdowns {
  byMonth: MonthlyHeatmapCell[];
  byDayOfWeek: BreakdownBucket[];
  byHour: BreakdownBucket[];
  bySession: BreakdownBucket[];
  byDirection: BreakdownBucket[];
  skippedByCategory: { category: string; count: number; sample?: SkippedSignal }[];
}

export interface EngineAssumptions {
  engineVersion: string;
  dataMode: DataMode;
  sourceType: DataSourceType;
  isSynthetic: boolean;
  isPartialData: boolean;
  approximateCandleSpread: string;
  sameBarPolicy: "stop_first_conservative";
  gapFillPolicy: "limit_price_or_first_quote";
  liquidateAtEnd: boolean;
  theoreticalSizing: boolean;
  displayTimezone: DisplayTimezone;
}

export interface ClauseMapping {
  clause: string;
  mappedTo: string | null;
  status: "mapped" | "defaulted" | "unresolved" | "unsupported";
  note: string;
}

export interface ClarificationQuestion {
  id: string;
  field: string;
  question: string;
  options: string[];
  reason: string;
}

export interface RuleDiffItem {
  path: string;
  label: string;
  before: string;
  after: string;
}

export interface DatasetSummary {
  id: string;
  label: string;
  symbol: SymbolCode;
  sourceType: DataSourceType;
  dataMode: DataMode;
  fileName: string | null;
  fileSizeBytes: number;
  sha256: string;
  timezoneConfirmed: string;
  priceScale: number;
  firstTickUtc: string | null;
  lastTickUtc: string | null;
  tickCount: number;
  rejectedRows: number;
  duplicateTimestampCount: number;
  coverageStatus: CoverageStatus;
  coverageReport: CoverageReport;
  createdAt: string;
}

export interface StrategyVersionSummary {
  id: string;
  strategyId: string;
  versionNumber: number;
  parentVersionId: string | null;
  schemaVersion: string;
  originalText: string;
  followUpInstruction: string | null;
  parserMode: ParserMode;
  parserModel: string | null;
  rules: import("@/lib/rules/schema").StrategyRuleSet;
  clauses: ClauseMapping[];
  clarifications: ClarificationQuestion[];
  diff: RuleDiffItem[];
  summaryLines: string[];
  confirmed: boolean;
  confirmedAt: string | null;
  createdAt: string;
}

export interface StrategySummary {
  id: string;
  name: string;
  symbol: SymbolCode;
  timeframe: Timeframe;
  latestVersion: number;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  versions?: StrategyVersionSummary[];
}

export interface RunSummary {
  id: string;
  runNumber: number;
  strategyId: string | null;
  strategyVersionId: string | null;
  datasetId: string | null;
  workflowRunId: string | null;
  status: RunStatus;
  cancelRequested: boolean;
  isSynthetic: boolean;
  isPartialData: boolean;
  allowPartialRun: boolean;
  dataMode: DataMode;
  symbol: SymbolCode;
  timeframe: Timeframe;
  startDateUtc: string;
  endDateUtc: string;
  warmupBars: number;
  engineVersion: string;
  inputHash: string;
  frozenRules: import("@/lib/rules/schema").StrategyRuleSet;
  frozenAssumptions: EngineAssumptions;
  progressPct: number;
  progressMessage: string;
  chunksTotal: number;
  chunksCompleted: number;
  summaryStats: BacktestStats | null;
  breakdowns: BacktestBreakdowns | null;
  coverage: CoverageReport | null;
  equitySeries: EquityPoint[];
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RunDetail extends RunSummary {
  trades: TradeRecord[];
  events: RunEventLog[];
  skipped: SkippedSignal[];
  candles: Candle[];
  datasetLabel: string | null;
  sourceType: DataSourceType;
  strategyName: string | null;
  strategyVersionNumber: number | null;
  originalText: string | null;
}
