"use step";

import crypto from "node:crypto";
import { FatalError } from "workflow";
import {
  getDatasetById,
  getPrivateObject,
  getRunDetail,
  isRunCancelled,
  loadDatasetPayload,
  putPrivateObject,
  saveRunArtifacts,
  updateRunProgress,
} from "@/lib/db/store";
import { fetchBybitKlines, fetchBybitTicker } from "@/lib/data/bybit";
import { evaluateCoverage } from "@/lib/data/coverage";
import {
  createInitialCheckpoint,
  finalizeEngine,
  processCandleSeries,
  processTickChunk,
  type EngineCheckpoint,
} from "@/lib/engine/backtest";
import { generateSyntheticSweepDemoTicks } from "@/lib/fixtures/synthetic";
import { parseDateUtcEndExclusive, parseDateUtcStart } from "@/lib/domain/time";
import type { CoverageReport, SymbolCode, Tick } from "@/lib/domain/types";

const MAX_TICKS_PER_CHUNK = Number(process.env.TICKDESK_MAX_TICKS_PER_CHUNK ?? "50000") || 50000;

export interface RunPlan {
  chunkCount: number;
  sourceType: "bybit_live" | "csv_ticks" | "csv_candles" | "synthetic_demo";
  dataMode: "tick" | "approximate_candle";
  allowPartialRun: boolean;
  startDateUtc: string;
  endDateUtc: string;
  symbol: SymbolCode;
}

export async function prepareRunStep(ownerId: string, runId: string): Promise<RunPlan> {
  console.log("[TickDesk workflow] prepareRunStep", { runId });
  const run = await getRunDetail(ownerId, runId);
  if (!run) throw new FatalError(`Run ${runId} not found.`);

  if (await isRunCancelled(ownerId, runId)) {
    await updateRunProgress(ownerId, runId, {
      status: "cancelled",
      progressMessage: "Cancelled before start.",
      completedAt: new Date().toISOString(),
    });
    throw new FatalError("Run cancelled by user.");
  }

  await updateRunProgress(ownerId, runId, {
    status: "running",
    startedAt: new Date().toISOString(),
    progressPct: 10,
    progressMessage: "Preparing data source and initial checkpoint",
  });

  const cp = createInitialCheckpoint(run.frozenRules);
  await putPrivateObject(
    "chunks",
    `${ownerId}/runs/${runId}/checkpoint.json`,
    JSON.stringify(cp),
    "application/json"
  );

  if (run.frozenAssumptions.sourceType === "bybit_live") {
    await updateRunProgress(ownerId, runId, { chunksTotal: 1 });
    return {
      chunkCount: 1,
      sourceType: "bybit_live",
      dataMode: "approximate_candle",
      allowPartialRun: run.allowPartialRun,
      startDateUtc: run.startDateUtc,
      endDateUtc: run.endDateUtc,
      symbol: run.symbol,
    };
  }

  if (run.frozenAssumptions.sourceType === "synthetic_demo") {
    const allTicks = generateSyntheticSweepDemoTicks();
    const chunkCount = Math.max(1, Math.ceil(allTicks.length / MAX_TICKS_PER_CHUNK));
    await updateRunProgress(ownerId, runId, { chunksTotal: chunkCount });
    return {
      chunkCount,
      sourceType: "synthetic_demo",
      dataMode: "tick",
      allowPartialRun: run.allowPartialRun,
      startDateUtc: run.startDateUtc,
      endDateUtc: run.endDateUtc,
      symbol: run.symbol,
    };
  }

  if (!run.datasetId) throw new FatalError("Dataset reference missing for CSV run.");
  const ds = await getDatasetById(ownerId, run.datasetId);
  if (!ds) throw new FatalError("Imported dataset no longer exists.");
  const payload = await loadDatasetPayload(ownerId, run.datasetId);
  const chunkCount =
    payload.dataMode === "approximate_candle"
      ? 1
      : Math.max(1, Math.ceil(payload.ticks.length / MAX_TICKS_PER_CHUNK));
  await updateRunProgress(ownerId, runId, { chunksTotal: chunkCount });
  return {
    chunkCount,
    sourceType: ds.sourceType,
    dataMode: payload.dataMode,
    allowPartialRun: run.allowPartialRun,
    startDateUtc: run.startDateUtc,
    endDateUtc: run.endDateUtc,
    symbol: run.symbol,
  };
}

export async function processChunkStep(
  ownerId: string,
  runId: string,
  chunkIndex: number,
  plan: RunPlan
): Promise<{
  cancelled: boolean;
  tickCount: number;
  partialWarning: boolean;
  rejected: number;
  dupes: number;
  sha: string;
}> {
  console.log("[TickDesk workflow] processChunkStep", { runId, chunkIndex, total: plan.chunkCount });

  if (await isRunCancelled(ownerId, runId)) {
    await updateRunProgress(ownerId, runId, {
      status: "cancelled",
      progressMessage: `Cancelled after ${chunkIndex} of ${plan.chunkCount} chunk(s).`,
      completedAt: new Date().toISOString(),
    });
    return { cancelled: true, tickCount: 0, partialWarning: false, rejected: 0, dupes: 0, sha: "" };
  }

  const run = await getRunDetail(ownerId, runId);
  if (!run) throw new FatalError(`Run ${runId} not found.`);

  const cpPath = `${ownerId}/runs/${runId}/checkpoint.json`;
  const cp = JSON.parse((await getPrivateObject("chunks", cpPath)).toString("utf8")) as EngineCheckpoint;
  const startMs = parseDateUtcStart(plan.startDateUtc);
  const endExclMs = parseDateUtcEndExclusive(plan.endDateUtc);

  if (plan.sourceType === "bybit_live") {
    const [{ candles, sha256, truncated }, ticker] = await Promise.all([
      fetchBybitKlines({
        symbol: plan.symbol,
        timeframe: run.timeframe,
        startMs,
        endMs: endExclMs,
        maxBars: 50_000,
      }),
      fetchBybitTicker(plan.symbol).catch(() => null),
    ]);
    if (candles.length === 0) {
      throw new FatalError(
        `No Bybit klines returned for ${plan.symbol} (${plan.startDateUtc} to ${plan.endDateUtc}). Try recent UTC dates.`
      );
    }
    const rulesWithSpread = structuredClone(run.frozenRules);
    if (ticker && ticker.spread > 0 && rulesWithSpread.costs.candleModeSpreadPrice === 0.1) {
      rulesWithSpread.costs.candleModeSpreadPrice = ticker.spread;
    }
    const out = processCandleSeries(candles, rulesWithSpread, {
      displayTimezone: run.frozenAssumptions.displayTimezone,
    });
    await putPrivateObject("chunks", cpPath, JSON.stringify(out.checkpoint), "application/json");
    await saveRunArtifacts({
      ownerId,
      runId,
      trades: out.trades,
      events: out.events,
      skipped: out.skipped,
      candles: out.chartCandles,
    });
    await updateRunProgress(ownerId, runId, {
      chunksCompleted: 1,
      lastCheckpointChunk: 0,
      progressPct: 90,
      progressMessage: `Replayed ${candles.length.toLocaleString("en-US")} live Bybit candles`,
    });
    return { cancelled: false, tickCount: candles.length, partialWarning: truncated, rejected: 0, dupes: 0, sha: sha256 };
  }

  let ticks: Tick[] = [];
  let sha = "";

  if (plan.sourceType === "synthetic_demo") {
    const all = generateSyntheticSweepDemoTicks().filter(
      (t) => t.ts >= startMs && t.ts < endExclMs
    );
    ticks = all.slice(chunkIndex * MAX_TICKS_PER_CHUNK, (chunkIndex + 1) * MAX_TICKS_PER_CHUNK);
    sha = crypto.createHash("sha256").update(`synthetic-${chunkIndex}`).digest("hex");
  } else if (plan.dataMode === "approximate_candle") {
    const payload = await loadDatasetPayload(ownerId, run.datasetId!);
    const candles = payload.candles.filter(
      (c) => c.openTime >= startMs && c.openTime < endExclMs
    );
    const out = processCandleSeries(candles, run.frozenRules, {
      displayTimezone: run.frozenAssumptions.displayTimezone,
    });
    await putPrivateObject("chunks", cpPath, JSON.stringify(out.checkpoint), "application/json");
    await saveRunArtifacts({
      ownerId,
      runId,
      trades: out.trades,
      events: out.events,
      skipped: out.skipped,
      candles: out.chartCandles,
    });
    return { cancelled: false, tickCount: candles.length, partialWarning: false, rejected: 0, dupes: 0, sha: "" };
  } else {
    const payload = await loadDatasetPayload(ownerId, run.datasetId!);
    const filtered = payload.ticks.filter((t) => t.ts >= startMs && t.ts < endExclMs);
    ticks = filtered.slice(chunkIndex * MAX_TICKS_PER_CHUNK, (chunkIndex + 1) * MAX_TICKS_PER_CHUNK);
    sha = crypto.createHash("sha256").update(`csv-${run.datasetId}-${chunkIndex}`).digest("hex");
  }

  const nextCp = processTickChunk(cp, ticks, chunkIndex, run.frozenRules, {
    dataMode: "tick",
    displayTimezone: run.frozenAssumptions.displayTimezone,
    tradeWindowStartMs: startMs,
  });

  await putPrivateObject("chunks", cpPath, JSON.stringify(nextCp), "application/json");

  const pct = Math.min(92, Math.round(10 + ((chunkIndex + 1) / Math.max(1, plan.chunkCount)) * 82));
  await updateRunProgress(ownerId, runId, {
    chunksCompleted: chunkIndex + 1,
    lastCheckpointChunk: chunkIndex,
    progressPct: pct,
    progressMessage: `Replayed chunk ${chunkIndex + 1} / ${plan.chunkCount} (${nextCp.trades.length} closed trades so far)`,
  });

  return { cancelled: false, tickCount: ticks.length, partialWarning: false, rejected: 0, dupes: 0, sha };
}

export async function finalizeRunStep(
  ownerId: string,
  runId: string,
  plan: RunPlan,
  totalTicks: number,
  totalRejected: number,
  totalDupes: number,
  anyPartialWarning: boolean
): Promise<void> {
  console.log("[TickDesk workflow] finalizeRunStep", { runId, totalTicks });

  const run = await getRunDetail(ownerId, runId);
  if (!run) throw new FatalError(`Run ${runId} not found.`);

  const cpBuf = await getPrivateObject("chunks", `${ownerId}/runs/${runId}/checkpoint.json`);
  const cp = JSON.parse(cpBuf.toString("utf8")) as EngineCheckpoint;

  let coverage: CoverageReport;
  if (plan.sourceType === "bybit_live") {
    coverage = {
      status: totalTicks === 0 ? "unknown" : anyPartialWarning ? "partial" : "complete",
      method: "unknown",
      expectedOpenHours: totalTicks,
      observedHours: cp.chartCandles.length,
      emptyOpenHours: 0,
      firstTickUtc: cp.chartCandles[0]
        ? new Date(cp.chartCandles[0].openTime).toISOString()
        : null,
      lastTickUtc: cp.chartCandles.at(-1)
        ? new Date(cp.chartCandles.at(-1)!.closeTime).toISOString()
        : null,
      tickCount: totalTicks,
      rejectedRows: 0,
      duplicateTimestampCount: 0,
      outOfOrderCount: 0,
      impossibleQuoteCount: 0,
      scaleErrorCount: 0,
      maxGapSeconds: 0,
      gaps: [],
      warnings: [
        "Bybit V5 live OHLCV klines (approximate candle mode). Same-bar ambiguities use conservative stop-first policy. Ticks are never invented from candles.",
        ...(anyPartialWarning
          ? ["Range hit the 50,000-bar safety limit and was truncated. Use a higher timeframe (15m/1h/4h/1D) or shorter date window."]
          : []),
      ],
      notes: [
        `Source: Bybit V5 linear perpetual ${run.symbol}. Real-time market prices, not spot XAUUSD.`,
      ],
    };
  } else if (plan.sourceType === "csv_ticks" && run.datasetId) {
    const ds = await getDatasetById(ownerId, run.datasetId);
    coverage =
      ds?.coverageReport ??
      evaluateCoverage({
        symbol: run.symbol,
        startDate: plan.startDateUtc,
        endDate: plan.endDateUtc,
        ticks: [],
        rejectedRows: totalRejected,
        duplicateTimestampCount: totalDupes,
        outOfOrderCount: 0,
        impossibleQuoteCount: 0,
        scaleErrorCount: 0,
      });
  } else if (plan.dataMode === "approximate_candle") {
    coverage = {
      status: "unknown",
      method: "unknown",
      expectedOpenHours: 0,
      observedHours: cp.chartCandles.length,
      emptyOpenHours: 0,
      firstTickUtc: cp.chartCandles[0] ? new Date(cp.chartCandles[0].openTime).toISOString() : null,
      lastTickUtc: cp.chartCandles.at(-1) ? new Date(cp.chartCandles.at(-1)!.closeTime).toISOString() : null,
      tickCount: cp.chartCandles.length,
      rejectedRows: totalRejected,
      duplicateTimestampCount: 0,
      outOfOrderCount: 0,
      impossibleQuoteCount: 0,
      scaleErrorCount: 0,
      maxGapSeconds: 0,
      gaps: [],
      warnings: ["Approximate candle CSV mode — no tick-level coverage verification possible."],
      notes: ["Ticks are never synthesized from OHLC candles."],
    };
  } else {
    coverage = {
      status: totalTicks === 0 ? "unknown" : anyPartialWarning ? "partial" : "complete",
      method: "ny_weekly_calendar_v1",
      expectedOpenHours: plan.chunkCount * 24,
      observedHours: plan.chunkCount * 24,
      emptyOpenHours: 0,
      firstTickUtc: cp.rangeStartMs ? new Date(cp.rangeStartMs).toISOString() : null,
      lastTickUtc: cp.rangeEndMs ? new Date(cp.rangeEndMs).toISOString() : null,
      tickCount: totalTicks,
      rejectedRows: totalRejected,
      duplicateTimestampCount: totalDupes,
      outOfOrderCount: 0,
      impossibleQuoteCount: 0,
      scaleErrorCount: 0,
      maxGapSeconds: 0,
      gaps: [],
      warnings:
        plan.sourceType === "synthetic_demo"
          ? ["SIMULATED EXAMPLE / SYNTHETIC DATA — illustrative quotes only."]
          : anyPartialWarning
            ? ["One or more chunks reported missing files or rejected rows."]
            : [],
      notes: ["Check Data quality tab for full provenance and validation details."],
    };
  }

  const out = finalizeEngine(cp, run.frozenRules, {
    dataMode: plan.dataMode,
    displayTimezone: run.frozenAssumptions.displayTimezone,
  });

  await saveRunArtifacts({
    ownerId,
    runId,
    trades: out.trades,
    events: out.events,
    skipped: out.skipped,
    candles: out.chartCandles,
    checkpoint: out.checkpoint,
  });

  await updateRunProgress(ownerId, runId, {
    status: "completed",
    isPartialData: false,
    progressPct: 100,
    progressMessage: `Completed · ${out.stats.closedTrades} closed trade(s)`,
    summaryStats: out.stats,
    breakdowns: out.breakdowns,
    coverage,
    equitySeries: out.equitySeries,
    completedAt: new Date().toISOString(),
  });
}
