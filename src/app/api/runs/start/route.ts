import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { start } from "workflow/api";
import { requireOwner } from "@/lib/auth/owner";
import { handleApiError } from "@/lib/api/http";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  countActiveRuns,
  createRunRecord,
  getDatasetById,
  updateRunProgress,
} from "@/lib/db/store";
import { getStorageMode } from "@/lib/db/supabase-server";
import {
  computeWarmupBars,
  StrategyRuleSetSchema,
  validateStrategyRules,
} from "@/lib/rules/schema";
import { BYBIT_LINEAR_SYMBOLS } from "@/lib/data/bybit";
import { ENGINE_VERSION } from "@/lib/engine/backtest";
import { backtestWorkflow } from "@/lib/workflow/backtest-workflow";
import { runBacktestInlineLocal } from "@/lib/workflow/run-inline-local";
import type { EngineAssumptions } from "@/lib/domain/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const StartRunSchema = z.object({
  rules: StrategyRuleSetSchema,
  sourceType: z.enum(["bybit_live", "csv_ticks", "csv_candles", "synthetic_demo"]),
  datasetId: z.string().uuid().nullable().optional(),
  strategyId: z.string().uuid().nullable().optional(),
  strategyVersionId: z.string().uuid().nullable().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  allowPartialRun: z.boolean().default(false),
  displayTimezone: z
    .enum(["Asia/Kolkata", "UTC", "America/New_York", "Europe/London"])
    .default("Asia/Kolkata"),
});

export async function POST(req: Request) {
  try {
    const owner = await requireOwner();
    await checkRateLimit({
      ownerId: owner.ownerId,
      action: "run_start",
      limitPerHour: Number(process.env.TICKDESK_MAX_RUNS_PER_HOUR ?? "30") || 30,
    });

    const maxConcurrent = Number(process.env.TICKDESK_MAX_CONCURRENT_RUNS ?? "3") || 3;
    const active = await countActiveRuns(owner.ownerId);
    if (active >= maxConcurrent) {
      return NextResponse.json(
        { error: `Max concurrent runs (${maxConcurrent}) reached. Wait or cancel an active run.` },
        { status: 429 }
      );
    }

    const body = StartRunSchema.parse(await req.json());
    if (body.startDate > body.endDate) {
      return NextResponse.json(
        { error: "Start date must be on or before end date." },
        { status: 400 }
      );
    }

    const checked = validateStrategyRules(body.rules);
    if (!checked.ok) {
      return NextResponse.json(
        { error: "Rules failed validation.", issues: checked.issues },
        { status: 400 }
      );
    }

    let sourceType = body.sourceType;
    let dataMode: "tick" | "approximate_candle" =
      sourceType === "csv_candles" || sourceType === "bybit_live"
        ? "approximate_candle"
        : "tick";

    if (sourceType === "bybit_live") {
      if (!BYBIT_LINEAR_SYMBOLS.includes(checked.rules.symbol)) {
        return NextResponse.json(
          {
            error: `Symbol ${checked.rules.symbol} is not a Bybit linear symbol. Choose one of: ${BYBIT_LINEAR_SYMBOLS.join(", ")}.`,
          },
          { status: 400 }
        );
      }
    } else if (sourceType === "csv_ticks" || sourceType === "csv_candles") {
      if (!body.datasetId) {
        return NextResponse.json(
          { error: "Select an imported CSV dataset first (Data page)." },
          { status: 400 }
        );
      }
      const ds = await getDatasetById(owner.ownerId, body.datasetId);
      if (!ds) {
        return NextResponse.json({ error: "Selected dataset was not found." }, { status: 404 });
      }
      if (ds.symbol !== checked.rules.symbol) {
        return NextResponse.json(
          {
            error: `Dataset symbol (${ds.symbol}) does not match strategy symbol (${checked.rules.symbol}).`,
          },
          { status: 400 }
        );
      }
      sourceType = ds.sourceType;
      dataMode = ds.dataMode;
    }

    const isSynthetic = sourceType === "synthetic_demo";
    const assumptions: EngineAssumptions = {
      engineVersion: ENGINE_VERSION,
      dataMode,
      sourceType,
      isSynthetic,
      isPartialData: false,
      approximateCandleSpread: String(checked.rules.costs.candleModeSpreadPrice),
      sameBarPolicy: "stop_first_conservative",
      gapFillPolicy: "limit_price_or_first_quote",
      liquidateAtEnd: checked.rules.costs.liquidateAtEnd,
      theoreticalSizing: checked.rules.risk.theoreticalSizing,
      displayTimezone: body.displayTimezone,
    };

    const inputHash = crypto
      .createHash("sha256")
      .update(
        JSON.stringify({
          rules: checked.rules,
          assumptions,
          sourceType,
          datasetId: body.datasetId ?? null,
          startDate: body.startDate,
          endDate: body.endDate,
          engineVersion: ENGINE_VERSION,
        })
      )
      .digest("hex");

    const run = await createRunRecord({
      ownerId: owner.ownerId,
      strategyId: body.strategyId ?? null,
      strategyVersionId: body.strategyVersionId ?? null,
      datasetId: body.datasetId ?? null,
      isSynthetic,
      allowPartialRun: body.allowPartialRun,
      dataMode,
      symbol: checked.rules.symbol,
      timeframe: checked.rules.timeframe,
      startDateUtc: body.startDate,
      endDateUtc: body.endDate,
      warmupBars: computeWarmupBars(checked.rules),
      engineVersion: ENGINE_VERSION,
      inputHash,
      frozenRules: checked.rules,
      frozenAssumptions: assumptions,
      chunksTotal: 0,
    });

    if (
      process.env.VERCEL === "1" ||
      (getStorageMode() === "supabase" && process.env.TICKDESK_USE_WORKFLOWS !== "false")
    ) {
      const wfRun = await start(backtestWorkflow, [owner.ownerId, run.id]);
      await updateRunProgress(owner.ownerId, run.id, { workflowRunId: wfRun.runId });
      return NextResponse.json({
        runId: run.id,
        runNumber: run.runNumber,
        workflowRunId: wfRun.runId,
        status: "queued",
      });
    }

    void runBacktestInlineLocal(owner.ownerId, run.id);
    return NextResponse.json({
      runId: run.id,
      runNumber: run.runNumber,
      workflowRunId: null,
      status: "queued",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
