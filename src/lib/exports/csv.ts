import type { TradeRecord } from "@/lib/domain/types";

/**
 * Neutralizes spreadsheet formula injection (OWASP CSV injection):
 * any cell string beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` is prefixed with `'`.
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function csvQuote(raw: string): string {
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replaceAll('"', '""')}"`;
  }
  return raw;
}

export const TRADE_CSV_HEADERS = [
  "Trade ID",
  "Status",
  "Side",
  "Signal UTC",
  "Entry UTC",
  "Exit UTC",
  "Entry Price",
  "Stop Loss",
  "Take Profit",
  "Exit Price",
  "Size",
  "Unit",
  "Planned Risk USD",
  "Realized Risk USD",
  "Gross P&L USD",
  "Commission USD",
  "Slippage USD",
  "Financing USD",
  "Net P&L USD",
  "Realized R",
  "Running Balance USD",
  "MFE USD",
  "MAE USD",
  "Holding Seconds",
  "Entry Spread",
  "Same-Bar Ambiguity",
  "Entry Reason",
  "Exit Reason",
];

/** Builds a full-precision UTF-8 CSV of all trades, protected against formula injection. */
export function buildTradesCsv(trades: TradeRecord[]): string {
  const rows: string[] = [TRADE_CSV_HEADERS.map(csvQuote).join(",")];
  for (const t of trades) {
    const cells = [
      t.tradeSeq,
      t.status,
      t.side,
      t.signalUtc,
      t.entryUtc,
      t.exitUtc ?? "",
      t.entryPrice,
      t.stopLoss,
      t.takeProfit,
      t.exitPrice ?? "",
      t.sizeUnits,
      t.volumeUnit,
      t.plannedRiskUsd,
      t.realizedRiskUsd,
      t.grossPnlUsd,
      t.commissionUsd,
      t.slippageUsd,
      t.financingUsd,
      t.netPnlUsd,
      t.realizedR ?? "",
      t.runningBalanceUsd,
      t.mfeUsd,
      t.maeUsd,
      t.holdingSeconds,
      t.entrySpread,
      t.sameBarAmbiguity ? "yes" : "no",
      t.entryReason,
      t.exitReason ?? "",
    ];
    rows.push(
      cells
        .map((c) => csvQuote(sanitizeSpreadsheetCell(c)))
        .join(",")
    );
  }
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
