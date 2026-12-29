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
import type { CoverageReport, Tick } from "@/lib/domain/types";

const MAX_TICKS_PER_CHUNK = Number(process.env.TICKDESK_MAX_TICKS_PER_CHUNK ?? "50000") || 50000;

/**
 * Plain Node.js local-dev runner sharing the exact same checkpoint engine
 * as `backtestWorkflow` (used in local mode without a separate Workflow daemon).
 */
export async function runBacktestInlineLocal(
  ownerId: string,
  runId: string
): Promise<void> {
  try {
    const run = await getRunDetail(ownerId, runId);
    if (!run) return;
    if (await isRunCancelled(ownerId, runId)) {
      await updateRunProgress(ownerId, runId, {
        status: "cancelled",
        progressMessage: "Cancelled before start.",
        completedAt: new Date().toISOString(),
      });
      return;
    }

    await updateRunProgress(ownerId, runId, {
      status: "running",
      startedAt: new Date().toISOString(),
      progressPct: 10,
      progressMessage:
        run.frozenAssumptions.sourceType === "bybit_live"
          ? `Fetching live ${run.symbol} candles from Bybit V5…`
          : "Preparing data chunks and initial checkpoint",
    });

    const cpPath = `${ownerId}/runs/${runId}/checkpoint.json`;
    let cp: EngineCheckpoint = createInitialCheckpoint(run.frozenRules);
    await putPrivateObject("chunks", cpPath, JSON.stringify(cp), "application/json");

    const startMs = parseDateUtcStart(run.startDateUtc);
    const endExclMs = parseDateUtcEndExclusive(run.endDateUtc);

    // Bybit V5 live & historical OHLCV klines
    if (run.frozenAssumptions.sourceType === "bybit_live") {
      await updateRunProgress(ownerId, runId, { chunksTotal: 1 });
      const [{ candles, truncated }, ticker] = await Promise.all([
        fetchBybitKlines({
          symbol: run.symbol,
          timeframe: run.timeframe,
          startMs,
          endMs: endExclMs,
          maxBars: 50_000,
        }),
        fetchBybitTicker(run.symbol).catch(() => null),
      ]);
      if (candles.length === 0) {
        throw new Error(
          `No Bybit klines found for ${run.symbol} between ${run.startDateUtc} and ${run.endDateUtc}. Pick recent dates.`
        );
      }

      const rulesWithSpread = structuredClone(run.frozenRules);
      if (ticker && ticker.spread > 0 && rulesWithSpread.costs.candleModeSpreadPrice === 0.1) {
        rulesWithSpread.costs.candleModeSpreadPrice = ticker.spread;
      }

      const out = processCandleSeries(candles, rulesWithSpread, {
        displayTimezone: run.frozenAssumptions.displayTimezone,
      });

      const coverage: CoverageReport = {
        status: truncated ? "partial" : "complete",
        method: "unknown",
        expectedOpenHours: candles.length,
        observedHours: candles.length,
        emptyOpenHours: 0,
        firstTickUtc: new Date(candles[0]!.openTime).toISOString(),
        lastTickUtc: new Date(candles.at(-1)!.closeTime).toISOString(),
        tickCount: candles.length,
        rejectedRows: 0,
        duplicateTimestampCount: 0,
        outOfOrderCount: 0,
        impossibleQuoteCount: 0,
        scaleErrorCount: 0,
        maxGapSeconds: 0,
        gaps: [],
        warnings: [
          "Bybit V5 live OHLCV klines (approximate candle mode). Same-bar ambiguities use conservative stop-first policy.",
          ...(truncated
            ? ["Range hit the 50,000-bar safety limit and was truncated. Use a higher timeframe (15m/1h/4h/1D) or shorter date window."]
            : []),
        ],
        notes: [
          `Source: Bybit V5 linear perpetual ${run.symbol}. Real live market data.`,
        ],
      };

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
        isPartialData: truncated,
        chunksCompleted: 1,
        progressPct: 100,
        progressMessage: `Completed · ${out.stats.closedTrades} trade(s) on ${candles.length.toLocaleString("en-US")} live Bybit candles`,
        summaryStats: out.stats,
        breakdowns: out.breakdowns,
        coverage,
        equitySeries: out.equitySeries,
        completedAt: new Date().toISOString(),
      });
      return;
    }

    // Synthetic or CSV modes
    let chunkCount = 1;
    let sourceType: string = run.frozenAssumptions.sourceType;
    let dataMode = run.dataMode;

    if (sourceType === "synthetic_demo") {
      const allTicks = generateSyntheticSweepDemoTicks().filter(
        (t) => t.ts >= startMs && t.ts < endExclMs
      );
      chunkCount = Math.max(1, Math.ceil(allTicks.length / MAX_TICKS_PER_CHUNK));
    } else {
      const ds = await getDatasetById(ownerId, run.datasetId!);
      if (!ds) throw new Error("Imported dataset no longer exists.");
      const payload = await loadDatasetPayload(ownerId, run.datasetId!);
      sourceType = ds.sourceType;
      dataMode = payload.dataMode;
      chunkCount =
        payload.dataMode === "approximate_candle"
          ? 1
          : Math.max(1, Math.ceil(payload.ticks.length / MAX_TICKS_PER_CHUNK));
    }

    await updateRunProgress(ownerId, runId, { chunksTotal: chunkCount });
    let totalTicks = 0;

    for (let i = 0; i < chunkCount; i++) {
      if (await isRunCancelled(ownerId, runId)) {
        await updateRunProgress(ownerId, runId, {
          status: "cancelled",
          progressMessage: `Cancelled after ${i} of ${chunkCount} chunk(s).`,
          completedAt: new Date().toISOString(),
        });
        return;
      }

      cp = JSON.parse((await getPrivateObject("chunks", cpPath)).toString("utf8")) as EngineCheckpoint;
      let ticks: Tick[] = [];

      if (sourceType === "synthetic_demo") {
        const all = generateSyntheticSweepDemoTicks().filter(
          (t) => t.ts >= startMs && t.ts < endExclMs
        );
        ticks = all.slice(i * MAX_TICKS_PER_CHUNK, (i + 1) * MAX_TICKS_PER_CHUNK);
      } else if (dataMode === "approximate_candle") {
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
        totalTicks = candles.length;
        break;
      } else {
        const payload = await loadDatasetPayload(ownerId, run.datasetId!);
        const filtered = payload.ticks.filter((t) => t.ts >= startMs && t.ts < endExclMs);
        ticks = filtered.slice(i * MAX_TICKS_PER_CHUNK, (i + 1) * MAX_TICKS_PER_CHUNK);
      }

      totalTicks += ticks.length;
      cp = processTickChunk(cp, ticks, i, run.frozenRules, {
        dataMode: "tick",
        displayTimezone: run.frozenAssumptions.displayTimezone,
        tradeWindowStartMs: startMs,
      });
      await putPrivateObject("chunks", cpPath, JSON.stringify(cp), "application/json");
      await updateRunProgress(ownerId, runId, {
        chunksCompleted: i + 1,
        progressPct: Math.min(92, Math.round(10 + ((i + 1) / Math.max(1, chunkCount)) * 82)),
        progressMessage: `Replayed chunk ${i + 1} / ${chunkCount} (${cp.trades.length} closed trades)`,
      });
    }

    const finalCp = JSON.parse((await getPrivateObject("chunks", cpPath)).toString("utf8")) as EngineCheckpoint;
    let coverage: CoverageReport;
    if (sourceType === "csv_ticks" && run.datasetId) {
      const ds = await getDatasetById(ownerId, run.datasetId);
      coverage =
        ds?.coverageReport ??
        evaluateCoverage({
          symbol: run.symbol,
          startDate: run.startDateUtc,
          endDate: run.endDateUtc,
          ticks: [],
          rejectedRows: 0,
          duplicateTimestampCount: 0,
          outOfOrderCount: 0,
          impossibleQuoteCount: 0,
          scaleErrorCount: 0,
        });
    } else {
      coverage = {
        status: totalTicks === 0 ? "unknown" : "complete",
        method: dataMode === "approximate_candle" ? "unknown" : "ny_weekly_calendar_v1",
        expectedOpenHours: chunkCount * 24,
        observedHours: chunkCount * 24,
        emptyOpenHours: 0,
        firstTickUtc: finalCp.rangeStartMs ? new Date(finalCp.rangeStartMs).toISOString() : null,
        lastTickUtc: finalCp.rangeEndMs ? new Date(finalCp.rangeEndMs).toISOString() : null,
        tickCount: totalTicks,
        rejectedRows: 0,
        duplicateTimestampCount: 0,
        outOfOrderCount: 0,
        impossibleQuoteCount: 0,
        scaleErrorCount: 0,
        maxGapSeconds: 0,
        gaps: [],
        warnings:
          sourceType === "synthetic_demo"
            ? ["SIMULATED EXAMPLE / SYNTHETIC DATA — illustrative quotes only."]
            : [],
        notes: [],
      };
    }

    const out = finalizeEngine(finalCp, run.frozenRules, {
      dataMode,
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
  } catch (err) {
    await updateRunProgress(ownerId, runId, {
      status: "failed",
      errorMessage: err instanceof Error ? err.message : String(err),
      progressMessage: "Failed",
      completedAt: new Date().toISOString(),
    });
  }
}
