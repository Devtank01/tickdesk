"use client";

import React, { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  AlertTriangle,
} from "lucide-react";
import type {
  DisplayTimezone,
  RunDetail,
  TradeRecord,
} from "@/lib/domain/types";
import {
  formatMoney,
  formatPercent,
  formatPrice,
  formatR,
} from "@/lib/domain/decimal";
import { classifySessionLabel, formatShortDateTime } from "@/lib/domain/time";
import { EquityCurveChart } from "./EquityCurveChart";

export type ResultsTab =
  | "overview"
  | "trades"
  | "breakdowns"
  | "data_quality"
  | "run_log";

interface ResultsPanelProps {
  run: RunDetail | null;
  displayDecimals: number;
  displayTimezone: DisplayTimezone;
  selectedTradeSeq: number | null;
  onSelectTrade: (trade: TradeRecord) => void;
  activeTab: ResultsTab;
  onTabChange: (tab: ResultsTab) => void;
}

const PAGE_SIZE = 6;

export function ResultsPanel({
  run,
  displayDecimals,
  displayTimezone,
  selectedTradeSeq,
  onSelectTrade,
  activeTab,
  onTabChange,
}: ResultsPanelProps) {
  const [exportOpen, setExportOpen] = useState(false);
  const [sideFilter, setSideFilter] = useState<"all" | "long" | "short">("all");
  const [outcomeFilter, setOutcomeFilter] = useState<"all" | "win" | "loss" | "be">("all");
  const [sessionFilter, setSessionFilter] = useState<string>("all");
  const [page, setPage] = useState(0);

  const filteredTrades = useMemo(() => {
    if (!run) return [];
    return run.trades
      .filter((t) => {
        if (sideFilter !== "all" && t.side !== sideFilter) return false;
        const net = Number(t.netPnlUsd);
        if (outcomeFilter === "win" && net <= 1e-9) return false;
        if (outcomeFilter === "loss" && net >= -1e-9) return false;
        if (outcomeFilter === "be" && Math.abs(net) > 1e-9) return false;
        if (sessionFilter !== "all") {
          const s = classifySessionLabel(Date.parse(t.entryUtc));
          if (s !== sessionFilter) return false;
        }
        return true;
      })
      .sort((a, b) => b.tradeSeq - a.tradeSeq);
  }, [run, sideFilter, outcomeFilter, sessionFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredTrades.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pagedTrades = filteredTrades.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const stats = run?.summaryStats ?? null;
  const tabs: { id: ResultsTab; label: string; count?: number }[] = [
    { id: "overview", label: "Overview" },
    { id: "trades", label: "Trades", count: stats?.closedTrades ?? run?.trades.length ?? 0 },
    { id: "breakdowns", label: "Breakdowns" },
    { id: "data_quality", label: "Data quality" },
    { id: "run_log", label: "Run log" },
  ];

  const handleDownload = (format: "xlsx" | "csv" | "json") => {
    if (!run) return;
    setExportOpen(false);
    const a = document.createElement("a");
    a.href = `/api/runs/${run.id}/export?format=${format}`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <section
      aria-label="Backtest results"
      className="h-full flex flex-col bg-[var(--td-surface)] border-t border-[var(--td-border)] overflow-hidden"
    >
      {/* Tab bar matching TickDesk-UI.pdf */}
      <div className="shrink-0 h-[44px] px-4 border-b border-[var(--td-border)] flex items-center justify-between gap-2 overflow-x-auto">
        <div role="tablist" className="flex items-center gap-5 h-full shrink-0">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={`relative h-full flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap cursor-pointer bg-transparent border-0 px-0.5 transition-colors ${
                  active
                    ? "text-[var(--td-text)]"
                    : "text-[var(--td-text-muted)] hover:text-[var(--td-text)]"
                }`}
              >
                {tab.label}
                {tab.count !== undefined && (
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10.5px] font-mono-price ${
                      active
                        ? "bg-[var(--td-cyan-dim)] text-[var(--td-cyan)]"
                        : "bg-[#192632] text-[var(--td-text-muted)]"
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--td-cyan)]" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {run && (
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 text-[12px] font-mono-price ${
                run.status === "completed"
                  ? "text-[var(--td-mint)]"
                  : run.status === "running"
                    ? "text-[var(--td-cyan)]"
                    : run.status === "failed"
                      ? "text-[var(--td-coral)]"
                      : "text-[var(--td-amber)]"
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
              Run {String(run.runNumber).padStart(3, "0")}
            </span>
          )}

          <div className="relative">
            <button
              type="button"
              disabled={!run || run.status !== "completed"}
              onClick={() => setExportOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--td-border-strong)] bg-[var(--td-surface-elevated)] hover:border-[var(--td-cyan)] px-3 py-1.5 text-[12px] font-medium text-[var(--td-text)] disabled:opacity-40 cursor-pointer"
            >
              <Download size={13} />
              Export
              <ChevronDown size={12} />
            </button>
            {exportOpen && (
              <div className="absolute right-0 bottom-full mb-1.5 w-48 rounded-lg border border-[var(--td-border-strong)] bg-[var(--td-surface-elevated)] shadow-2xl py-1 z-40">
                <button
                  type="button"
                  onClick={() => handleDownload("xlsx")}
                  className="w-full text-left px-3 py-1.5 text-[12.5px] text-[var(--td-text)] hover:bg-[#1b2c3b] cursor-pointer bg-transparent border-0"
                >
                  Excel workbook (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload("csv")}
                  className="w-full text-left px-3 py-1.5 text-[12.5px] text-[var(--td-text)] hover:bg-[#1b2c3b] cursor-pointer bg-transparent border-0"
                >
                  Trade ledger (.csv)
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload("json")}
                  className="w-full text-left px-3 py-1.5 text-[12.5px] text-[var(--td-text)] hover:bg-[#1b2c3b] cursor-pointer bg-transparent border-0"
                >
                  Frozen rules (.json)
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Tab Content */}
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
        {!run ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-8">
            <div className="text-[14px] font-medium text-[var(--td-text)]">
              No backtest run selected
            </div>
            <p className="mt-1 text-[12.5px] text-[var(--td-text-muted)] max-w-md">
              Analyze and confirm a strategy in Strategy Studio, then click <strong className="text-[var(--td-cyan)]">Confirm &amp; run</strong>. Results will appear directly below the chart without invented numbers.
            </p>
          </div>
        ) : run.status === "failed" ? (
          <div className="p-5 flex items-start gap-3">
            <AlertTriangle size={18} className="text-[var(--td-coral)] shrink-0 mt-0.5" />
            <div>
              <div className="text-[14px] font-semibold text-[var(--td-coral)]">
                Run failed
              </div>
              <p className="text-[12.5px] text-[var(--td-text-muted)] mt-1">
                {run.errorMessage ?? "An unexpected error occurred during execution."}
              </p>
            </div>
          </div>
        ) : run.status === "cancelled" ? (
          <div className="p-5 text-[13px] text-[var(--td-amber)]">
            Run {String(run.runNumber).padStart(3, "0")} was cancelled ({run.chunksCompleted}/{run.chunksTotal} chunks completed).
          </div>
        ) : run.status === "running" || run.status === "queued" ? (
          <div className="p-6 flex flex-col items-center justify-center gap-2">
            <div className="text-[13.5px] font-medium text-[var(--td-cyan)]">
              {run.progressMessage || "Replaying real bid/ask quotes…"}
            </div>
            <div className="w-64 h-1.5 rounded-full bg-[#1a2936] overflow-hidden">
              <div
                className="h-full bg-[var(--td-cyan)] transition-all"
                style={{ width: `${Math.max(5, run.progressPct)}%` }}
              />
            </div>
            <div className="text-[11.5px] text-[var(--td-text-dim)] font-mono-price">
              {run.chunksCompleted} / {run.chunksTotal || "—"} chunks · {Math.round(run.progressPct)}%
            </div>
          </div>
        ) : activeTab === "overview" && stats ? (
          <div className="flex flex-col flex-1 min-h-0">
            {/* 5-column KPI strip matching TickDesk-UI.pdf */}
            <div className="grid grid-cols-2 sm:grid-cols-5 divide-x divide-[var(--td-border)] border-b border-[var(--td-border)] shrink-0">
              <div className="px-4 py-3">
                <div className="text-[11.5px] text-[var(--td-text-muted)]">Net P&amp;L</div>
                <div
                  className={`font-mono-price text-[20px] font-semibold tracking-[-0.02em] mt-0.5 ${
                    Number(stats.netRealizedPnl) > 0
                      ? "text-[var(--td-mint)]"
                      : Number(stats.netRealizedPnl) < 0
                        ? "text-[var(--td-coral)]"
                        : "text-[var(--td-text)]"
                  }`}
                >
                  {formatMoney(stats.netRealizedPnl, { signed: true })}
                </div>
                <div
                  className={`text-[11px] font-mono-price mt-0.5 ${
                    Number(stats.returnPct) >= 0
                      ? "text-[var(--td-mint)]/90"
                      : "text-[var(--td-coral)]/90"
                  }`}
                >
                  {formatPercent(stats.returnPct, { signed: true })} return
                </div>
              </div>

              <div className="px-4 py-3">
                <div className="text-[11.5px] text-[var(--td-text-muted)]">Win rate</div>
                <div className="font-mono-price text-[20px] font-semibold tracking-[-0.02em] text-[var(--td-text)] mt-0.5">
                  {stats.winRatePct !== null ? formatPercent(stats.winRatePct) : "N/A"}
                </div>
                <div className="text-[11px] text-[var(--td-text-muted)] mt-0.5 tabular-nums">
                  {stats.wins} wins / {stats.losses} losses{stats.breakevens > 0 ? ` / ${stats.breakevens} BE` : ""}
                </div>
              </div>

              <div className="px-4 py-3">
                <div className="text-[11.5px] text-[var(--td-text-muted)]">Closed trades</div>
                <div className="font-mono-price text-[20px] font-semibold tracking-[-0.02em] text-[var(--td-text)] mt-0.5">
                  {stats.closedTrades}
                </div>
                <div className="text-[11px] text-[var(--td-text-muted)] mt-0.5 tabular-nums">
                  {stats.longCount} long / {stats.shortCount} short
                </div>
              </div>

              <div className="px-4 py-3">
                <div className="text-[11.5px] text-[var(--td-text-muted)]">Profit factor</div>
                <div className="font-mono-price text-[20px] font-semibold tracking-[-0.02em] text-[var(--td-text)] mt-0.5">
                  {stats.profitFactor !== null ? Number(stats.profitFactor).toFixed(2) : "N/A"}
                </div>
                <div className="text-[11px] text-[var(--td-text-muted)] mt-0.5 font-mono-price">
                  {formatMoney(stats.grossProfit)} won / {formatMoney(stats.grossLoss)} lost
                </div>
              </div>

              <div className="px-4 py-3 col-span-2 sm:col-span-1">
                <div className="text-[11.5px] text-[var(--td-text-muted)]">Max drawdown</div>
                <div className="font-mono-price text-[20px] font-semibold tracking-[-0.02em] text-[var(--td-coral)] mt-0.5">
                  {Number(stats.maxDrawdownEquityUsd) > 0
                    ? `−${formatMoney(stats.maxDrawdownEquityUsd)}`
                    : "$0.00"}
                </div>
                <div className="text-[11px] text-[var(--td-text-muted)] mt-0.5 font-mono-price">
                  {Number(stats.maxDrawdownEquityPct) > 0
                    ? `−${Number(stats.maxDrawdownEquityPct).toFixed(2)}% of peak`
                    : "0.00% of peak"}
                </div>
              </div>
            </div>

            {/* Equity curve immediately visible without navigating away */}
            <div className="px-4 pt-2.5 pb-2 flex-1 min-h-[155px] flex flex-col">
              <div className="flex items-center justify-between gap-2 mb-1 shrink-0">
                <div className="flex items-center gap-4 text-[12px]">
                  <span className="font-semibold text-[var(--td-text)]">Equity curve</span>
                  <span className="flex items-center gap-1.5 text-[var(--td-text-muted)]">
                    <span className="h-[2px] w-3 bg-[var(--td-cyan)] inline-block" /> Equity
                  </span>
                  <span className="flex items-center gap-1.5 text-[var(--td-text-muted)]">
                    <span className="h-0 w-3 border-t border-dashed border-[var(--td-balance)] inline-block" /> Balance
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="text-[var(--td-text-muted)]">Closing balance</span>
                  <span className="font-mono-price font-semibold text-[var(--td-text)]">
                    {formatMoney(stats.endingBalance)}
                  </span>
                </div>
              </div>
              <div className="flex-1 min-h-[124px] overflow-hidden">
                <EquityCurveChart
                  points={run.equitySeries}
                  startingBalance={Number(stats.startingBalance)}
                  closingBalance={Number(stats.endingBalance)}
                  displayTimezone={displayTimezone}
                  onClickTrade={(seq) => {
                    const match = run.trades.find((t) => t.tradeSeq === seq);
                    if (match) onSelectTrade(match);
                  }}
                />
              </div>
            </div>

            {/* Provenance footer */}
            <div className="relative z-10 bg-[var(--td-surface)] shrink-0 h-[30px] px-4 border-t border-[var(--td-border)] flex items-center gap-3 text-[10.5px]">
              {run.isSynthetic ? (
                <>
                  <span className="font-semibold uppercase tracking-[0.06em] text-[var(--td-amber)]">
                    Simulated example
                  </span>
                  <span className="text-[var(--td-text-dim)]">
                    Illustrative trades only. Not live Bybit performance.
                  </span>
                </>
              ) : run.sourceType === "bybit_live" ? (
                <>
                  <span className="font-semibold uppercase tracking-[0.06em] text-[var(--td-cyan)]">
                    Bybit V5 live klines
                  </span>
                  <span className="text-[var(--td-text-muted)]">
                    Approximate candle mode (stop-first conservative) · hash {run.inputHash.slice(0, 10)}
                  </span>
                </>
              ) : run.isPartialData ? (
                <>
                  <span className="font-semibold uppercase tracking-[0.06em] text-[var(--td-amber)]">
                    Partial data
                  </span>
                  <span className="text-[var(--td-text-muted)]">
                    Coverage warnings were explicitly bypassed for inspection.
                  </span>
                </>
              ) : (
                <>
                  <span className="font-semibold uppercase tracking-[0.06em] text-[var(--td-mint)]">
                    {run.dataMode === "approximate_candle" ? "Approximate candle mode" : run.sourceType.replace("_", " ")}
                  </span>
                  <span className="text-[var(--td-text-dim)] font-mono-price truncate">
                    hash {run.inputHash.slice(0, 12)} · {run.engineVersion}
                  </span>
                </>
              )}
              {stats.closedTrades === 0 && (
                <span className="ml-auto text-[var(--td-amber)]">
                  0 trades triggered — inspect skipped signals in Run log.
                </span>
              )}
            </div>
          </div>
        ) : activeTab === "trades" ? (
          <div className="flex flex-col flex-1 min-h-0">
            {/* Filters */}
            <div className="shrink-0 px-4 py-2 border-b border-[var(--td-border)] flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <select
                  aria-label="Filter side"
                  value={sideFilter}
                  onChange={(e) => {
                    setSideFilter(e.target.value as "all" | "long" | "short");
                    setPage(0);
                  }}
                  className="rounded-md border border-[var(--td-border-strong)] bg-[var(--td-bg)] px-2.5 py-1 text-[12px] text-[var(--td-text)]"
                >
                  <option value="all">All sides</option>
                  <option value="long">Long</option>
                  <option value="short">Short</option>
                </select>
                <select
                  aria-label="Filter outcome"
                  value={outcomeFilter}
                  onChange={(e) => {
                    setOutcomeFilter(e.target.value as "all" | "win" | "loss" | "be");
                    setPage(0);
                  }}
                  className="rounded-md border border-[var(--td-border-strong)] bg-[var(--td-bg)] px-2.5 py-1 text-[12px] text-[var(--td-text)]"
                >
                  <option value="all">All outcomes</option>
                  <option value="win">Winners</option>
                  <option value="loss">Losers</option>
                  <option value="be">Breakeven</option>
                </select>
                <select
                  aria-label="Filter session"
                  value={sessionFilter}
                  onChange={(e) => {
                    setSessionFilter(e.target.value);
                    setPage(0);
                  }}
                  className="rounded-md border border-[var(--td-border-strong)] bg-[var(--td-bg)] px-2.5 py-1 text-[12px] text-[var(--td-text)]"
                >
                  <option value="all">All sessions</option>
                  <option value="Asia">Asia</option>
                  <option value="London">London</option>
                  <option value="NY Overlap">NY Overlap</option>
                  <option value="New York">New York</option>
                  <option value="Off-hours">Off-hours</option>
                </select>
              </div>
              <span className="text-[12px] text-[var(--td-text-muted)] tabular-nums">
                {filteredTrades.length} trade{filteredTrades.length === 1 ? "" : "s"}
              </span>
            </div>

            <div className="flex-1 overflow-auto">
              {pagedTrades.length === 0 ? (
                <div className="p-6 text-center text-[12.5px] text-[var(--td-text-muted)]">
                  No trades match the active filters.
                </div>
              ) : (
                <table className="w-full border-collapse text-[12px] font-mono-price whitespace-nowrap">
                  <thead>
                    <tr className="bg-[#0d151c] text-[var(--td-text-muted)] font-sans text-[11px] sticky top-0 z-10">
                      <th className="text-left font-medium px-4 py-2 border-b border-[var(--td-border)]">ID</th>
                      <th className="text-left font-medium px-3 py-2 border-b border-[var(--td-border)]">
                        Entry · {displayTimezone === "UTC" ? "UTC" : displayTimezone.split("/").pop()}
                      </th>
                      <th className="text-left font-medium px-3 py-2 border-b border-[var(--td-border)]">Side</th>
                      <th className="text-right font-medium px-3 py-2 border-b border-[var(--td-border)]">Entry</th>
                      <th className="text-right font-medium px-3 py-2 border-b border-[var(--td-border)]">Exit</th>
                      <th className="text-left font-medium px-3 py-2 border-b border-[var(--td-border)]">Reason</th>
                      <th className="text-right font-medium px-3 py-2 border-b border-[var(--td-border)]">Net P&amp;L</th>
                      <th className="text-right font-medium px-3 py-2 border-b border-[var(--td-border)]">R</th>
                      <th className="text-right font-medium px-4 py-2 border-b border-[var(--td-border)]">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedTrades.map((t) => {
                      const active = selectedTradeSeq === t.tradeSeq;
                      const net = Number(t.netPnlUsd);
                      return (
                        <tr
                          key={t.tradeSeq}
                          onClick={() => onSelectTrade(t)}
                          className={`cursor-pointer border-b border-[var(--td-border)] transition-colors ${
                            active
                              ? "bg-[#112a36]"
                              : "hover:bg-[#13202b]"
                          }`}
                        >
                          <td
                            className={`px-4 py-2 ${
                              active
                                ? "border-l-[3px] border-l-[var(--td-cyan)] text-[var(--td-cyan)] font-semibold"
                                : "border-l-[3px] border-l-transparent text-[var(--td-text-muted)]"
                            }`}
                          >
                            {String(t.tradeSeq).padStart(2, "0")}
                          </td>
                          <td className="px-3 py-2 text-[var(--td-text)]">
                            {formatShortDateTime(t.entryUtc, displayTimezone)}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-block rounded px-2 py-0.5 font-sans text-[11px] font-medium ${
                                t.side === "long"
                                  ? "bg-[var(--td-mint-dim)] text-[var(--td-mint)]"
                                  : "bg-[var(--td-coral-dim)] text-[var(--td-coral)]"
                              }`}
                            >
                              {t.side === "long" ? "Long" : "Short"}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right text-[var(--td-text)]">
                            {formatPrice(t.entryPrice, displayDecimals)}
                          </td>
                          <td className="px-3 py-2 text-right text-[var(--td-text)]">
                            {t.exitPrice ? formatPrice(t.exitPrice, displayDecimals) : "Open"}
                          </td>
                          <td className="px-3 py-2 font-sans text-[var(--td-text-muted)]">
                            {t.exitReason ?? "Open"}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-medium ${
                              net > 0
                                ? "text-[var(--td-mint)]"
                                : net < 0
                                  ? "text-[var(--td-coral)]"
                                  : "text-[var(--td-text-muted)]"
                            }`}
                          >
                            {formatMoney(t.netPnlUsd, { signed: true })}
                          </td>
                          <td
                            className={`px-3 py-2 text-right ${
                              net > 0
                                ? "text-[var(--td-mint)]"
                                : net < 0
                                  ? "text-[var(--td-coral)]"
                                  : "text-[var(--td-text-muted)]"
                            }`}
                          >
                            {t.realizedR !== null ? formatR(t.realizedR, 2).replace("R", "") : "—"}
                          </td>
                          <td className="px-4 py-2 text-right text-[var(--td-text)]">
                            {formatMoney(t.runningBalanceUsd)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <div className="shrink-0 h-[32px] px-4 border-t border-[var(--td-border)] flex items-center justify-between text-[11.5px] text-[var(--td-text-muted)]">
              <span>Select a row to inspect its fills and rules.</span>
              <div className="flex items-center gap-2 font-mono-price">
                <span>
                  {filteredTrades.length === 0
                    ? "0 of 0"
                    : `${safePage * PAGE_SIZE + 1}–${Math.min((safePage + 1) * PAGE_SIZE, filteredTrades.length)} of ${filteredTrades.length}`}
                </span>
                <button
                  type="button"
                  disabled={safePage === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  aria-label="Previous page"
                  className="p-0.5 rounded border border-[var(--td-border)] disabled:opacity-35 cursor-pointer bg-transparent text-[var(--td-text)]"
                >
                  <ChevronLeft size={13} />
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages - 1}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  aria-label="Next page"
                  className="p-0.5 rounded border border-[var(--td-border)] disabled:opacity-35 cursor-pointer bg-transparent text-[var(--td-text)]"
                >
                  <ChevronRight size={13} />
                </button>
              </div>
            </div>
          </div>
        ) : activeTab === "breakdowns" && run.breakdowns && stats ? (
          <div className="p-4 space-y-5">
            <div>
              <h4 className="text-[12px] font-semibold text-[var(--td-text)] mb-1.5">
                Underwater drawdown (%)
              </h4>
              <EquityCurveChart
                points={run.equitySeries}
                startingBalance={Number(stats.startingBalance)}
                closingBalance={Number(stats.endingBalance)}
                displayTimezone={displayTimezone}
                mode="drawdown"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                { title: "By session", rows: run.breakdowns.bySession },
                { title: "By day of week", rows: run.breakdowns.byDayOfWeek },
                { title: "By direction", rows: run.breakdowns.byDirection },
              ].map((grp) => (
                <div
                  key={grp.title}
                  className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-3"
                >
                  <h4 className="text-[12px] font-semibold text-[var(--td-text)] mb-2">
                    {grp.title}
                  </h4>
                  {grp.rows.length === 0 ? (
                    <p className="text-[11.5px] text-[var(--td-text-dim)]">No closed trades.</p>
                  ) : (
                    <div className="space-y-1.5 text-[11.5px] font-mono-price">
                      {grp.rows.map((r) => (
                        <div key={r.key} className="flex items-center justify-between gap-2">
                          <span className="font-sans text-[var(--td-text-muted)]">
                            {r.label} <span className="text-[var(--td-text-dim)]">(n={r.trades})</span>
                          </span>
                          <span
                            className={
                              r.netPnl > 0
                                ? "text-[var(--td-mint)]"
                                : r.netPnl < 0
                                  ? "text-[var(--td-coral)]"
                                  : "text-[var(--td-text-muted)]"
                            }
                          >
                            {formatMoney(r.netPnl, { signed: true })}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Monthly return heatmap */}
            <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-3">
              <h4 className="text-[12px] font-semibold text-[var(--td-text)] mb-2">
                Monthly returns
              </h4>
              {run.breakdowns.byMonth.length === 0 ? (
                <p className="text-[11.5px] text-[var(--td-text-dim)]">No monthly cells yet.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                  {run.breakdowns.byMonth.map((m) => (
                    <div
                      key={m.label}
                      className={`rounded-md border p-2 font-mono-price text-[11.5px] ${
                        m.netPnl > 0
                          ? "bg-[#0f3028]/70 border-[#1f6250] text-[var(--td-mint)]"
                          : m.netPnl < 0
                            ? "bg-[#361a20]/70 border-[#6e2d38] text-[var(--td-coral)]"
                            : "bg-[#13202b] border-[var(--td-border)] text-[var(--td-text-muted)]"
                      }`}
                    >
                      <div className="text-[10.5px] text-[var(--td-text-muted)]">{m.label}</div>
                      <div className="font-semibold mt-0.5">{formatMoney(m.netPnl, { signed: true })}</div>
                      <div className="text-[10px] opacity-80">
                        {formatPercent(m.returnPct, { signed: true })} · n={m.trades}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Reconciliation & Costs summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11.5px] font-mono-price">
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-2.5">
                <div className="font-sans text-[var(--td-text-muted)]">Total costs</div>
                <div className="text-[var(--td-text)] mt-0.5">{formatMoney(stats.totalCosts)}</div>
              </div>
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-2.5">
                <div className="font-sans text-[var(--td-text-muted)]">Expectancy / trade</div>
                <div className="text-[var(--td-text)] mt-0.5">{formatMoney(stats.expectancyUsd, { signed: true })}</div>
              </div>
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-2.5">
                <div className="font-sans text-[var(--td-text-muted)]">Max streak (W / L)</div>
                <div className="text-[var(--td-text)] mt-0.5">{stats.maxConsecutiveWins} / {stats.maxConsecutiveLosses}</div>
              </div>
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-2.5">
                <div className="font-sans text-[var(--td-text-muted)]">Reconciliation Δ</div>
                <div className="text-[var(--td-mint)] mt-0.5">${stats.reconciliationDiffUsd}</div>
              </div>
            </div>
          </div>
        ) : activeTab === "data_quality" && run.coverage ? (
          <div className="p-4 space-y-3 text-[12px]">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono-price">
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-2.5">
                <div className="font-sans text-[var(--td-text-muted)]">Coverage status</div>
                <div className="uppercase font-semibold mt-0.5 text-[var(--td-cyan)]">
                  {run.coverage.status}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-2.5">
                <div className="font-sans text-[var(--td-text-muted)]">Ticks processed</div>
                <div className="text-[var(--td-text)] mt-0.5">
                  {run.coverage.tickCount.toLocaleString("en-US")}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-2.5">
                <div className="font-sans text-[var(--td-text-muted)]">Rejected rows</div>
                <div className="text-[var(--td-text)] mt-0.5">{run.coverage.rejectedRows}</div>
              </div>
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-2.5">
                <div className="font-sans text-[var(--td-text-muted)]">Same-TS duplicates kept</div>
                <div className="text-[var(--td-text)] mt-0.5">
                  {run.coverage.duplicateTimestampCount}
                </div>
              </div>
            </div>
            <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-3 font-mono-price text-[11.5px] space-y-1 text-[var(--td-text-muted)]">
              <div>Method: {run.coverage.method}</div>
              <div>First tick UTC: {run.coverage.firstTickUtc ?? "—"}</div>
              <div>Last tick UTC: {run.coverage.lastTickUtc ?? "—"}</div>
              <div>Max open-market gap: {run.coverage.maxGapSeconds}s</div>
              <div>Source label: {run.datasetLabel ?? run.sourceType}</div>
            </div>
            {run.coverage.warnings.length > 0 && (
              <div className="rounded-lg border border-[var(--td-amber-border)] bg-[var(--td-amber-dim)] p-3 space-y-1 text-[var(--td-amber)]">
                {run.coverage.warnings.map((w, i) => (
                  <div key={i}>{w}</div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="p-4 space-y-2 text-[12px] font-mono-price">
            {run.skipped.length > 0 && (
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-3 mb-2">
                <div className="font-sans text-[12px] font-semibold text-[var(--td-text)] mb-1.5">
                  Skipped signals ({run.skipped.length})
                </div>
                <div className="space-y-1 max-h-36 overflow-y-auto">
                  {run.skipped.slice(0, 40).map((s) => (
                    <div key={s.seq} className="text-[11px] flex gap-2">
                      <span className="text-[var(--td-amber)] shrink-0">[{s.category}]</span>
                      <span className="text-[var(--td-text-muted)]">{s.message}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-1">
              {run.events.slice(-60).map((e) => (
                <div key={e.eventSeq} className="flex gap-2.5 text-[11px]">
                  <span className="text-[var(--td-text-dim)] shrink-0">
                    {e.eventUtc ? e.eventUtc.slice(11, 19) : "--:--:--"}
                  </span>
                  <span
                    className={`shrink-0 uppercase ${
                      e.level === "error"
                        ? "text-[var(--td-coral)]"
                        : e.level === "skip" || e.level === "warning"
                          ? "text-[var(--td-amber)]"
                          : e.level === "checkpoint"
                            ? "text-[var(--td-cyan)]"
                            : "text-[var(--td-mint)]"
                    }`}
                  >
                    {e.level}
                  </span>
                  <span className="text-[var(--td-text-muted)]">{e.message}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
