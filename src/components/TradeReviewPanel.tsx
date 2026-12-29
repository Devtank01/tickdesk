"use client";

import React from "react";
import { ArrowRight, CheckCircle2, Crosshair, X } from "lucide-react";
import type { DisplayTimezone, TradeRecord } from "@/lib/domain/types";
import { formatDuration, formatMoney, formatPrice, formatR } from "@/lib/domain/decimal";
import { formatShortDateTime } from "@/lib/domain/time";

interface TradeReviewPanelProps {
  trade: TradeRecord;
  symbol: string;
  timeframe: string;
  displayDecimals: number;
  displayTimezone: DisplayTimezone;
  sourceLabel: string;
  onBackToStrategy: () => void;
}

export function TradeReviewPanel({
  trade,
  symbol,
  timeframe,
  displayDecimals,
  displayTimezone,
  sourceLabel,
  onBackToStrategy,
}: TradeReviewPanelProps) {
  const netNum = Number(trade.netPnlUsd);
  const isWin = netNum >= 0;
  const isLong = trade.side === "long";
  const tradeDate = new Intl.DateTimeFormat("en-GB", {
    timeZone: displayTimezone,
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(trade.entryUtc));

  const totalCost =
    Number(trade.commissionUsd) + Number(trade.slippageUsd) - Number(trade.financingUsd);

  return (
    <aside
      aria-label="Trade review"
      className="h-full flex flex-col bg-[var(--td-surface)] border-l border-[var(--td-border)] overflow-hidden"
    >
      {/* Header matching TickDesk-UI.pdf Page 2 */}
      <div className="shrink-0 h-[48px] px-4 border-b border-[var(--td-border)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Crosshair size={15} className="text-[var(--td-cyan)]" />
          <h2 className="text-[14.5px] font-semibold text-[var(--td-text)] m-0">
            Trade review
          </h2>
        </div>
        <button
          type="button"
          onClick={onBackToStrategy}
          aria-label="Close trade review"
          className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--td-text-muted)] hover:text-[var(--td-text)] hover:bg-[var(--td-surface-elevated)] cursor-pointer bg-transparent border-0"
        >
          <X size={16} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {/* Title & headline P&L */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--td-text)] tabular-nums">
                Trade {String(trade.tradeSeq).padStart(2, "0")}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.05em] ${
                  isLong
                    ? "bg-[var(--td-mint-dim)] text-[var(--td-mint)] border border-[#1f6250]"
                    : "bg-[var(--td-coral-dim)] text-[var(--td-coral)] border border-[#6e2d38]"
                }`}
              >
                {trade.side}
              </span>
            </div>
            <div className="mt-1 text-[11.5px] text-[var(--td-text-muted)]">
              {tradeDate} <span className="text-[var(--td-text-dim)]">/</span> {symbol}{" "}
              <span className="text-[var(--td-text-dim)]">/</span> {timeframe}
            </div>
          </div>

          <div className="text-right">
            <div
              className={`font-mono-price text-[18px] font-semibold ${
                isWin ? "text-[var(--td-mint)]" : "text-[var(--td-coral)]"
              }`}
            >
              {formatMoney(trade.netPnlUsd, { signed: true })}
            </div>
            <div
              className={`font-mono-price text-[11.5px] ${
                isWin ? "text-[var(--td-mint)]" : "text-[var(--td-coral)]"
              }`}
            >
              {formatR(trade.realizedR)}
            </div>
          </div>
        </div>

        {/* 3-column Entry / SL / TP card */}
        <div className="rounded-xl border border-[var(--td-border)] bg-[var(--td-bg)] overflow-hidden">
          <div className="grid grid-cols-3 divide-x divide-[var(--td-border)] px-1 py-3 text-center">
            <div>
              <div className="text-[10.5px] text-[var(--td-text-muted)]">
                {isLong ? "Buy entry" : "Sell entry"}
              </div>
              <div className="font-mono-price text-[13.5px] font-medium text-[var(--td-cyan)] mt-1">
                {formatPrice(trade.entryPrice, displayDecimals)}
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-[var(--td-text-muted)]">Stop loss</div>
              <div className="font-mono-price text-[13.5px] font-medium text-[var(--td-coral)] mt-1">
                {formatPrice(trade.stopLoss, displayDecimals)}
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-[var(--td-text-muted)]">Take profit</div>
              <div className="font-mono-price text-[13.5px] font-medium text-[var(--td-mint)] mt-1">
                {formatPrice(trade.takeProfit, displayDecimals)}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-3 divide-x divide-[var(--td-border)] border-t border-[var(--td-border)] bg-[#0d161e] py-2 text-center font-mono-price text-[11.5px] text-[var(--td-text-muted)]">
            <span>
              {Number(trade.sizeUnits).toFixed(2)} {trade.volumeUnit}
            </span>
            <span>{formatDuration(trade.holdingSeconds)}</span>
            <span>{trade.riskTargetRatioLabel}</span>
          </div>
        </div>

        {trade.sameBarAmbiguity && (
          <div className="rounded-lg border border-[var(--td-amber-border)] bg-[var(--td-amber-dim)] px-3 py-2 text-[11.5px] text-[var(--td-amber)]">
            Same-bar ambiguity flagged in approximate candle mode (conservative stop-first applied).
          </div>
        )}

        {/* Vertical rule-by-rule evidence timeline matching TickDesk-UI.pdf Page 2 */}
        <div className="pt-1">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[13px] font-semibold text-[var(--td-text)] m-0">
              Why this trade opened
            </h3>
            <span className="font-mono-price text-[10.5px] text-[var(--td-text-dim)] uppercase">
              {displayTimezone === "UTC" ? "UTC" : displayTimezone.split("/").pop()}
            </span>
          </div>

          <div className="relative space-y-4">
            <span
              className="absolute left-[7px] top-2 bottom-2 w-px bg-[var(--td-border-strong)]"
              aria-hidden="true"
            />
            {trade.evidence.map((ev) => (
              <div key={ev.id} className="relative pl-6">
                <CheckCircle2
                  size={15}
                  className="absolute left-0 top-0.5 text-[var(--td-mint)] bg-[var(--td-surface)]"
                  aria-hidden="true"
                />
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[12.5px] font-semibold text-[var(--td-text)]">
                    {ev.title}
                  </span>
                  <span className="font-mono-price text-[11px] text-[var(--td-text-dim)] shrink-0">
                    {formatShortDateTime(ev.timestampUtc, displayTimezone).slice(-8)}
                  </span>
                </div>
                <p className="mt-0.5 text-[12px] leading-[1.45] text-[var(--td-text-muted)] m-0">
                  {ev.detail}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Reconciliation metadata */}
        <div className="border-t border-[var(--td-border)] pt-3 space-y-2 text-[12px]">
          <div className="flex justify-between">
            <span className="text-[var(--td-text-muted)]">Planned vs realized risk</span>
            <span className="font-mono-price text-[var(--td-text)]">
              {formatMoney(trade.plannedRiskUsd)} / {formatMoney(trade.realizedRiskUsd)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--td-text-muted)]">MFE / MAE</span>
            <span className="font-mono-price text-[var(--td-text)]">
              {formatMoney(trade.mfeUsd, { signed: true })} / {formatMoney(trade.maeUsd, { signed: true })}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--td-text-muted)]">Commission and slippage</span>
            <span className="font-mono-price text-[var(--td-text)]">
              {formatMoney(totalCost)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--td-text-muted)]">Balance after trade</span>
            <span className="font-mono-price text-[var(--td-text)] font-medium">
              {formatMoney(trade.runningBalanceUsd)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--td-text-muted)]">Price source</span>
            <span className="text-[var(--td-amber)]">{sourceLabel}</span>
          </div>
        </div>
      </div>

      {/* Sticky Back to strategy CTA */}
      <div className="shrink-0 p-4 border-t border-[var(--td-border)] bg-[var(--td-surface)] space-y-2">
        <button
          type="button"
          onClick={onBackToStrategy}
          className="w-full h-[44px] rounded-xl bg-[var(--td-cyan)] hover:bg-[#6ae3f4] text-[var(--td-cyan-ink)] text-[14px] font-semibold flex items-center justify-between px-5 cursor-pointer transition-colors"
        >
          <span className="w-4" aria-hidden="true" />
          <span>Back to strategy</span>
          <ArrowRight size={16} />
        </button>
        <div className="text-center text-[11px] text-[var(--td-text-dim)]">
          Your strategy draft is saved.
        </div>
      </div>
    </aside>
  );
}
