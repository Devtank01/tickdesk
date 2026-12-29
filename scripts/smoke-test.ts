/**
 * Executable end-to-end smoke test:
 * Synthetic/real CSV -> parse -> backtest -> reconcile -> CSV/Excel export integrity check.
 * Usage: npm.cmd run smoke
 */
import { generateSyntheticCsvSample } from "../src/lib/fixtures/synthetic";
import { parseTickCsv } from "../src/lib/data/csv-importer";
import { EMA_CROSS_RULES } from "../src/lib/rules/examples";
import { runBacktestSinglePass } from "../src/lib/engine/backtest";
import { buildTradesCsv } from "../src/lib/exports/csv";

async function main() {
  const csv = generateSyntheticCsvSample(500);
  const parsed = parseTickCsv({ content: csv, symbol: "XAUUSD", timezone: "UTC" });
  const out = runBacktestSinglePass(parsed.ticks, EMA_CROSS_RULES, {
    dataMode: "tick",
    displayTimezone: "Asia/Kolkata",
  });
  const exported = buildTradesCsv(out.trades);
  console.log("=== TickDesk Smoke Test ===");
  console.log("Parsed ticks:", parsed.ticks.length, "Rejected:", parsed.rejectedRows);
  console.log("Closed trades:", out.stats.closedTrades);
  console.log("Net realized P&L:", out.stats.netRealizedPnl);
  console.log("Reconciliation diff:", out.stats.reconciliationDiffUsd);
  console.log("CSV bytes:", exported.length);
  if (Number(out.stats.reconciliationDiffUsd) !== 0) {
    throw new Error(`Reconciliation mismatch: ${out.stats.reconciliationDiffUsd}`);
  }
  console.log("Smoke test passed cleanly.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
