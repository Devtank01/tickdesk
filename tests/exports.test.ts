import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { buildTradesCsv, sanitizeSpreadsheetCell } from "@/lib/exports/csv";
import { buildExcelWorkbookBuffer } from "@/lib/exports/excel";
import { ACCEPTANCE_CASE_RULES } from "@/lib/rules/examples";
import { runBacktestSinglePass } from "@/lib/engine/backtest";
import { generateSyntheticSweepDemoTicks } from "@/lib/fixtures/synthetic";
import type { RunDetail } from "@/lib/domain/types";

describe("CSV & Excel exports + formula injection protection", () => {
  it("neutralizes spreadsheet formula injection prefixes", () => {
    expect(sanitizeSpreadsheetCell("=1+1")).toBe("'=1+1");
    expect(sanitizeSpreadsheetCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
    expect(sanitizeSpreadsheetCell("-5")).toBe("'-5");
    expect(sanitizeSpreadsheetCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(sanitizeSpreadsheetCell("Normal text")).toBe("Normal text");
  });

  it("produces reconciled CSV and 7-sheet Excel workbook", async () => {
    const ticks = generateSyntheticSweepDemoTicks();
    const out = runBacktestSinglePass(ticks, ACCEPTANCE_CASE_RULES, {
      dataMode: "tick",
      displayTimezone: "UTC",
    });

    const csv = buildTradesCsv(out.trades);
    expect(csv).toContain("Trade ID");
    expect(csv.trim().split("\r\n").length).toBe(out.trades.length + 1);

    const fakeRun: RunDetail = {
      id: "00000000-0000-0000-0000-000000000099",
      runNumber: 14,
      strategyId: null,
      strategyVersionId: null,
      datasetId: null,
      workflowRunId: null,
      status: "completed",
      cancelRequested: false,
      isSynthetic: true,
      isPartialData: false,
      allowPartialRun: false,
      dataMode: "tick",
      symbol: "XAUUSD",
      timeframe: "5m",
      startDateUtc: "2026-03-02",
      endDateUtc: "2026-03-11",
      warmupBars: 25,
      engineVersion: "tickdesk-engine@1.0.0",
      inputHash: "abc123",
      frozenRules: ACCEPTANCE_CASE_RULES,
      frozenAssumptions: {
        engineVersion: "tickdesk-engine@1.0.0",
        dataMode: "tick",
        sourceType: "synthetic_demo",
        isSynthetic: true,
        isPartialData: false,
        approximateCandleSpread: "0.1",
        sameBarPolicy: "stop_first_conservative",
        gapFillPolicy: "limit_price_or_first_quote",
        liquidateAtEnd: false,
        theoreticalSizing: false,
        displayTimezone: "UTC",
      },
      progressPct: 100,
      progressMessage: "Completed",
      chunksTotal: 1,
      chunksCompleted: 1,
      summaryStats: out.stats,
      breakdowns: out.breakdowns,
      coverage: {
        status: "complete",
        method: "ny_weekly_calendar_v1",
        expectedOpenHours: 160,
        observedHours: 160,
        emptyOpenHours: 0,
        firstTickUtc: null,
        lastTickUtc: null,
        tickCount: ticks.length,
        rejectedRows: 0,
        duplicateTimestampCount: 0,
        outOfOrderCount: 0,
        impossibleQuoteCount: 0,
        scaleErrorCount: 0,
        maxGapSeconds: 0,
        gaps: [],
        warnings: ["=IMPORTXML('evil')"],
        notes: [],
      },
      equitySeries: out.equitySeries,
      errorMessage: null,
      startedAt: null,
      completedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      trades: out.trades,
      events: out.events,
      skipped: out.skipped,
      candles: out.chartCandles,
      datasetLabel: "Synthetic Demo",
      sourceType: "synthetic_demo",
      strategyName: "Acceptance Case",
      strategyVersionNumber: 1,
      originalText: "=EVIL()",
    };

    const buf = await buildExcelWorkbookBuffer(fakeRun);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "Summary",
      "Trades",
      "Equity",
      "Breakdowns",
      "Rules",
      "Data quality",
      "Skipped signals",
    ]);
    const tradesSheet = wb.getWorksheet("Trades")!;
    expect(tradesSheet.rowCount).toBe(out.trades.length + 1);
    const rulesSheet = wb.getWorksheet("Rules")!;
    expect(rulesSheet.getRow(2).getCell(2).value).toBe("'=EVIL()");
  });
});
