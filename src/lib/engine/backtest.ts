import { D, Decimal, roundDownToStep, roundDownToTick, roundUpToTick, toExactString } from "@/lib/domain/decimal";
import { getInstrument, TIMEFRAME_MS } from "@/lib/domain/instruments";
import { getLocalParts, isWithinSession } from "@/lib/domain/time";
import type {
  BacktestBreakdowns,
  BacktestStats,
  Candle,
  ChartOverlayData,
  DataMode,
  DisplayTimezone,
  EquityPoint,
  EvidenceItem,
  RunEventLog,
  Side,
  SkippedSignal,
  Tick,
  TradeRecord,
} from "@/lib/domain/types";
import { getAllAtomics, isLogicalExpr, validateStrategyRules, type AtomicCondition, type ConditionExpr, type StrategyRuleSet } from "@/lib/rules/schema";
import {
  createIndicatorState,
  updateIndicators,
  type IndicatorState,
  type IndicatorUpdateConfig,
} from "./indicators";
import { computeBacktestStats } from "./stats";

export const ENGINE_VERSION = "tickdesk-engine@1.0.0";

interface ActiveStepState {
  side: Side;
  stepIndex: number;
  lastStepBarIndex: number;
  sweepBarIndex: number;
  sweepTime: number;
  sweepLow: number;
  sweepHigh: number;
  refLevel: number;
  oppositeExtreme: number;
  mssConfirmed: boolean;
  fvgLow: number | null;
  fvgHigh: number | null;
  fvgStartTime: number | null;
  fvgConfirmTime: number | null;
  fvgMidpoint: number | null;
  evidence: EvidenceItem[];
}

interface PendingOrderState {
  side: Side;
  orderType: "market" | "fvg_midpoint_limit" | "fixed_offset_limit";
  limitPrice: string | null;
  anchorWick: number;
  signalUtc: string;
  signalBarIndex: number;
  placedAtMs: number;
  expiryAtBarIndex: number;
  invalidateOnSweepBreach: boolean;
  sweepExtreme: number;
  evidence: EvidenceItem[];
  overlay: ChartOverlayData;
}

interface OpenPositionState {
  tradeSeq: number;
  chunkIndex: number;
  side: Side;
  signalUtc: string;
  entryUtc: string;
  entryTsMs: number;
  entryPrice: string;
  stopLoss: string;
  takeProfit: string;
  sizeUnits: string;
  volumeUnit: string;
  plannedRiskUsd: string;
  realizedRiskUsd: string;
  commissionEntryUsd: string;
  slippageEntryUsd: string;
  financingUsd: string;
  entrySpread: string;
  entryReason: string;
  sameBarAmbiguity: boolean;
  riskTargetRatioLabel: string;
  mfeUsd: string;
  maeUsd: string;
  evidence: EvidenceItem[];
  overlay: ChartOverlayData;
  lastFinancingDateKey: string;
}

/**
 * Pure JSON-serializable checkpoint enabling atomic multi-chunk replay on Vercel Workflows.
 * Retrying a chunk whose `chunkIndex <= lastProcessedChunkIndex` is a safe no-op!
 */
export interface EngineCheckpoint {
  lastProcessedChunkIndex: number;
  barIndex: number;
  activeBar: Candle | null;
  recentBars: Candle[];
  lastTickTs: number | null;
  lastTickBid: number | null;
  lastTickAsk: number | null;
  currentDayKey: string | null;
  currentDayRange: { high: number; low: number } | null;
  prevDayRange: { high: number; low: number } | null;
  sessionActive: boolean;
  currentSessionRange: { high: number; low: number } | null;
  prevSessionRange: { high: number; low: number } | null;
  indicators: IndicatorState;
  activeSetup: ActiveStepState | null;
  pendingOrder: PendingOrderState | null;
  openPosition: OpenPositionState | null;
  balanceUsd: string;
  peakEquityUsd: string;
  maxDrawdownEquityUsd: string;
  maxDrawdownEquityPct: string;
  peakClosedBalanceUsd: string;
  maxDrawdownClosedUsd: string;
  maxDrawdownClosedPct: string;
  tradeSeqCounter: number;
  skipSeqCounter: number;
  eventSeqCounter: number;
  dailyEntryCounts: Record<string, number>;
  trades: TradeRecord[];
  skipped: SkippedSignal[];
  events: RunEventLog[];
  equitySeries: EquityPoint[];
  /** Chart candles accumulated during replay (separate from trading precision!). */
  chartCandles: Candle[];
  rangeStartMs: number | null;
  rangeEndMs: number | null;
}

export interface EngineRunOptions {
  dataMode: DataMode;
  displayTimezone?: DisplayTimezone;
  /** Optional window start UTC ms: warm-up ticks before this update indicators only, never trade! */
  tradeWindowStartMs?: number;
  /** Optional hard cap on retained chart candles (display only — never affects trading!). */
  maxChartCandles?: number;
  /** Optional hard cap on retained equity samples (drawdown is still computed per-tick BEFORE sampling!). */
  maxEquityPoints?: number;
}

export interface EngineOutput {
  checkpoint: EngineCheckpoint;
  stats: BacktestStats;
  breakdowns: BacktestBreakdowns;
  trades: TradeRecord[];
  skipped: SkippedSignal[];
  events: RunEventLog[];
  equitySeries: EquityPoint[];
  chartCandles: Candle[];
}

export function createInitialCheckpoint(rules: StrategyRuleSet): EngineCheckpoint {
  const startBal = toExactString(D(rules.risk.startingBalanceUsd), 6);
  return {
    lastProcessedChunkIndex: -1,
    barIndex: 0,
    activeBar: null,
    recentBars: [],
    lastTickTs: null,
    lastTickBid: null,
    lastTickAsk: null,
    currentDayKey: null,
    currentDayRange: null,
    prevDayRange: null,
    sessionActive: false,
    currentSessionRange: null,
    prevSessionRange: null,
    indicators: createIndicatorState(),
    activeSetup: null,
    pendingOrder: null,
    openPosition: null,
    balanceUsd: startBal,
    peakEquityUsd: startBal,
    maxDrawdownEquityUsd: "0",
    maxDrawdownEquityPct: "0",
    peakClosedBalanceUsd: startBal,
    maxDrawdownClosedUsd: "0",
    maxDrawdownClosedPct: "0",
    tradeSeqCounter: 0,
    skipSeqCounter: 0,
    eventSeqCounter: 0,
    dailyEntryCounts: {},
    trades: [],
    skipped: [],
    events: [],
    equitySeries: [],
    chartCandles: [],
    rangeStartMs: null,
    rangeEndMs: null,
  };
}

function buildIndicatorConfig(rules: StrategyRuleSet): IndicatorUpdateConfig {
  const ema = new Set<number>();
  const sma = new Set<number>();
  const rsi = new Set<number>();
  const atr = new Set<number>();
  const swingPairs: { left: number; right: number }[] = [];

  for (const a of getAllAtomics(rules)) {
    if (a.type === "ema_cross") {
      ema.add(a.fastPeriod);
      ema.add(a.slowPeriod);
    } else if (a.type === "sma_cross") {
      sma.add(a.fastPeriod);
      sma.add(a.slowPeriod);
    } else if (a.type === "ma_compare") {
      if (a.kind === "ema") ema.add(a.period);
      else sma.add(a.period);
    } else if (a.type === "rsi_cross" || a.type === "rsi_threshold") {
      rsi.add(a.period);
    } else if (a.type === "atr_filter") {
      atr.add(a.period);
    } else if (a.type === "confirmed_swing") {
      swingPairs.push({ left: a.leftBars, right: a.rightBars });
    } else if (a.type === "liquidity_sweep_reclaim" && a.reference === "confirmed_swing") {
      swingPairs.push({ left: a.swingLeftBars, right: a.swingRightBars });
    }
  }
  if (rules.stop.mode === "atr_multiple") atr.add(rules.stop.atrPeriod);

  return {
    emaPeriods: [...ema],
    smaPeriods: [...sma],
    rsiPeriods: [...rsi],
    atrPeriods: [...atr],
    swingPairs,
  };
}

function maxLookbackNeeded(rules: StrategyRuleSet): number {
  let m = 25;
  for (const a of getAllAtomics(rules)) {
    if ("lookbackBars" in a) m = Math.max(m, a.lookbackBars + 5);
  }
  return Math.min(m, 520);
}

function pushEvent(
  cp: EngineCheckpoint,
  level: RunEventLog["level"],
  category: string,
  message: string,
  eventUtc: string | null,
  details?: Record<string, unknown>
): void {
  if (cp.events.length >= 2000) return;
  cp.eventSeqCounter += 1;
  cp.events.push({
    eventSeq: cp.eventSeqCounter,
    level,
    category,
    message,
    eventUtc,
    details,
  });
}

function pushSkip(
  cp: EngineCheckpoint,
  timestampUtc: string,
  category: SkippedSignal["category"],
  message: string,
  details: SkippedSignal["details"] = {}
): void {
  cp.skipSeqCounter += 1;
  cp.skipped.push({ seq: cp.skipSeqCounter, timestampUtc, category, message, details });
  pushEvent(cp, "skip", category, message, timestampUtc, details);
}

function updateDrawdownEquity(cp: EngineCheckpoint, equity: Decimal, ts: number, tradeSeq: number | null, maxEquityPoints: number): void {
  const peak = D(cp.peakEquityUsd);
  let newPeak = peak;
  if (equity.gt(peak)) {
    newPeak = equity;
    cp.peakEquityUsd = toExactString(newPeak, 6);
  }
  const ddUsd = newPeak.sub(equity);
  const ddPct = newPeak.gt(0) ? ddUsd.div(newPeak).mul(100) : D(0);
  if (ddUsd.gt(cp.maxDrawdownEquityUsd)) cp.maxDrawdownEquityUsd = toExactString(ddUsd, 6);
  if (ddPct.gt(cp.maxDrawdownEquityPct)) cp.maxDrawdownEquityPct = toExactString(ddPct, 4);

  if (cp.equitySeries.length === 0 || tradeSeq !== null || cp.equitySeries.length < maxEquityPoints) {
    const last = cp.equitySeries.at(-1);
    const shouldAppend =
      !last || tradeSeq !== null || ts - last.ts >= 60_000 || Math.abs(last.equity - Number(equity.toFixed(4))) > 0.0001;
    if (shouldAppend) {
      cp.equitySeries.push({
        ts,
        balance: Number(D(cp.balanceUsd).toFixed(4)),
        equity: Number(equity.toFixed(4)),
        drawdownUsd: Number(ddUsd.neg().toFixed(4)),
        drawdownPct: Number(ddPct.neg().toFixed(4)),
        tradeSeq,
      });
      if (cp.equitySeries.length > maxEquityPoints * 1.4) {
        // Keep trade points verbatim; thin non-trade points evenly without affecting maxDrawdown!
        const tradePts = cp.equitySeries.filter((p) => p.tradeSeq !== null);
        const nonTrade = cp.equitySeries.filter((p) => p.tradeSeq === null);
        const keep = Math.max(200, maxEquityPoints - tradePts.length);
        const stride = Math.ceil(nonTrade.length / keep);
        const sampled = nonTrade.filter((_, i) => i % stride === 0 || i === nonTrade.length - 1);
        cp.equitySeries = [...tradePts, ...sampled].sort((a, b) => a.ts - b.ts);
      }
    }
  }
}

function updateDrawdownClosed(cp: EngineCheckpoint, closedBalance: Decimal): void {
  const peak = D(cp.peakClosedBalanceUsd);
  let newPeak = peak;
  if (closedBalance.gt(peak)) {
    newPeak = closedBalance;
    cp.peakClosedBalanceUsd = toExactString(newPeak, 6);
  }
  const ddUsd = newPeak.sub(closedBalance);
  const ddPct = newPeak.gt(0) ? ddUsd.div(newPeak).mul(100) : D(0);
  if (ddUsd.gt(cp.maxDrawdownClosedUsd)) cp.maxDrawdownClosedUsd = toExactString(ddUsd, 6);
  if (ddPct.gt(cp.maxDrawdownClosedPct)) cp.maxDrawdownClosedPct = toExactString(ddPct, 4);
}

interface EvalMatch {
  matched: boolean;
  side: Side | null;
  refLevel?: number;
  oppositeExtreme?: number;
  fvgLow?: number;
  fvgHigh?: number;
  fvgStartTime?: number;
  fvgMidpoint?: number;
  evidence?: EvidenceItem;
}

function evalAtomic(
  cond: AtomicCondition,
  cp: EngineCheckpoint,
  bar: Candle,
  priorBars: Candle[],
  sideHint: Side | null,
  rules: StrategyRuleSet
): EvalMatch {
  const ind = cp.indicators;
  const spec = getInstrument(rules.symbol);
  const closeIso = new Date(bar.closeTime).toISOString();
  const prevBar = priorBars.at(-1) ?? null;

  switch (cond.type) {
    case "ohlc_compare": {
      const lv = bar[cond.left];
      let rv = 0;
      if (cond.right === "price") rv = cond.priceValue ?? 0;
      else if (cond.right === "prev_high") {
        if (!prevBar) return { matched: false, side: null };
        rv = prevBar.high;
      } else if (cond.right === "prev_low") {
        if (!prevBar) return { matched: false, side: null };
        rv = prevBar.low;
      } else if (cond.right === "prev_close") {
        if (!prevBar) return { matched: false, side: null };
        rv = prevBar.close;
      } else rv = bar[cond.right];
      const ok =
        cond.op === ">" ? lv > rv : cond.op === ">=" ? lv >= rv : cond.op === "<" ? lv < rv : lv <= rv;
      return {
        matched: ok,
        side: sideHint ?? (rules.direction === "short" ? "short" : "long"),
        evidence: ok
          ? {
              id: `ohlc_${cp.barIndex}`,
              kind: "ohlc",
              title: "OHLC condition met",
              detail: `${cond.left} (${lv.toFixed(spec.displayDecimals)}) ${cond.op} ${cond.right} (${rv.toFixed(spec.displayDecimals)}).`,
              timestampUtc: closeIso,
              price: lv.toFixed(spec.displayDecimals),
            }
          : undefined,
      };
    }

    case "ema_cross":
    case "sma_cross": {
      if (ind.count <= cond.slowPeriod) return { matched: false, side: null };
      const mapNow = cond.type === "ema_cross" ? ind.ema : ind.sma;
      const mapPrev = cond.type === "ema_cross" ? ind.prevEma : ind.prevSma;
      const fNow = mapNow[cond.fastPeriod];
      const sNow = mapNow[cond.slowPeriod];
      const fPrev = mapPrev[cond.fastPeriod];
      const sPrev = mapPrev[cond.slowPeriod];
      if (fNow === undefined || sNow === undefined || fPrev === undefined || sPrev === undefined) {
        return { matched: false, side: null };
      }
      const bullCross = fPrev <= sPrev && fNow > sNow;
      const bearCross = fPrev >= sPrev && fNow < sNow;
      const wantLong = rules.direction === "both" || rules.direction === "long";
      const wantShort = rules.direction === "both" || rules.direction === "short";
      const matchedSide: Side | null =
        bullCross && wantLong && (sideHint === null || sideHint === "long")
          ? "long"
          : bearCross && wantShort && (sideHint === null || sideHint === "short")
            ? "short"
            : null;
      if (!matchedSide) return { matched: false, side: null };
      const kindLabel = cond.type === "ema_cross" ? "EMA" : "SMA";
      return {
        matched: true,
        side: matchedSide,
        evidence: {
          id: `${cond.type}_${cp.barIndex}`,
          kind: cond.type,
          title: `${kindLabel} ${cond.fastPeriod}/${cond.slowPeriod} ${matchedSide === "long" ? "bullish" : "bearish"} cross`,
          detail: `${kindLabel} ${cond.fastPeriod} (${fNow.toFixed(spec.displayDecimals)}) crossed ${matchedSide === "long" ? "above" : "below"} ${kindLabel} ${cond.slowPeriod} (${sNow.toFixed(spec.displayDecimals)}) on bar close.`,
          timestampUtc: closeIso,
          price: bar.close.toFixed(spec.displayDecimals),
        },
      };
    }

    case "ma_compare": {
      const m = cond.kind === "ema" ? ind.ema[cond.period] : ind.sma[cond.period];
      if (m === undefined || ind.count < cond.period) return { matched: false, side: null };
      const effectiveSide = sideHint ?? (rules.direction === "short" ? "short" : "long");
      const ok = effectiveSide === "long" ? bar.close > m : bar.close < m;
      return {
        matched: ok,
        side: ok ? effectiveSide : null,
        evidence: ok
          ? {
              id: `ma_cmp_${cp.barIndex}`,
              kind: "filter_pass",
              title: `${cond.kind.toUpperCase()} ${cond.period} trend filter passed`,
              detail: `Close ${bar.close.toFixed(spec.displayDecimals)} is ${effectiveSide === "long" ? "above" : "below"} ${cond.kind.toUpperCase()} ${cond.period} (${m.toFixed(spec.displayDecimals)}).`,
              timestampUtc: closeIso,
            }
          : undefined,
      };
    }

    case "rsi_cross":
    case "rsi_threshold": {
      const rec = ind.rsi[cond.period];
      if (!rec || rec.value === null) return { matched: false, side: null };
      const cur = rec.value;
      const prev = rec.prevValue;
      const wantLong = rules.direction === "both" || rules.direction === "long";
      const wantShort = rules.direction === "both" || rules.direction === "short";
      let matchedSide: Side | null = null;
      if (cond.type === "rsi_cross" && prev !== null) {
        if (prev <= cond.lower && cur > cond.lower && wantLong) matchedSide = "long";
        else if (prev >= cond.upper && cur < cond.upper && wantShort) matchedSide = "short";
      } else if (cond.type === "rsi_threshold") {
        if (cur <= cond.lower && wantLong) matchedSide = "long";
        else if (cur >= cond.upper && wantShort) matchedSide = "short";
      }
      if (!matchedSide || (sideHint && sideHint !== matchedSide)) return { matched: false, side: null };
      return {
        matched: true,
        side: matchedSide,
        evidence: {
          id: `rsi_${cp.barIndex}`,
          kind: "rsi",
          title: `Wilder RSI(${cond.period}) ${matchedSide === "long" ? "bullish" : "bearish"} trigger`,
          detail: `RSI moved from ${prev !== null ? prev.toFixed(2) : "—"} to ${cur.toFixed(2)} (levels ${cond.lower}/${cond.upper}).`,
          timestampUtc: closeIso,
        },
      };
    }

    case "atr_filter": {
      const rec = ind.atr[cond.period];
      if (!rec || rec.value === null) return { matched: false, side: null };
      const okMin = cond.minAtr === undefined || rec.value >= cond.minAtr;
      const okMax = cond.maxAtr === undefined || rec.value <= cond.maxAtr;
      return {
        matched: okMin && okMax,
        side: sideHint,
        evidence:
          okMin && okMax
            ? {
                id: `atr_${cp.barIndex}`,
                kind: "atr",
                title: `ATR(${cond.period}) filter passed`,
                detail: `ATR ${rec.value.toFixed(spec.displayDecimals)} within configured bounds.`,
                timestampUtc: closeIso,
              }
            : undefined,
      };
    }

    case "range_breakout": {
      if (priorBars.length < cond.lookbackBars) return { matched: false, side: null };
      const slice = priorBars.slice(-cond.lookbackBars);
      const hi = Math.max(...slice.map((b) => b.high));
      const lo = Math.min(...slice.map((b) => b.low));
      const wantLong = (cond.direction === "both" || cond.direction === "bullish") && (rules.direction === "both" || rules.direction === "long");
      const wantShort = (cond.direction === "both" || cond.direction === "bearish") && (rules.direction === "both" || rules.direction === "short");
      const matchedSide: Side | null =
        bar.close > hi && wantLong ? "long" : bar.close < lo && wantShort ? "short" : null;
      if (!matchedSide) return { matched: false, side: null };
      return {
        matched: true,
        side: matchedSide,
        refLevel: matchedSide === "long" ? hi : lo,
        evidence: {
          id: `brk_${cp.barIndex}`,
          kind: "breakout",
          title: `${cond.lookbackBars}-bar ${matchedSide === "long" ? "upside" : "downside"} breakout`,
          detail: `Close ${bar.close.toFixed(spec.displayDecimals)} broke ${matchedSide === "long" ? "above prior high" : "below prior low"} ${((matchedSide === "long" ? hi : lo)).toFixed(spec.displayDecimals)}.`,
          timestampUtc: closeIso,
          price: bar.close.toFixed(spec.displayDecimals),
        },
      };
    }

    case "prior_day_level": {
      if (!cp.prevDayRange) return { matched: false, side: null };
      const { high: pdh, low: pdl } = cp.prevDayRange;
      const wantLong = (cond.direction === "both" || cond.direction === "bullish") && (rules.direction === "both" || rules.direction === "long");
      const wantShort = (cond.direction === "both" || cond.direction === "bearish") && (rules.direction === "both" || rules.direction === "short");
      let matchedSide: Side | null = null;
      if (cond.mode === "sweep_reclaim") {
        if (bar.low < pdl && bar.close > pdl && wantLong) matchedSide = "long";
        else if (bar.high > pdh && bar.close < pdh && wantShort) matchedSide = "short";
      } else {
        if (bar.close > pdh && wantLong) matchedSide = "long";
        else if (bar.close < pdl && wantShort) matchedSide = "short";
      }
      if (!matchedSide) return { matched: false, side: null };
      return {
        matched: true,
        side: matchedSide,
        refLevel: matchedSide === "long" ? pdl : pdh,
        oppositeExtreme: matchedSide === "long" ? pdh : pdl,
        evidence: {
          id: `pdl_${cp.barIndex}`,
          kind: "prior_day",
          title: `Prior day ${cond.mode === "sweep_reclaim" ? "sweep & reclaim" : "break"}`,
          detail: `PDH=${pdh.toFixed(spec.displayDecimals)}, PDL=${pdl.toFixed(spec.displayDecimals)}, bar close=${bar.close.toFixed(spec.displayDecimals)}.`,
          timestampUtc: closeIso,
        },
      };
    }

    case "session_level": {
      if (!cp.prevSessionRange) return { matched: false, side: null };
      const { high: sh, low: sl } = cp.prevSessionRange;
      const wantLong = (cond.direction === "both" || cond.direction === "bullish") && (rules.direction === "both" || rules.direction === "long");
      const wantShort = (cond.direction === "both" || cond.direction === "bearish") && (rules.direction === "both" || rules.direction === "short");
      let matchedSide: Side | null = null;
      if (cond.mode === "sweep_reclaim") {
        if (bar.low < sl && bar.close > sl && wantLong) matchedSide = "long";
        else if (bar.high > sh && bar.close < sh && wantShort) matchedSide = "short";
      } else {
        if (bar.close > sh && wantLong) matchedSide = "long";
        else if (bar.close < sl && wantShort) matchedSide = "short";
      }
      if (!matchedSide) return { matched: false, side: null };
      return {
        matched: true,
        side: matchedSide,
        refLevel: matchedSide === "long" ? sl : sh,
        oppositeExtreme: matchedSide === "long" ? sh : sl,
        evidence: {
          id: `sess_${cp.barIndex}`,
          kind: "session_level",
          title: `Prior session ${cond.sessionWindow} ${cond.mode === "sweep_reclaim" ? "sweep" : "break"}`,
          detail: `Range ${sl.toFixed(spec.displayDecimals)}–${sh.toFixed(spec.displayDecimals)}.`,
          timestampUtc: closeIso,
        },
      };
    }

    case "confirmed_swing": {
      const sLow = ind.lastConfirmedSwingLow;
      const sHigh = ind.lastConfirmedSwingHigh;
      if (cond.action === "formed") {
        const matchedLow = cond.kind === "swing_low" && sLow && sLow.confirmedAtBarIndex === cp.barIndex;
        const matchedHigh = cond.kind === "swing_high" && sHigh && sHigh.confirmedAtBarIndex === cp.barIndex;
        if (!matchedLow && !matchedHigh) return { matched: false, side: null };
        const side: Side = matchedLow ? "long" : "short";
        const piv = matchedLow ? sLow! : sHigh!;
        return {
          matched: true,
          side,
          refLevel: piv.price,
          evidence: {
            id: `swing_${cp.barIndex}`,
            kind: "swing",
            title: `Confirmed ${cond.kind === "swing_low" ? "swing low" : "swing high"}`,
            detail: `Pivot ${piv.price.toFixed(spec.displayDecimals)} confirmed after ${cond.rightBars} right bar(s) closed (zero lookahead).`,
            timestampUtc: closeIso,
            price: piv.price.toFixed(spec.displayDecimals),
          },
        };
      }
      if (cond.kind === "swing_low" && sLow && bar.low < sLow.price && bar.close > sLow.price && cond.action === "swept_reclaimed") {
        return {
          matched: true,
          side: "long",
          refLevel: sLow.price,
          evidence: {
            id: `sw_low_${cp.barIndex}`,
            kind: "swing",
            title: "Confirmed swing low swept & reclaimed",
            detail: `Low ${bar.low.toFixed(spec.displayDecimals)} breached swing low ${sLow.price.toFixed(spec.displayDecimals)} and closed at ${bar.close.toFixed(spec.displayDecimals)}.`,
            timestampUtc: closeIso,
          },
        };
      }
      if (cond.kind === "swing_high" && sHigh && bar.high > sHigh.price && bar.close < sHigh.price && cond.action === "swept_reclaimed") {
        return {
          matched: true,
          side: "short",
          refLevel: sHigh.price,
          evidence: {
            id: `sw_high_${cp.barIndex}`,
            kind: "swing",
            title: "Confirmed swing high swept & reclaimed",
            detail: `High ${bar.high.toFixed(spec.displayDecimals)} breached swing high ${sHigh.price.toFixed(spec.displayDecimals)} and closed at ${bar.close.toFixed(spec.displayDecimals)}.`,
            timestampUtc: closeIso,
          },
        };
      }
      return { matched: false, side: null };
    }

    case "liquidity_sweep_reclaim": {
      let refHigh: number | null = null;
      let refLow: number | null = null;
      let refDesc = "";

      if (cond.reference === "rolling_lookback") {
        if (priorBars.length < cond.lookbackBars) return { matched: false, side: null };
        const slice = priorBars.slice(-cond.lookbackBars);
        refHigh = Math.max(...slice.map((b) => b.high));
        refLow = Math.min(...slice.map((b) => b.low));
        refDesc = `prior ${cond.lookbackBars}-bar`;
      } else if (cond.reference === "prior_day") {
        if (!cp.prevDayRange) return { matched: false, side: null };
        refHigh = cp.prevDayRange.high;
        refLow = cp.prevDayRange.low;
        refDesc = "prior day";
      } else if (cond.reference === "session_range") {
        if (!cp.prevSessionRange) return { matched: false, side: null };
        refHigh = cp.prevSessionRange.high;
        refLow = cp.prevSessionRange.low;
        refDesc = `prior session`;
      } else if (cond.reference === "confirmed_swing") {
        if (ind.lastConfirmedSwingLow) refLow = ind.lastConfirmedSwingLow.price;
        if (ind.lastConfirmedSwingHigh) refHigh = ind.lastConfirmedSwingHigh.price;
        refDesc = "confirmed swing";
      }

      const wantLong =
        (cond.direction === "both" || cond.direction === "bullish") &&
        (rules.direction === "both" || rules.direction === "long");
      const wantShort =
        (cond.direction === "both" || cond.direction === "bearish") &&
        (rules.direction === "both" || rules.direction === "short");

      const bullSweep = refLow !== null && bar.low < refLow && bar.close > refLow && wantLong;
      const bearSweep = refHigh !== null && bar.high > refHigh && bar.close < refHigh && wantShort;

      if (bullSweep && bearSweep) {
        pushSkip(cp, closeIso, "double_sweep_ignored", "Bar swept both range high and low simultaneously; skipped.");
        return { matched: false, side: null };
      }
      if (!bullSweep && !bearSweep) return { matched: false, side: null };
      const matchedSide: Side = bullSweep ? "long" : "short";
      const level = bullSweep ? refLow! : refHigh!;
      const opp = bullSweep ? (refHigh ?? bar.high) : (refLow ?? bar.low);
      return {
        matched: true,
        side: matchedSide,
        refLevel: level,
        oppositeExtreme: opp,
        evidence: {
          id: `sweep_${cp.barIndex}`,
          kind: "sweep",
          title: "Sweep confirmed",
          detail:
            matchedSide === "long"
              ? `${rules.priceBasis.toUpperCase()} low ${bar.low.toFixed(spec.displayDecimals)} broke the ${refDesc} low of ${level.toFixed(spec.displayDecimals)}. The candle closed at ${bar.close.toFixed(spec.displayDecimals)}.`
              : `${rules.priceBasis.toUpperCase()} high ${bar.high.toFixed(spec.displayDecimals)} broke the ${refDesc} high of ${level.toFixed(spec.displayDecimals)}. The candle closed at ${bar.close.toFixed(spec.displayDecimals)}.`,
          timestampUtc: closeIso,
          price: (matchedSide === "long" ? bar.low : bar.high).toFixed(spec.displayDecimals),
        },
      };
    }

    case "fvg_three_candle": {
      if (priorBars.length < 2) return { matched: false, side: null };
      const bar1 = priorBars[priorBars.length - 2]!;
      const bar2 = priorBars[priorBars.length - 1]!;
      const bar3 = bar;
      const bar1Index = cp.barIndex - 2;

      // Enforce "All three candles must follow the sweep" strictly when enabled!
      if (cond.allThreeBarsAfterPrev && cp.activeSetup && bar1Index <= cp.activeSetup.sweepBarIndex) {
        return { matched: false, side: null };
      }

      // Guard against huge data gaps spanning inside the 3-candle pattern
      const width = TIMEFRAME_MS[rules.timeframe];
      if (bar2.openTime - bar1.openTime > width * 2 || bar3.openTime - bar2.openTime > width * 2) {
        return { matched: false, side: null };
      }

      const bullGap = bar3.low > bar1.high;
      const bearGap = bar3.high < bar1.low;
      const wantLong = (cond.direction === "both" || cond.direction === "bullish") && (!sideHint || sideHint === "long");
      const wantShort = (cond.direction === "both" || cond.direction === "bearish") && (!sideHint || sideHint === "short");

      if (bullGap && wantLong) {
        const widthPrice = D(bar3.low).sub(bar1.high);
        if (widthPrice.lt(cond.minGapWidth)) return { matched: false, side: null };
        const rawMid = D(bar1.high).add(bar3.low).div(2);
        const mid = roundDownToTick(rawMid, D(spec.tickSize)).toNumber();
        return {
          matched: true,
          side: "long",
          fvgLow: bar1.high,
          fvgHigh: bar3.low,
          fvgStartTime: bar1.openTime,
          fvgMidpoint: mid,
          evidence: {
            id: `fvg_${cp.barIndex}`,
            kind: "fvg",
            title: "Bullish gap confirmed",
            detail: `The gap spans ${bar1.high.toFixed(spec.displayDecimals)} to ${bar3.low.toFixed(spec.displayDecimals)}. The midpoint buy limit is ${mid.toFixed(spec.displayDecimals)}.`,
            timestampUtc: closeIso,
            price: mid.toFixed(spec.displayDecimals),
          },
        };
      }
      if (bearGap && wantShort) {
        const widthPrice = D(bar1.low).sub(bar3.high);
        if (widthPrice.lt(cond.minGapWidth)) return { matched: false, side: null };
        const rawMid = D(bar3.high).add(bar1.low).div(2);
        const mid = roundUpToTick(rawMid, D(spec.tickSize)).toNumber();
        return {
          matched: true,
          side: "short",
          fvgLow: bar3.high,
          fvgHigh: bar1.low,
          fvgStartTime: bar1.openTime,
          fvgMidpoint: mid,
          evidence: {
            id: `fvg_${cp.barIndex}`,
            kind: "fvg",
            title: "Bearish gap confirmed",
            detail: `The gap spans ${bar3.high.toFixed(spec.displayDecimals)} to ${bar1.low.toFixed(spec.displayDecimals)}. The midpoint sell limit is ${mid.toFixed(spec.displayDecimals)}.`,
            timestampUtc: closeIso,
            price: mid.toFixed(spec.displayDecimals),
          },
        };
      }
      return { matched: false, side: null };
    }

    case "mss_confirm": {
      const setup = cp.activeSetup;
      if (!setup) return { matched: false, side: null };
      if (cond.mode === "opposite_pre_sweep_extreme") {
        const ok =
          setup.side === "long"
            ? bar.close > setup.oppositeExtreme
            : bar.close < setup.oppositeExtreme;
        return {
          matched: ok,
          side: ok ? setup.side : null,
          evidence: ok
            ? {
                id: `mss_${cp.barIndex}`,
                kind: "mss",
                title: "MSS confirmed",
                detail: `Close ${bar.close.toFixed(spec.displayDecimals)} shifted structure beyond ${setup.oppositeExtreme.toFixed(spec.displayDecimals)}.`,
                timestampUtc: closeIso,
              }
            : undefined,
        };
      }
      const swingRef =
        setup.side === "long" ? ind.lastConfirmedSwingHigh : ind.lastConfirmedSwingLow;
      if (!swingRef) return { matched: false, side: null };
      const ok =
        setup.side === "long" ? bar.close > swingRef.price : bar.close < swingRef.price;
      return {
        matched: ok,
        side: ok ? setup.side : null,
        evidence: ok
          ? {
              id: `mss_sw_${cp.barIndex}`,
              kind: "mss",
              title: "MSS (confirmed swing) shifted",
              detail: `Close ${bar.close.toFixed(spec.displayDecimals)} broke confirmed swing ${swingRef.price.toFixed(spec.displayDecimals)}.`,
              timestampUtc: closeIso,
            }
          : undefined,
      };
    }
  }
}

function evalExpr(
  expr: ConditionExpr,
  cp: EngineCheckpoint,
  bar: Candle,
  priorBars: Candle[],
  sideHint: Side | null,
  rules: StrategyRuleSet
): EvalMatch {
  if (isLogicalExpr(expr)) {
    if (expr.op === "NOT") {
      const res = evalExpr(expr.condition, cp, bar, priorBars, sideHint, rules);
      return { matched: !res.matched, side: !res.matched ? sideHint : null };
    }
    if (expr.op === "AND") {
      let side = sideHint;
      let firstEv: EvalMatch = { matched: true, side };
      for (const c of expr.conditions) {
        const res = evalExpr(c, cp, bar, priorBars, side, rules);
        if (!res.matched) return { matched: false, side: null };
        if (res.side && !side) side = res.side;
        firstEv = { ...firstEv, ...res, side };
      }
      return { ...firstEv, matched: true, side };
    }
    // OR
    for (const c of expr.conditions) {
      const res = evalExpr(c, cp, bar, priorBars, sideHint, rules);
      if (res.matched) return res;
    }
    return { matched: false, side: null };
  }
  return evalAtomic(expr, cp, bar, priorBars, sideHint, rules);
}

function onBarClosed(
  cp: EngineCheckpoint,
  bar: Candle,
  rules: StrategyRuleSet,
  indCfg: IndicatorUpdateConfig,
  opts: EngineRunOptions,
  canTrade: boolean
): void {
  const spec = getInstrument(rules.symbol);
  cp.barIndex += 1;
  const barIdx = cp.barIndex;
  const priorBars = cp.recentBars;

  // Save completed candle for chart rendering (separate from trading state!)
  const maxCandles = opts.maxChartCandles ?? 25000;
  cp.chartCandles.push(bar);
  if (cp.chartCandles.length > maxCandles) {
    cp.chartCandles.shift();
  }

  // Update trading day & session ranges strictly AFTER bar completes
  const dayKey = getLocalParts(bar.openTime, rules.session.timezone).dateKey;
  if (cp.currentDayKey !== dayKey) {
    if (cp.currentDayKey !== null && cp.currentDayRange) {
      cp.prevDayRange = cp.currentDayRange;
    }
    cp.currentDayKey = dayKey;
    cp.currentDayRange = { high: bar.high, low: bar.low };
  } else if (cp.currentDayRange) {
    cp.currentDayRange = {
      high: Math.max(cp.currentDayRange.high, bar.high),
      low: Math.min(cp.currentDayRange.low, bar.low),
    };
  }

  // Update indicators on completed bar
  updateIndicators(cp.indicators, bar, barIdx, indCfg);

  // Check pending limit order expiry at bar close!
  if (cp.pendingOrder && barIdx >= cp.pendingOrder.expiryAtBarIndex) {
    pushSkip(
      cp,
      new Date(bar.closeTime).toISOString(),
      "limit_expired",
      `Pending ${cp.pendingOrder.side} limit expired unfilled after ${rules.entry.expiryBars} bar(s).`,
      { limitPrice: cp.pendingOrder.limitPrice }
    );
    cp.pendingOrder = null;
  }

  // Check invalidation condition against active multi-step setup
  if (cp.activeSetup && rules.invalidation) {
    const inv = evalExpr(rules.invalidation, cp, bar, priorBars, cp.activeSetup.side, rules);
    if (inv.matched) {
      pushSkip(cp, new Date(bar.closeTime).toISOString(), "invalidated", "Active setup invalidated by rule condition.");
      cp.activeSetup = null;
    }
  }

  // Check sequence timeout / MSS tracking if waiting for next step
  if (cp.activeSetup) {
    const nextIdx = cp.activeSetup.stepIndex + 1;
    const nextStep = rules.sequence[nextIdx];
    if (nextStep && nextStep.maxBarsAfterPrev !== null && barIdx - cp.activeSetup.lastStepBarIndex > nextStep.maxBarsAfterPrev) {
      cp.activeSetup = null;
    } else if (
      rules.requireMss &&
      !cp.activeSetup.mssConfirmed &&
      ((cp.activeSetup.side === "long" && bar.close > cp.activeSetup.oppositeExtreme) ||
        (cp.activeSetup.side === "short" && bar.close < cp.activeSetup.oppositeExtreme))
    ) {
      cp.activeSetup.mssConfirmed = true;
      cp.activeSetup.evidence.push({
        id: `mss_${barIdx}`,
        kind: "mss",
        title: "MSS confirmed",
        detail: `Close ${bar.close.toFixed(spec.displayDecimals)} crossed pre-sweep extreme ${cp.activeSetup.oppositeExtreme.toFixed(spec.displayDecimals)}.`,
        timestampUtc: new Date(bar.closeTime).toISOString(),
      });
    }
  }

  // Evaluate active multi-step progression or new step 0
  if (canTrade) {
    const isBusy =
      rules.risk.ignoreSignalsWhileActive &&
      (cp.pendingOrder !== null || cp.openPosition !== null);

    // Advance active multi-step setup if one is waiting for step >= 1
    if (cp.activeSetup && !isBusy) {
      const nextIdx = cp.activeSetup.stepIndex + 1;
      const nextStep = rules.sequence[nextIdx];
      if (nextStep) {
        const res = evalExpr(nextStep.condition, cp, bar, priorBars, cp.activeSetup.side, rules);
        if (res.matched) {
          const mssOk = !rules.requireMss || cp.activeSetup.mssConfirmed;
          if (!mssOk) {
            // Wait inside confirm window for MSS close
          } else {
            cp.activeSetup.stepIndex = nextIdx;
            cp.activeSetup.lastStepBarIndex = barIdx;
            if (res.fvgLow !== undefined && res.fvgHigh !== undefined) {
              cp.activeSetup.fvgLow = res.fvgLow;
              cp.activeSetup.fvgHigh = res.fvgHigh;
              cp.activeSetup.fvgStartTime = res.fvgStartTime ?? bar.openTime;
              cp.activeSetup.fvgConfirmTime = bar.closeTime;
              cp.activeSetup.fvgMidpoint = res.fvgMidpoint ?? null;
            }
            if (res.evidence) cp.activeSetup.evidence.push(res.evidence);

            // If sequence complete, check standing filters & enqueue order!
            if (nextIdx === rules.sequence.length - 1) {
              enqueueOrderFromSetup(cp, cp.activeSetup, bar, priorBars, rules);
              cp.activeSetup = null;
            }
          }
        }
      }
    }

    // Check step 0 (only when no active setup or busy)
    if (!cp.activeSetup) {
      const step0 = rules.sequence[0]!;
      const res = evalExpr(step0.condition, cp, bar, priorBars, null, rules);
      if (res.matched && res.side) {
        if (isBusy) {
          pushSkip(
            cp,
            new Date(bar.closeTime).toISOString(),
            "position_busy",
            `Signal ignored while ${cp.openPosition ? "position is open" : "pending limit order is active"}.`
          );
        } else {
          const newSetup: ActiveStepState = {
            side: res.side,
            stepIndex: 0,
            lastStepBarIndex: barIdx,
            sweepBarIndex: barIdx,
            sweepTime: bar.openTime,
            sweepLow: bar.low,
            sweepHigh: bar.high,
            refLevel: res.refLevel ?? (res.side === "long" ? bar.low : bar.high),
            oppositeExtreme: res.oppositeExtreme ?? (res.side === "long" ? bar.high : bar.low),
            mssConfirmed: !rules.requireMss,
            fvgLow: res.fvgLow ?? null,
            fvgHigh: res.fvgHigh ?? null,
            fvgStartTime: res.fvgStartTime ?? null,
            fvgConfirmTime: res.fvgLow !== undefined ? bar.closeTime : null,
            fvgMidpoint: res.fvgMidpoint ?? null,
            evidence: res.evidence ? [res.evidence] : [],
          };
          if (rules.sequence.length === 1) {
            enqueueOrderFromSetup(cp, newSetup, bar, priorBars, rules);
          } else {
            cp.activeSetup = newSetup;
          }
        }
      }
    }
  }

  // Push completed bar to ring buffer LAST so it is never inside its own priorBars!
  const maxLb = maxLookbackNeeded(rules);
  cp.recentBars.push(bar);
  if (cp.recentBars.length > maxLb) cp.recentBars.shift();
}

function enqueueOrderFromSetup(
  cp: EngineCheckpoint,
  setup: ActiveStepState,
  bar: Candle,
  priorBars: Candle[],
  rules: StrategyRuleSet
): void {
  const closeIso = new Date(bar.closeTime).toISOString();
  // Standing filters (e.g. trend EMA, ATR)
  for (const f of rules.filters) {
    const fres = evalExpr(f, cp, bar, priorBars, setup.side, rules);
    if (!fres.matched) return;
    if (fres.evidence) setup.evidence.push(fres.evidence);
  }
  // Session window check at signal confirmation time
  if (!isWithinSession(bar.closeTime, rules.session.window, rules.session.timezone)) {
    pushSkip(cp, closeIso, "session_filter", `Signal outside session ${rules.session.window} (${rules.session.timezone}).`);
    return;
  }

  const spec = getInstrument(rules.symbol);
  const tickDec = D(spec.tickSize);
  let limitPrice: string | null = null;
  if (rules.entry.orderType === "fvg_midpoint_limit") {
    if (setup.fvgLow === null || setup.fvgHigh === null) return;
    const rawLimit =
      setup.side === "long"
        ? D(setup.fvgLow).add(D(setup.fvgHigh).sub(setup.fvgLow).mul(rules.entry.fvgRetraceFraction))
        : D(setup.fvgHigh).sub(D(setup.fvgHigh).sub(setup.fvgLow).mul(rules.entry.fvgRetraceFraction));
    const rounded = setup.side === "long" ? roundDownToTick(rawLimit, tickDec) : roundUpToTick(rawLimit, tickDec);
    limitPrice = toExactString(rounded, spec.displayDecimals + 2);
  } else if (rules.entry.orderType === "fixed_offset_limit") {
    const raw =
      setup.side === "long"
        ? D(bar.close).sub(rules.entry.limitOffsetPrice)
        : D(bar.close).add(rules.entry.limitOffsetPrice);
    limitPrice = toExactString(raw, spec.displayDecimals + 2);
  }

  const anchorWick =
    rules.stop.mode === "sweep_extreme"
      ? setup.side === "long"
        ? setup.sweepLow
        : setup.sweepHigh
      : setup.side === "long"
        ? bar.low
        : bar.high;

  const expiryBars =
    rules.entry.orderType === "market" ? 1 : rules.entry.expiryBars;

  const overlay: ChartOverlayData = {
    priorLevel:
      setup.refLevel !== undefined
        ? {
            label: "Prior low",
            price: setup.refLevel,
            startTime: setup.sweepTime - TIMEFRAME_MS[rules.timeframe] * 6,
            endTime: setup.sweepTime,
          }
        : undefined,
    sweepPoint:
      rules.stop.mode === "sweep_extreme"
        ? {
            label: "Sweep",
            time: setup.sweepTime,
            price: setup.side === "long" ? setup.sweepLow : setup.sweepHigh,
            direction: setup.side,
          }
        : undefined,
    fvgZone:
      setup.fvgLow !== null && setup.fvgHigh !== null
        ? {
            label: `${Math.round(rules.entry.fvgRetraceFraction * 100)}% of gap`,
            startTime: setup.fvgStartTime ?? bar.openTime,
            endTime: bar.closeTime + TIMEFRAME_MS[rules.timeframe] * expiryBars,
            low: setup.fvgLow,
            high: setup.fvgHigh,
            midpoint: Number(limitPrice ?? setup.fvgMidpoint ?? 0),
            direction: setup.side,
          }
        : undefined,
    limitOrder:
      limitPrice !== null
        ? {
            placedTime: bar.closeTime,
            endTime: bar.closeTime + TIMEFRAME_MS[rules.timeframe] * expiryBars,
            price: Number(limitPrice),
            direction: setup.side,
            filled: false,
          }
        : undefined,
  };

  cp.pendingOrder = {
    side: setup.side,
    orderType: rules.entry.orderType,
    limitPrice,
    anchorWick,
    signalUtc: closeIso,
    signalBarIndex: cp.barIndex,
    placedAtMs: bar.closeTime,
    expiryAtBarIndex: cp.barIndex + expiryBars,
    invalidateOnSweepBreach: rules.entry.invalidateOnSweepBreach && rules.stop.mode === "sweep_extreme",
    sweepExtreme: setup.side === "long" ? setup.sweepLow : setup.sweepHigh,
    evidence: [...setup.evidence],
    overlay,
  };
}

function tryFillPendingOrder(
  cp: EngineCheckpoint,
  ts: number,
  bid: number,
  ask: number,
  rules: StrategyRuleSet,
  chunkIndex: number,
  sameBarAmbiguity = false
): void {
  const o = cp.pendingOrder;
  if (!o) return;
  const spec = getInstrument(rules.symbol);
  const tsIso = new Date(ts).toISOString();
  const spreadDec = D(ask).sub(bid);
  const dayKey = getLocalParts(ts, rules.session.timezone).dateKey;

  // Optional invalidation if price breaches sweep extreme before pending limit fills
  if (o.invalidateOnSweepBreach && o.limitPrice !== null) {
    const breached = o.side === "long" ? bid < o.sweepExtreme : ask > o.sweepExtreme;
    if (breached) {
      pushSkip(cp, tsIso, "invalidated", `Pending limit invalidated: quote breached sweep wick (${o.sweepExtreme}).`);
      cp.pendingOrder = null;
      return;
    }
  }

  // Executable quote side: longs buy at ASK, shorts sell at BID. Never fills at mid!
  const execQuote = o.side === "long" ? D(ask) : D(bid);
  let fillDec: Decimal;

  if (o.limitPrice !== null) {
    const lim = D(o.limitPrice);
    const triggered = o.side === "long" ? execQuote.lte(lim) : execQuote.gte(lim);
    if (!triggered) return;
    // Limit fills at limit price (or better quote on favorable gap is not assumed conservatively)
    fillDec = lim;
  } else {
    // Market entry on first eligible quote after confirmation + adverse slippage
    const slip = D(rules.costs.slippagePrice);
    fillDec = o.side === "long" ? execQuote.add(slip) : execQuote.sub(slip);
  }

  // Order triggered -> remove pending order regardless of skip outcome
  cp.pendingOrder = null;

  if (!isWithinSession(ts, rules.session.window, rules.session.timezone)) {
    pushSkip(cp, tsIso, "session_filter", "Entry quote fell outside allowed session window.");
    return;
  }
  if (rules.risk.maxTradesPerDay > 0 && (cp.dailyEntryCounts[dayKey] ?? 0) >= rules.risk.maxTradesPerDay) {
    pushSkip(cp, tsIso, "daily_trade_limit", `Reached max ${rules.risk.maxTradesPerDay} trade(s) on ${dayKey}.`);
    return;
  }
  if (rules.costs.maxSpreadPrice > 0 && spreadDec.gt(rules.costs.maxSpreadPrice)) {
    pushSkip(
      cp,
      tsIso,
      "spread_cap_exceeded",
      `Spread ${toExactString(spreadDec, 5)} exceeded cap ${rules.costs.maxSpreadPrice}.`,
      { spread: Number(spreadDec.toFixed(5)), cap: rules.costs.maxSpreadPrice }
    );
    return;
  }

  const bal = D(cp.balanceUsd);
  const riskUsd = D(rules.risk.riskPerTradeUsd);
  if (bal.lt(riskUsd)) {
    pushSkip(cp, tsIso, "insufficient_risk_budget", `Balance $${toExactString(bal, 2)} is below risk budget $${toExactString(riskUsd, 2)}.`);
    return;
  }

  const offset =
    rules.stop.offsetTicks > 0
      ? D(rules.stop.offsetTicks).mul(spec.tickSize)
      : D(rules.stop.offsetPrice);

  let stopDec: Decimal;
  let stopDist: Decimal;
  if (rules.stop.mode === "fixed_distance") {
    stopDist = D(rules.stop.fixedDistancePrice);
    stopDec = o.side === "long" ? fillDec.sub(stopDist) : fillDec.add(stopDist);
  } else if (rules.stop.mode === "atr_multiple") {
    const atrVal = cp.indicators.atr[rules.stop.atrPeriod]?.value;
    if (!atrVal) return;
    stopDist = D(atrVal).mul(rules.stop.atrMultiple);
    stopDec = o.side === "long" ? fillDec.sub(stopDist) : fillDec.add(stopDist);
  } else {
    stopDec = o.side === "long" ? D(o.anchorWick).sub(offset) : D(o.anchorWick).add(offset);
    stopDist = o.side === "long" ? fillDec.sub(stopDec) : stopDec.sub(fillDec);
  }

  if (stopDist.lte(0)) {
    pushSkip(cp, tsIso, "stop_wrong_side", `Calculated stop (${toExactString(stopDec, 5)}) is on the wrong side of fill (${toExactString(fillDec, 5)}).`);
    return;
  }
  if (stopDec.lte(0)) {
    pushSkip(cp, tsIso, "invalid_price", "Calculated stop price is <= 0.");
    return;
  }

  // Max stop distance is a SKIP FILTER — NEVER moves a structural stop!
  if (rules.stop.maxDistancePrice > 0 && stopDist.gt(D(rules.stop.maxDistancePrice).add("1e-9"))) {
    pushSkip(
      cp,
      tsIso,
      "max_stop_distance_exceeded",
      `Planned entry-to-stop distance $${toExactString(stopDist, 4)} exceeded cap $${rules.stop.maxDistancePrice}. Structural stop was NOT moved.`,
      {
        entryPrice: Number(fillDec.toFixed(spec.displayDecimals)),
        stopPrice: Number(stopDec.toFixed(spec.displayDecimals)),
        distance: Number(stopDist.toFixed(spec.displayDecimals + 1)),
        cap: rules.stop.maxDistancePrice,
      }
    );
    return;
  }

  // Target measured from actual fill price
  const tpDist =
    rules.target.mode === "r_multiple"
      ? stopDist.mul(rules.target.rMultiple)
      : D(rules.target.fixedDistancePrice);
  const tpDec = o.side === "long" ? fillDec.add(tpDist) : fillDec.sub(tpDist);
  if (tpDec.lte(0)) {
    pushSkip(cp, tsIso, "invalid_price", "Calculated take profit price is <= 0.");
    return;
  }

  // Position sizing (with contract size, lot step rounded DOWN, minVolume, margin check)
  const contractSize = D(spec.contractSize);
  const conv = D(rules.risk.conversionRateToUsd);
  const commPerUnit = D(rules.costs.commissionPerUnitUsd);
  const slipPrice = D(rules.costs.slippagePrice);
  const costPerLotAtStop = stopDist.add(slipPrice).mul(contractSize).mul(conv).add(commPerUnit.mul(contractSize));
  if (costPerLotAtStop.lte(0)) return;

  let sizeLots = riskUsd.div(costPerLotAtStop);
  if (!rules.risk.theoreticalSizing) {
    sizeLots = roundDownToStep(sizeLots, D(spec.lotStep));
    if (sizeLots.lt(spec.minVolume)) {
      pushSkip(
        cp,
        tsIso,
        "min_size_exceeded",
        `Sized volume (${toExactString(riskUsd.div(costPerLotAtStop), 6)}) is below minimum ${spec.minVolume} ${spec.volumeUnit}.`
      );
      return;
    }
    const marginRate = D(rules.risk.marginRateOverride ?? spec.defaultMarginRate);
    const requiredMargin = sizeLots.mul(contractSize).mul(fillDec).mul(conv).mul(marginRate);
    if (requiredMargin.gt(bal)) {
      pushSkip(
        cp,
        tsIso,
        "insufficient_margin",
        `Required margin $${toExactString(requiredMargin, 2)} exceeds balance $${toExactString(bal, 2)}.`,
        {
          requiredMargin: Number(requiredMargin.toFixed(2)),
          balance: Number(bal.toFixed(2)),
        }
      );
      return;
    }
  }

  const totalUnits = sizeLots.mul(contractSize);
  const realizedRiskUsd = totalUnits.mul(stopDist.add(slipPrice)).mul(conv).add(totalUnits.mul(commPerUnit));
  const commTotal = totalUnits.mul(commPerUnit);
  const slipEntryUsd = o.orderType === "market" ? totalUnits.mul(slipPrice).mul(conv) : D(0);

  cp.tradeSeqCounter += 1;
  cp.dailyEntryCounts[dayKey] = (cp.dailyEntryCounts[dayKey] ?? 0) + 1;

  const entryEv: EvidenceItem = {
    id: `fill_${cp.tradeSeqCounter}`,
    kind: "entry_filled",
    title: o.limitPrice ? `${o.side === "long" ? "Buy" : "Sell"} limit filled` : `${o.side === "long" ? "Buy" : "Sell"} market filled`,
    detail:
      o.side === "long"
        ? `Ask reached ${execQuote.toFixed(spec.displayDecimals)}. Bid was ${bid.toFixed(spec.displayDecimals)}. Stop distance of ${formatDist(stopDist, spec.displayDecimals)} met the cap.`
        : `Bid reached ${execQuote.toFixed(spec.displayDecimals)}. Ask was ${ask.toFixed(spec.displayDecimals)}. Stop distance of ${formatDist(stopDist, spec.displayDecimals)} met the cap.`,
    timestampUtc: tsIso,
    price: fillDec.toFixed(spec.displayDecimals),
  };

  if (o.overlay.limitOrder) {
    o.overlay.limitOrder.filled = true;
    o.overlay.limitOrder.endTime = ts;
  }

  cp.openPosition = {
    tradeSeq: cp.tradeSeqCounter,
    chunkIndex,
    side: o.side,
    signalUtc: o.signalUtc,
    entryUtc: tsIso,
    entryTsMs: ts,
    entryPrice: toExactString(fillDec, 6),
    stopLoss: toExactString(stopDec, 6),
    takeProfit: toExactString(tpDec, 6),
    sizeUnits: toExactString(sizeLots, 6),
    volumeUnit: spec.volumeUnit,
    plannedRiskUsd: toExactString(riskUsd, 6),
    realizedRiskUsd: toExactString(realizedRiskUsd, 6),
    commissionEntryUsd: toExactString(commTotal, 6),
    slippageEntryUsd: toExactString(slipEntryUsd, 6),
    financingUsd: "0",
    entrySpread: toExactString(spreadDec, 6),
    entryReason: o.evidence.map((e) => e.title).join(" → ") || "Entry rule",
    sameBarAmbiguity,
    riskTargetRatioLabel:
      rules.target.mode === "r_multiple" ? `1 : ${rules.target.rMultiple}` : "Fixed",
    mfeUsd: "0",
    maeUsd: "0",
    evidence: [...o.evidence, entryEv],
    overlay: o.overlay,
    lastFinancingDateKey: getLocalParts(ts, "UTC").dateKey,
  };
}

function formatDist(d: Decimal, dec: number): string {
  return `$${d.toFixed(dec)}`;
}

function closeOpenPosition(
  cp: EngineCheckpoint,
  ts: number,
  exitFillDec: Decimal,
  reason: string,
  slippageExitUsd: Decimal,
  rules: StrategyRuleSet,
  maxEquityPoints: number
): void {
  const pos = cp.openPosition;
  if (!pos) return;
  const spec = getInstrument(rules.symbol);
  const contractSize = D(spec.contractSize);
  const conv = D(rules.risk.conversionRateToUsd);
  const units = D(pos.sizeUnits).mul(contractSize);
  const entryDec = D(pos.entryPrice);
  const dirMul = pos.side === "long" ? 1 : -1;
  const grossPnl = exitFillDec.sub(entryDec).mul(dirMul).mul(units).mul(conv);
  const comm = D(pos.commissionEntryUsd);
  const slipTotal = D(pos.slippageEntryUsd).add(slippageExitUsd);
  const fin = D(pos.financingUsd);
  // Note: slippage is ALREADY baked into exitFillDec/entryDec (never charge twice!)
  // We report slippage separately for transparency; net P&L uses actual fills - comm + financing.
  const netPnl = grossPnl.sub(comm).add(fin);
  const newBalance = D(cp.balanceUsd).add(netPnl);
  const plannedRisk = D(pos.plannedRiskUsd);
  const realizedR = plannedRisk.gt(0) ? netPnl.div(plannedRisk) : null;
  const holdingSec = Math.max(0, Math.round((ts - pos.entryTsMs) / 1000));
  const exitIso = new Date(ts).toISOString();

  cp.balanceUsd = toExactString(newBalance, 6);
  updateDrawdownClosed(cp, newBalance);
  updateDrawdownEquity(cp, newBalance, ts, pos.tradeSeq, maxEquityPoints);

  const perUnitGain = exitFillDec.sub(entryDec).mul(dirMul);
  const exitEv: EvidenceItem = {
    id: `exit_${pos.tradeSeq}`,
    kind: "exit_hit",
    title: reason,
    detail: `${pos.side === "long" ? "Bid" : "Ask"} reached ${exitFillDec.toFixed(spec.displayDecimals)}. The exit ${perUnitGain.gte(0) ? "gained" : "lost"} ${formatDist(perUnitGain.abs(), spec.displayDecimals)} on ${pos.sizeUnits} ${pos.volumeUnit}.`,
    timestampUtc: exitIso,
    price: exitFillDec.toFixed(spec.displayDecimals),
  };

  cp.trades.push({
    tradeSeq: pos.tradeSeq,
    chunkIndex: pos.chunkIndex,
    side: pos.side,
    status: "closed",
    signalUtc: pos.signalUtc,
    entryUtc: pos.entryUtc,
    exitUtc: exitIso,
    entryPrice: pos.entryPrice,
    stopLoss: pos.stopLoss,
    takeProfit: pos.takeProfit,
    exitPrice: toExactString(exitFillDec, 6),
    sizeUnits: pos.sizeUnits,
    volumeUnit: pos.volumeUnit,
    plannedRiskUsd: pos.plannedRiskUsd,
    realizedRiskUsd: pos.realizedRiskUsd,
    grossPnlUsd: toExactString(grossPnl, 6),
    commissionUsd: toExactString(comm, 6),
    slippageUsd: toExactString(slipTotal, 6),
    financingUsd: toExactString(fin, 6),
    netPnlUsd: toExactString(netPnl, 6),
    realizedR: realizedR ? toExactString(realizedR, 4) : null,
    runningBalanceUsd: cp.balanceUsd,
    mfeUsd: pos.mfeUsd,
    maeUsd: pos.maeUsd,
    holdingSeconds: holdingSec,
    entrySpread: pos.entrySpread,
    entryReason: pos.entryReason,
    exitReason: reason,
    sameBarAmbiguity: pos.sameBarAmbiguity,
    riskTargetRatioLabel: pos.riskTargetRatioLabel,
    evidence: [...pos.evidence, exitEv],
    overlay: pos.overlay,
  });

  cp.openPosition = null;
}

function updateFloatingPosition(
  cp: EngineCheckpoint,
  ts: number,
  bid: number,
  ask: number,
  rules: StrategyRuleSet,
  maxEquityPoints: number
): Decimal {
  const pos = cp.openPosition;
  if (!pos) return D(0);

  // Daily financing rollover accrual once per UTC date boundary
  const utcDay = getLocalParts(ts, "UTC").dateKey;
  if (utcDay !== pos.lastFinancingDateKey && rules.costs.dailyFinancingPerUnitUsd !== 0) {
    const spec = getInstrument(rules.symbol);
    const units = D(pos.sizeUnits).mul(spec.contractSize);
    const swap = units.mul(rules.costs.dailyFinancingPerUnitUsd);
    pos.financingUsd = toExactString(D(pos.financingUsd).add(swap), 6);
    pos.lastFinancingDateKey = utcDay;
  }

  const exitQuote = pos.side === "long" ? D(bid) : D(ask);
  const sl = D(pos.stopLoss);
  const tp = D(pos.takeProfit);
  const slip = D(rules.costs.slippagePrice);
  const spec = getInstrument(rules.symbol);
  const units = D(pos.sizeUnits).mul(spec.contractSize);
  const conv = D(rules.risk.conversionRateToUsd);

  const hitStop = pos.side === "long" ? exitQuote.lte(sl) : exitQuote.gte(sl);
  const hitTarget = pos.side === "long" ? exitQuote.gte(tp) : exitQuote.lte(tp);

  if (hitStop) {
    const fill = pos.side === "long" ? exitQuote.sub(slip) : exitQuote.add(slip);
    closeOpenPosition(cp, ts, fill, "Stop loss", units.mul(slip).mul(conv), rules, maxEquityPoints);
    return D(0);
  }
  if (hitTarget) {
    closeOpenPosition(cp, ts, tp, "Take profit", D(0), rules, maxEquityPoints);
    return D(0);
  }

  const dirMul = pos.side === "long" ? 1 : -1;
  const floating = exitQuote
    .sub(pos.entryPrice)
    .mul(dirMul)
    .mul(units)
    .mul(conv)
    .sub(pos.commissionEntryUsd)
    .add(pos.financingUsd);

  if (floating.gt(pos.mfeUsd)) pos.mfeUsd = toExactString(floating, 6);
  if (floating.lt(pos.maeUsd)) pos.maeUsd = toExactString(floating, 6);

  updateDrawdownEquity(cp, D(cp.balanceUsd).add(floating), ts, null, maxEquityPoints);
  return floating;
}

/**
 * Process one bounded chronological chunk of quotes.
 * Safe across retries: chunks with `chunkIndex <= checkpoint.lastProcessedChunkIndex` are skipped.
 */
export function processTickChunk(
  checkpoint: EngineCheckpoint,
  ticks: Tick[],
  chunkIndex: number,
  rules: StrategyRuleSet,
  options: EngineRunOptions
): EngineCheckpoint {
  if (chunkIndex <= checkpoint.lastProcessedChunkIndex) {
    return checkpoint; // Idempotent retry guard!
  }
  const checked = validateStrategyRules(rules);
  if (!checked.ok) {
    throw new Error(`Invalid rules: ${checked.issues.map((i) => i.message).join("; ")}`);
  }

  const cp: EngineCheckpoint = structuredClone(checkpoint);
  const width = TIMEFRAME_MS[rules.timeframe];
  const indCfg = buildIndicatorConfig(rules);
  const maxEquityPoints = options.maxEquityPoints ?? 2400;
  const tradeWindowStartMs = options.tradeWindowStartMs ?? 0;

  for (const t of ticks) {
    if (cp.rangeStartMs === null) cp.rangeStartMs = t.ts;
    cp.rangeEndMs = t.ts;

    const signalPrice =
      rules.priceBasis === "bid"
        ? t.bid
        : rules.priceBasis === "ask"
          ? t.ask
          : (t.bid + t.ask) / 2;

    const bucketStart = Math.floor(t.ts / width) * width;
    if (!cp.activeBar || cp.activeBar.openTime !== bucketStart) {
      if (cp.activeBar) {
        const completed: Candle = { ...cp.activeBar, isComplete: true };
        const canTrade = completed.closeTime > tradeWindowStartMs;
        onBarClosed(cp, completed, rules, indCfg, options, canTrade);

        // Cancel pending setups/orders across >10-min data gaps
        if (cp.lastTickTs !== null && t.ts - cp.lastTickTs > 600_000) {
          if (cp.pendingOrder) {
            pushSkip(cp, new Date(t.ts).toISOString(), "gap_cancelled", "Pending order cancelled across data gap > 10 minutes.");
            cp.pendingOrder = null;
          }
          cp.activeSetup = null;
        }
      }
      cp.activeBar = {
        openTime: bucketStart,
        closeTime: bucketStart + width,
        open: signalPrice,
        high: signalPrice,
        low: signalPrice,
        close: signalPrice,
        volume: (t.bidVol ?? 0) + (t.askVol ?? 0),
        tickCount: 1,
        isComplete: false,
      };
    } else {
      if (signalPrice > cp.activeBar.high) cp.activeBar.high = signalPrice;
      if (signalPrice < cp.activeBar.low) cp.activeBar.low = signalPrice;
      cp.activeBar.close = signalPrice;
      cp.activeBar.volume += (t.bidVol ?? 0) + (t.askVol ?? 0);
      cp.activeBar.tickCount += 1;
    }

    // Track session range if any rule uses session_range / session_level
    const sessionCond = getAllAtomics(rules).find(
      (a) => a.type === "session_level" || (a.type === "liquidity_sweep_reclaim" && a.reference === "session_range")
    );
    if (sessionCond) {
      const sTz =
        sessionCond.type === "session_level"
          ? sessionCond.timezone
          : "sessionTimezone" in sessionCond
            ? sessionCond.sessionTimezone
            : "UTC";
      const sWin = "sessionWindow" in sessionCond ? sessionCond.sessionWindow : "07:00-11:00";
      const inSess = isWithinSession(t.ts, sWin, sTz);
      if (inSess && !cp.sessionActive) {
        cp.currentSessionRange = { high: signalPrice, low: signalPrice };
        cp.sessionActive = true;
      } else if (inSess && cp.sessionActive && cp.currentSessionRange) {
        cp.currentSessionRange.high = Math.max(cp.currentSessionRange.high, signalPrice);
        cp.currentSessionRange.low = Math.min(cp.currentSessionRange.low, signalPrice);
      } else if (!inSess && cp.sessionActive) {
        if (cp.currentSessionRange) cp.prevSessionRange = cp.currentSessionRange;
        cp.currentSessionRange = null;
        cp.sessionActive = false;
      }
    }

    cp.lastTickTs = t.ts;
    cp.lastTickBid = t.bid;
    cp.lastTickAsk = t.ask;

    if (t.ts >= tradeWindowStartMs) {
      if (cp.pendingOrder) {
        tryFillPendingOrder(cp, t.ts, t.bid, t.ask, rules, chunkIndex);
      }
      if (cp.openPosition) {
        updateFloatingPosition(cp, t.ts, t.bid, t.ask, rules, maxEquityPoints);
      }
    }
  }

  cp.lastProcessedChunkIndex = chunkIndex;
  pushEvent(
    cp,
    "checkpoint",
    "chunk_completed",
    `Chunk ${chunkIndex + 1} processed (${ticks.length.toLocaleString("en-US")} ticks). Balance $${D(cp.balanceUsd).toFixed(2)}.`,
    cp.lastTickTs ? new Date(cp.lastTickTs).toISOString() : null,
    { chunkIndex, ticks: ticks.length, closedTrades: cp.trades.length }
  );
  return cp;
}

/**
 * Process OHLC candle CSV strictly in `approximate_candle` mode.
 * Applies configured candle spread ONCE, uses conservative stop-first policy on same-bar ambiguity,
 * and NEVER invents synthetic ticks.
 */
export function processCandleSeries(
  candles: Candle[],
  rules: StrategyRuleSet,
  options: Omit<EngineRunOptions, "dataMode">
): EngineOutput {
  const cp = createInitialCheckpoint(rules);
  const indCfg = buildIndicatorConfig(rules);
  const maxEquityPoints = options.maxEquityPoints ?? 2400;
  const spread = D(rules.costs.candleModeSpreadPrice);
  const halfSpread = spread.div(2).toNumber();

  for (let i = 0; i < candles.length; i++) {
    const bar = candles[i]!;
    if (cp.rangeStartMs === null) cp.rangeStartMs = bar.openTime;
    cp.rangeEndMs = bar.closeTime;
    cp.lastTickTs = bar.closeTime;
    cp.lastTickBid = bar.close - halfSpread;
    cp.lastTickAsk = bar.close + halfSpread;

    const canTrade = bar.closeTime > (options.tradeWindowStartMs ?? 0);

    // 1. Evaluate pending order on current candle OHLC (conservative spread applied once!)
    if (canTrade && cp.pendingOrder) {
      const o = cp.pendingOrder;
      const askLow = bar.low + (rules.priceBasis === "bid" ? spread.toNumber() : rules.priceBasis === "mid" ? halfSpread : 0);
      const bidHigh = bar.high - (rules.priceBasis === "ask" ? spread.toNumber() : rules.priceBasis === "mid" ? halfSpread : 0);
      const askOpen = bar.open + (rules.priceBasis === "bid" ? spread.toNumber() : rules.priceBasis === "mid" ? halfSpread : 0);
      const bidOpen = bar.open - (rules.priceBasis === "ask" ? spread.toNumber() : rules.priceBasis === "mid" ? halfSpread : 0);
      if (o.limitPrice !== null) {
        const lim = Number(o.limitPrice);
        if (o.side === "long" && askLow <= lim) {
          tryFillPendingOrder(cp, bar.openTime, lim - spread.toNumber(), lim, rules, 0, true);
        } else if (o.side === "short" && bidHigh >= lim) {
          tryFillPendingOrder(cp, bar.openTime, lim, lim + spread.toNumber(), rules, 0, true);
        }
      } else {
        tryFillPendingOrder(cp, bar.openTime, bidOpen, askOpen, rules, 0, false);
      }
    }

    // 2. Conservative same-bar exit policy: check STOP first, then TP!
    if (canTrade && cp.openPosition) {
      const pos = cp.openPosition;
      const sl = Number(pos.stopLoss);
      const tp = Number(pos.takeProfit);
      const bidLow = bar.low - (rules.priceBasis === "ask" ? spread.toNumber() : rules.priceBasis === "mid" ? halfSpread : 0);
      const bidHigh = bar.high - (rules.priceBasis === "ask" ? spread.toNumber() : rules.priceBasis === "mid" ? halfSpread : 0);
      const askLow = bar.low + (rules.priceBasis === "bid" ? spread.toNumber() : rules.priceBasis === "mid" ? halfSpread : 0);
      const askHigh = bar.high + (rules.priceBasis === "bid" ? spread.toNumber() : rules.priceBasis === "mid" ? halfSpread : 0);
      const hitStop = pos.side === "long" ? bidLow <= sl : askHigh >= sl;
      const hitTp = pos.side === "long" ? bidHigh >= tp : askLow <= tp;
      if (hitStop && hitTp) pos.sameBarAmbiguity = true;
      if (hitStop) {
        const qBid = pos.side === "long" ? sl : bar.close;
        const qAsk = pos.side === "long" ? sl + spread.toNumber() : sl;
        updateFloatingPosition(cp, bar.closeTime, qBid, qAsk, rules, maxEquityPoints);
      } else if (hitTp) {
        const qBid = pos.side === "long" ? tp : bar.close;
        const qAsk = pos.side === "long" ? tp + spread.toNumber() : tp;
        updateFloatingPosition(cp, bar.closeTime, qBid, qAsk, rules, maxEquityPoints);
      } else {
        updateFloatingPosition(cp, bar.closeTime, bar.close, bar.close + spread.toNumber(), rules, maxEquityPoints);
      }
    }

    // 3. Close bar and evaluate new signals for the NEXT bar
    onBarClosed(cp, bar, rules, indCfg, { ...options, dataMode: "approximate_candle" }, canTrade);
  }

  cp.lastProcessedChunkIndex = 0;
  return finalizeEngine(cp, rules, { ...options, dataMode: "approximate_candle" });
}

export function finalizeEngine(
  checkpoint: EngineCheckpoint,
  rules: StrategyRuleSet,
  options: EngineRunOptions
): EngineOutput {
  const cp: EngineCheckpoint = structuredClone(checkpoint);
  const spec = getInstrument(rules.symbol);
  const maxEquityPoints = options.maxEquityPoints ?? 2400;

  let openPnl = D(0);
  if (cp.openPosition && cp.lastTickTs !== null && cp.lastTickBid !== null && cp.lastTickAsk !== null) {
    const pos = cp.openPosition;
    const exitQ = pos.side === "long" ? D(cp.lastTickBid) : D(cp.lastTickAsk);
    const units = D(pos.sizeUnits).mul(spec.contractSize);
    const conv = D(rules.risk.conversionRateToUsd);
    const slip = D(rules.costs.slippagePrice);

    if (rules.costs.liquidateAtEnd) {
      const fill = pos.side === "long" ? exitQ.sub(slip) : exitQ.add(slip);
      closeOpenPosition(cp, cp.lastTickTs, fill, "End of range liquidation", units.mul(slip).mul(conv), rules, maxEquityPoints);
    } else {
      // Keep open P&L separate from closed trades!
      const dirMul = pos.side === "long" ? 1 : -1;
      const unrealized = exitQ
        .sub(pos.entryPrice)
        .mul(dirMul)
        .mul(units)
        .mul(conv)
        .sub(pos.commissionEntryUsd)
        .add(pos.financingUsd);
      openPnl = unrealized;
      cp.trades.push({
        tradeSeq: pos.tradeSeq,
        chunkIndex: pos.chunkIndex,
        side: pos.side,
        status: "open",
        signalUtc: pos.signalUtc,
        entryUtc: pos.entryUtc,
        exitUtc: null,
        entryPrice: pos.entryPrice,
        stopLoss: pos.stopLoss,
        takeProfit: pos.takeProfit,
        exitPrice: null,
        sizeUnits: pos.sizeUnits,
        volumeUnit: pos.volumeUnit,
        plannedRiskUsd: pos.plannedRiskUsd,
        realizedRiskUsd: pos.realizedRiskUsd,
        grossPnlUsd: toExactString(exitQ.sub(pos.entryPrice).mul(dirMul).mul(units).mul(conv), 6),
        commissionUsd: pos.commissionEntryUsd,
        slippageUsd: pos.slippageEntryUsd,
        financingUsd: pos.financingUsd,
        netPnlUsd: toExactString(unrealized, 6),
        realizedR: null,
        runningBalanceUsd: cp.balanceUsd,
        mfeUsd: pos.mfeUsd,
        maeUsd: pos.maeUsd,
        holdingSeconds: Math.max(0, Math.round((cp.lastTickTs - pos.entryTsMs) / 1000)),
        entrySpread: pos.entrySpread,
        entryReason: pos.entryReason,
        exitReason: null,
        sameBarAmbiguity: pos.sameBarAmbiguity,
        riskTargetRatioLabel: pos.riskTargetRatioLabel,
        evidence: pos.evidence,
        overlay: pos.overlay,
      });
    }
  }

  // Ensure equity series always starts cleanly at starting balance
  if (cp.rangeStartMs !== null && (cp.equitySeries.length === 0 || cp.equitySeries[0]!.ts > cp.rangeStartMs)) {
    cp.equitySeries.unshift({
      ts: cp.rangeStartMs,
      balance: rules.risk.startingBalanceUsd,
      equity: rules.risk.startingBalanceUsd,
      drawdownUsd: 0,
      drawdownPct: 0,
      tradeSeq: null,
    });
  }

  const { stats, breakdowns } = computeBacktestStats({
    startingBalanceUsd: rules.risk.startingBalanceUsd,
    endingBalanceUsd: D(cp.balanceUsd),
    openPnlUsd: openPnl,
    maxDrawdownEquityUsd: D(cp.maxDrawdownEquityUsd),
    maxDrawdownEquityPct: D(cp.maxDrawdownEquityPct),
    maxDrawdownClosedUsd: D(cp.maxDrawdownClosedUsd),
    maxDrawdownClosedPct: D(cp.maxDrawdownClosedPct),
    trades: cp.trades,
    skipped: cp.skipped,
    rangeStartMs: cp.rangeStartMs,
    rangeEndMs: cp.rangeEndMs,
    displayTimezone: options.displayTimezone ?? "Asia/Kolkata",
  });

  return {
    checkpoint: cp,
    stats,
    breakdowns,
    trades: cp.trades,
    skipped: cp.skipped,
    events: cp.events,
    equitySeries: cp.equitySeries,
    chartCandles: cp.chartCandles,
  };
}

export function runBacktestSinglePass(
  ticks: Tick[],
  rules: StrategyRuleSet,
  options: EngineRunOptions
): EngineOutput {
  let cp = createInitialCheckpoint(rules);
  cp = processTickChunk(cp, ticks, 0, rules, options);
  return finalizeEngine(cp, rules, options);
}

export function runBacktestChunked(
  chunks: Tick[][],
  rules: StrategyRuleSet,
  options: EngineRunOptions
): EngineOutput {
  let cp = createInitialCheckpoint(rules);
  for (let i = 0; i < chunks.length; i++) {
    cp = processTickChunk(cp, chunks[i]!, i, rules, options);
  }
  return finalizeEngine(cp, rules, options);
}
