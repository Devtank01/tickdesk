import ExcelJS from "exceljs";
import type { RunDetail } from "@/lib/domain/types";
import { sanitizeSpreadsheetCell, TRADE_CSV_HEADERS } from "./csv";

function safeCell(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "boolean") return v;
  return sanitizeSpreadsheetCell(v);
}

/**
 * Generates a real multi-sheet Excel workbook (.xlsx) via ExcelJS with:
 *   1. Summary
 *   2. Trades (full precision)
 *   3. Equity
 *   4. Breakdowns
 *   5. Rules
 *   6. Data quality
 *   7. Skipped signals
 * Protected against spreadsheet formula injection on every text cell.
 */
export async function buildExcelWorkbookBuffer(run: RunDetail): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "TickDesk Strategy Tester";
  wb.created = new Date();

  const headerStyle = (row: ExcelJS.Row) => {
    row.height = 24;
    row.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF111B24" } };
      cell.alignment = { vertical: "middle", horizontal: "left" };
      cell.border = { bottom: { style: "thin", color: { argb: "FF2DD4BF" } } };
    });
  };

  // 1. Summary
  const wsSum = wb.addWorksheet("Summary");
  wsSum.columns = [
    { header: "Metric", key: "metric", width: 34 },
    { header: "Value", key: "value", width: 42 },
  ];
  headerStyle(wsSum.getRow(1));
  const flags: string[] = [];
  if (run.isSynthetic) flags.push("SYNTHETIC DEMO DATA — ILLUSTRATIVE ONLY");
  if (run.isPartialData) flags.push("PARTIAL DATA — COVERAGE GAPS DETECTED");
  if (run.dataMode === "approximate_candle") flags.push("APPROXIMATE CANDLE MODE");
  wsSum.addRow({ metric: "Data Notice", value: safeCell(flags.join(" | ") || "Standard run") });
  wsSum.addRow({ metric: "Run ID", value: safeCell(run.id) });
  wsSum.addRow({ metric: "Run Number", value: run.runNumber });
  wsSum.addRow({ metric: "Symbol", value: safeCell(run.symbol) });
  wsSum.addRow({ metric: "Timeframe", value: safeCell(run.timeframe) });
  wsSum.addRow({ metric: "Date Range (UTC)", value: safeCell(`${run.startDateUtc} to ${run.endDateUtc}`) });
  wsSum.addRow({ metric: "Source Type", value: safeCell(run.sourceType) });
  wsSum.addRow({ metric: "Engine Version", value: safeCell(run.engineVersion) });
  wsSum.addRow({ metric: "Input Hash", value: safeCell(run.inputHash) });
  if (run.summaryStats) {
    for (const [k, v] of Object.entries(run.summaryStats)) {
      wsSum.addRow({ metric: safeCell(k), value: safeCell(v) });
    }
  }

  // 2. Trades
  const wsTrades = wb.addWorksheet("Trades");
  wsTrades.addRow(TRADE_CSV_HEADERS);
  headerStyle(wsTrades.getRow(1));
  for (const t of run.trades) {
    wsTrades.addRow([
      t.tradeSeq,
      safeCell(t.status),
      safeCell(t.side),
      safeCell(t.signalUtc),
      safeCell(t.entryUtc),
      safeCell(t.exitUtc ?? ""),
      safeCell(t.entryPrice),
      safeCell(t.stopLoss),
      safeCell(t.takeProfit),
      safeCell(t.exitPrice ?? ""),
      safeCell(t.sizeUnits),
      safeCell(t.volumeUnit),
      safeCell(t.plannedRiskUsd),
      safeCell(t.realizedRiskUsd),
      safeCell(t.grossPnlUsd),
      safeCell(t.commissionUsd),
      safeCell(t.slippageUsd),
      safeCell(t.financingUsd),
      safeCell(t.netPnlUsd),
      safeCell(t.realizedR ?? ""),
      safeCell(t.runningBalanceUsd),
      safeCell(t.mfeUsd),
      safeCell(t.maeUsd),
      t.holdingSeconds,
      safeCell(t.entrySpread),
      t.sameBarAmbiguity ? "yes" : "no",
      safeCell(t.entryReason),
      safeCell(t.exitReason ?? ""),
    ]);
  }
  wsTrades.columns.forEach((col, i) => {
    col.width = i >= 26 ? 40 : 18;
  });

  // 3. Equity
  const wsEq = wb.addWorksheet("Equity");
  wsEq.addRow(["Timestamp UTC", "Balance USD", "Equity USD", "Drawdown USD", "Drawdown %", "Trade Seq"]);
  headerStyle(wsEq.getRow(1));
  for (const pt of run.equitySeries) {
    wsEq.addRow([
      safeCell(new Date(pt.ts).toISOString()),
      pt.balance,
      pt.equity,
      pt.drawdownUsd,
      pt.drawdownPct,
      pt.tradeSeq ?? "",
    ]);
  }
  wsEq.columns.forEach((col) => {
    col.width = 22;
  });

  // 4. Breakdowns
  const wsBrk = wb.addWorksheet("Breakdowns");
  wsBrk.addRow(["Group", "Bucket", "Trades", "Wins", "Losses", "Breakevens", "Win Rate %", "Net P&L USD", "Avg R", "Profit Factor"]);
  headerStyle(wsBrk.getRow(1));
  if (run.breakdowns) {
    for (const m of run.breakdowns.byMonth) {
      wsBrk.addRow(["Month", safeCell(m.label), m.trades, m.wins, m.losses, m.trades - m.wins - m.losses, m.trades ? Number(((m.wins / m.trades) * 100).toFixed(2)) : null, m.netPnl, null, null]);
    }
    for (const b of run.breakdowns.byDayOfWeek) {
      wsBrk.addRow(["Day of Week", safeCell(b.label), b.trades, b.wins, b.losses, b.breakevens, b.winRatePct, b.netPnl, b.avgR, b.profitFactor]);
    }
    for (const b of run.breakdowns.byHour) {
      wsBrk.addRow(["Hour", safeCell(b.label), b.trades, b.wins, b.losses, b.breakevens, b.winRatePct, b.netPnl, b.avgR, b.profitFactor]);
    }
    for (const b of run.breakdowns.bySession) {
      wsBrk.addRow(["Session", safeCell(b.label), b.trades, b.wins, b.losses, b.breakevens, b.winRatePct, b.netPnl, b.avgR, b.profitFactor]);
    }
    for (const b of run.breakdowns.byDirection) {
      wsBrk.addRow(["Direction", safeCell(b.label), b.trades, b.wins, b.losses, b.breakevens, b.winRatePct, b.netPnl, b.avgR, b.profitFactor]);
    }
  }
  wsBrk.columns.forEach((col) => {
    col.width = 16;
  });

  // 5. Rules
  const wsRules = wb.addWorksheet("Rules");
  wsRules.columns = [
    { header: "Field", key: "field", width: 32 },
    { header: "Value", key: "value", width: 90 },
  ];
  headerStyle(wsRules.getRow(1));
  wsRules.addRow({ field: "Original Strategy Text", value: safeCell(run.originalText ?? "") });
  wsRules.addRow({ field: "Frozen Assumptions JSON", value: safeCell(JSON.stringify(run.frozenAssumptions)) });
  wsRules.addRow({ field: "Frozen Rules JSON", value: safeCell(JSON.stringify(run.frozenRules, null, 2)) });

  // 6. Data quality
  const wsDq = wb.addWorksheet("Data quality");
  wsDq.columns = [
    { header: "Check", key: "check", width: 32 },
    { header: "Result", key: "result", width: 70 },
  ];
  headerStyle(wsDq.getRow(1));
  if (run.coverage) {
    for (const [k, v] of Object.entries(run.coverage)) {
      if (Array.isArray(v)) continue;
      wsDq.addRow({ check: safeCell(k), result: safeCell(v) });
    }
    for (const w of run.coverage.warnings) {
      wsDq.addRow({ check: "Warning", result: safeCell(w) });
    }
    for (const g of run.coverage.gaps) {
      wsDq.addRow({ check: `Gap (${g.classification})`, result: safeCell(`${g.startUtc} to ${g.endUtc} (${g.durationMinutes} min)`) });
    }
  }

  // 7. Skipped signals
  const wsSkip = wb.addWorksheet("Skipped signals");
  wsSkip.addRow(["Seq", "Timestamp UTC", "Category", "Message", "Details"]);
  headerStyle(wsSkip.getRow(1));
  for (const s of run.skipped) {
    wsSkip.addRow([
      s.seq,
      safeCell(s.timestampUtc),
      safeCell(s.category),
      safeCell(s.message),
      safeCell(JSON.stringify(s.details)),
    ]);
  }
  wsSkip.columns.forEach((col, i) => {
    col.width = i >= 3 ? 44 : 22;
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
