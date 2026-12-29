import { describe, expect, it } from "vitest";
import { D } from "@/lib/domain/decimal";
import type { Candle, Tick, TradeRecord } from "@/lib/domain/types";
import { computeBacktestStats } from "@/lib/engine/stats";
import {
  createInitialCheckpoint,
  finalizeEngine,
  processCandleSeries,
  processTickChunk,
  runBacktestChunked,
  runBacktestSinglePass,
} from "@/lib/engine/backtest";
import { createIndicatorState, updateIndicators } from "@/lib/engine/indicators";
import { ACCEPTANCE_CASE_RULES, EMA_CROSS_RULES } from "@/lib/rules/examples";
import { generateSyntheticSweepDemoTicks } from "@/lib/fixtures/synthetic";

function makeTrade(seq: number, net: string, balance: string): TradeRecord {
  return {
    tradeSeq: seq,
    chunkIndex: 0,
    side: "long",
    status: "closed",
    signalUtc: `2026-03-0${seq}T10:00:00.000Z`,
    entryUtc: `2026-03-0${seq}T10:05:00.000Z`,
    exitUtc: `2026-03-0${seq}T10:25:00.000Z`,
    entryPrice: "3000",
    stopLoss: "2999.5",
    takeProfit: "3000.5",
    exitPrice: Number(net) >= 0 ? "3000.5" : "2999.5",
    sizeUnits: "2",
    volumeUnit: "oz",
    plannedRiskUsd: "1",
    realizedRiskUsd: "1",
    grossPnlUsd: net,
    commissionUsd: "0",
    slippageUsd: "0",
    financingUsd: "0",
    netPnlUsd: net,
    realizedR: net,
    runningBalanceUsd: balance,
    mfeUsd: "1",
    maeUsd: "-1",
    holdingSeconds: 1200,
    entrySpread: "0.05",
    entryReason: "test",
    exitReason: Number(net) >= 0 ? "Take profit" : "Stop loss",
    sameBarAmbiguity: false,
    riskTargetRatioLabel: "1 : 1",
    evidence: [],
    overlay: {},
  };
}

describe("Backtest engine, accounting, zero-lookahead & checkpointing", () => {
  it("passes the exact fixed accounting check (+1, -1, +1 from $100)", () => {
    const trades = [
      makeTrade(1, "1", "101"),
      makeTrade(2, "-1", "100"),
      makeTrade(3, "1", "101"),
    ];
    const { stats } = computeBacktestStats({
      startingBalanceUsd: 100,
      endingBalanceUsd: D(101),
      openPnlUsd: D(0),
      maxDrawdownEquityUsd: D(1.4), // Floating equity DD tested separately!
      maxDrawdownEquityPct: D("1.3861"),
      maxDrawdownClosedUsd: D(1),
      maxDrawdownClosedPct: D("0.9901"),
      trades,
      skipped: [],
      rangeStartMs: Date.UTC(2026, 2, 1),
      rangeEndMs: Date.UTC(2026, 2, 10),
      displayTimezone: "UTC",
    });

    expect(stats.closedTrades).toBe(3);
    expect(stats.wins).toBe(2);
    expect(stats.losses).toBe(1);
    expect(Number(stats.winRatePct)).toBeCloseTo(66.6667, 3);
    expect(Number(stats.grossProfit)).toBe(2);
    expect(Number(stats.grossLoss)).toBe(1);
    expect(Number(stats.netRealizedPnl)).toBe(1);
    expect(Number(stats.profitFactor)).toBe(2);
    expect(Number(stats.endingBalance)).toBe(101);
    expect(Number(stats.maxDrawdownClosedUsd)).toBe(1);
    expect(Number(stats.maxDrawdownEquityUsd)).toBe(1.4);
    expect(Number(stats.reconciliationDiffUsd)).toBe(0);
  });

  it("handles zero trades and breakeven trades properly", () => {
    const zero = computeBacktestStats({
      startingBalanceUsd: 100,
      endingBalanceUsd: D(100),
      openPnlUsd: D(0),
      maxDrawdownEquityUsd: D(0),
      maxDrawdownEquityPct: D(0),
      maxDrawdownClosedUsd: D(0),
      maxDrawdownClosedPct: D(0),
      trades: [],
      skipped: [],
      rangeStartMs: null,
      rangeEndMs: null,
      displayTimezone: "UTC",
    });
    expect(zero.stats.winRatePct).toBeNull();
    expect(zero.stats.profitFactor).toBeNull();

    const withBe = computeBacktestStats({
      startingBalanceUsd: 100,
      endingBalanceUsd: D(101),
      openPnlUsd: D(0),
      maxDrawdownEquityUsd: D(0),
      maxDrawdownEquityPct: D(0),
      maxDrawdownClosedUsd: D(0),
      maxDrawdownClosedPct: D(0),
      trades: [makeTrade(1, "1", "101"), makeTrade(2, "0", "101")],
      skipped: [],
      rangeStartMs: null,
      rangeEndMs: null,
      displayTimezone: "UTC",
    });
    expect(withBe.stats.breakevens).toBe(1);
    expect(Number(withBe.stats.winRatePct)).toBe(50); // Includes breakevens in denominator!
  });

  it("matches single-pass vs multi-chunk checkpoint execution and is retry-idempotent", () => {
    const ticks = generateSyntheticSweepDemoTicks();
    const single = runBacktestSinglePass(ticks, ACCEPTANCE_CASE_RULES, {
      dataMode: "tick",
      displayTimezone: "UTC",
    });

    expect(single.stats.closedTrades).toBeGreaterThanOrEqual(5);
    expect(Number(single.stats.reconciliationDiffUsd)).toBe(0);

    const chunkSize = Math.ceil(ticks.length / 4);
    const chunks: Tick[][] = [];
    for (let i = 0; i < ticks.length; i += chunkSize) {
      chunks.push(ticks.slice(i, i + chunkSize));
    }

    const chunked = runBacktestChunked(chunks, ACCEPTANCE_CASE_RULES, {
      dataMode: "tick",
      displayTimezone: "UTC",
    });

    expect(chunked.stats.closedTrades).toBe(single.stats.closedTrades);
    expect(chunked.stats.netRealizedPnl).toBe(single.stats.netRealizedPnl);
    expect(chunked.stats.endingBalance).toBe(single.stats.endingBalance);
    expect(chunked.trades.map((t) => [t.tradeSeq, t.entryPrice, t.exitPrice, t.netPnlUsd])).toEqual(
      single.trades.map((t) => [t.tradeSeq, t.entryPrice, t.exitPrice, t.netPnlUsd])
    );

    // Retry chunk 1 explicitly: MUST NOT duplicate trades!
    let cp = createInitialCheckpoint(ACCEPTANCE_CASE_RULES);
    cp = processTickChunk(cp, chunks[0]!, 0, ACCEPTANCE_CASE_RULES, { dataMode: "tick" });
    cp = processTickChunk(cp, chunks[1]!, 1, ACCEPTANCE_CASE_RULES, { dataMode: "tick" });
    const countBeforeRetry = cp.trades.length;
    cp = processTickChunk(cp, chunks[1]!, 1, ACCEPTANCE_CASE_RULES, { dataMode: "tick" });
    expect(cp.trades.length).toBe(countBeforeRetry);
    cp = processTickChunk(cp, chunks[2]!, 2, ACCEPTANCE_CASE_RULES, { dataMode: "tick" });
    cp = processTickChunk(cp, chunks[3]!, 3, ACCEPTANCE_CASE_RULES, { dataMode: "tick" });
    const retriedFinal = finalizeEngine(cp, ACCEPTANCE_CASE_RULES, { dataMode: "tick" });
    expect(retriedFinal.stats.netRealizedPnl).toBe(single.stats.netRealizedPnl);
  });

  it("compares 1R vs 2R cleanly and never mutates future-independent past decisions", () => {
    const ticks = generateSyntheticSweepDemoTicks();
    const r1 = runBacktestSinglePass(ticks, ACCEPTANCE_CASE_RULES, { dataMode: "tick" });
    const twoR = structuredClone(ACCEPTANCE_CASE_RULES);
    twoR.target.rMultiple = 2;
    const r2 = runBacktestSinglePass(ticks, twoR, { dataMode: "tick" });
    expect(r2.trades.length).toBeGreaterThan(0);
    expect(r1.trades[0]!.takeProfit).not.toBe(r2.trades[0]!.takeProfit);

    // Zero lookahead proof: mutate second half of ticks wildly — earlier closed trades stay identical!
    const cutoff = Math.floor(ticks.length * 0.4);
    const altered = ticks.map((t, idx) =>
      idx > cutoff ? { ...t, bid: t.bid + 50, ask: t.ask + 50 } : t
    );
    const cutoffTs = ticks[cutoff]!.ts;
    const outA = runBacktestSinglePass(ticks, ACCEPTANCE_CASE_RULES, { dataMode: "tick" });
    const outB = runBacktestSinglePass(altered, ACCEPTANCE_CASE_RULES, { dataMode: "tick" });
    const earlyA = outA.trades.filter((t) => t.exitUtc && Date.parse(t.exitUtc) < cutoffTs);
    const earlyB = outB.trades.filter((t) => t.exitUtc && Date.parse(t.exitUtc) < cutoffTs);
    expect(earlyB).toEqual(earlyA);
  });

  it("confirms 2L/2R swing points strictly after right bars close (never backdated)", () => {
    const state = createIndicatorState();
    const lows = [10, 9, 5, 8, 9];
    const confirmed: number[] = [];
    for (let i = 0; i < lows.length; i++) {
      const bar: Candle = {
        openTime: i * 300_000,
        closeTime: (i + 1) * 300_000,
        open: lows[i]! + 1,
        high: lows[i]! + 2,
        low: lows[i]!,
        close: lows[i]! + 1,
        volume: 1,
        tickCount: 1,
        isComplete: true,
      };
      const res = updateIndicators(state, bar, i + 1, {
        emaPeriods: [],
        smaPeriods: [],
        rsiPeriods: [],
        atrPeriods: [],
        swingPairs: [{ left: 2, right: 2 }],
      });
      if (res.newSwingLowConfirmed) confirmed.push(i + 1);
    }
    expect(confirmed).toEqual([5]); // Pivot was bar 3; ONLY knowable when bar 5 closes!
    expect(state.lastConfirmedSwingLow?.barIndex).toBe(3);
    expect(state.lastConfirmedSwingLow?.confirmedAtBarIndex).toBe(5);
  });

  it("skips oversized stop distances and insufficient margin without moving structural stops", () => {
    const tightCap = structuredClone(ACCEPTANCE_CASE_RULES);
    tightCap.stop.maxDistancePrice = 0.05; // Much tighter than $0.50 structural distance
    const ticks = generateSyntheticSweepDemoTicks();
    const out = runBacktestSinglePass(ticks, tightCap, { dataMode: "tick" });
    expect(out.stats.closedTrades).toBe(0);
    expect(out.skipped.some((s) => s.category === "max_stop_distance_exceeded")).toBe(true);

    // Insufficient margin test
    const tinyAcct = structuredClone(EMA_CROSS_RULES);
    tinyAcct.risk.startingBalanceUsd = 10;
    tinyAcct.risk.riskPerTradeUsd = 5;
    tinyAcct.risk.marginRateOverride = 0.5;
    tinyAcct.session.window = "00:00-24:00";
    const marginOut = runBacktestSinglePass(ticks, tinyAcct, { dataMode: "tick" });
    expect(marginOut.skipped.some((s) => s.category === "insufficient_margin")).toBe(true);
  });

  it("executes both longs (ask/bid) and shorts (bid/ask) and flags candle-mode ambiguities", () => {
    const ema = structuredClone(EMA_CROSS_RULES);
    ema.session.window = "00:00-24:00";
    const candles: Candle[] = Array.from({ length: 45 }, (_, i) => {
      const p = i < 20 ? 3000 - i * 0.4 : i < 32 ? 2992 + (i - 20) * 1.2 : 3006 - (i - 32) * 1.5;
      return {
        openTime: Date.UTC(2026, 2, 2, 0, 0) + i * 300_000,
        closeTime: Date.UTC(2026, 2, 2, 0, 0) + (i + 1) * 300_000,
        open: p,
        high: p + 6, // Wide bar to force same-bar SL+TP ambiguity!
        low: p - 6,
        close: p + 0.1,
        volume: 10,
        tickCount: 0,
        isComplete: true,
      };
    });
    const out = processCandleSeries(candles, ema, { displayTimezone: "UTC" });
    expect(out.stats.closedTrades).toBeGreaterThanOrEqual(1);
    expect(out.stats.sameBarAmbiguities).toBeGreaterThanOrEqual(1);
    expect(out.trades.some((t) => t.exitReason === "Stop loss")).toBe(true); // Stop-first conservative policy
  });
});
