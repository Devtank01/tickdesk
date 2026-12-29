"use client";

import React, { useState } from "react";
import { X } from "lucide-react";
import type { StrategyRuleSet } from "@/lib/rules/schema";
import { ACCEPTANCE_CASE_RULES } from "@/lib/rules/examples";
import { SYMBOL_LIST, TIMEFRAME_LIST } from "@/lib/domain/instruments";

interface ManualRuleEditorProps {
  initialRules: StrategyRuleSet | null;
  onSave: (rules: StrategyRuleSet) => void;
  onClose: () => void;
}

export function ManualRuleEditor({
  initialRules,
  onSave,
  onClose,
}: ManualRuleEditorProps) {
  const [draft, setDraft] = useState<StrategyRuleSet>(() =>
    structuredClone(initialRules ?? ACCEPTANCE_CASE_RULES)
  );

  const update = <K extends keyof StrategyRuleSet>(key: K, val: StrategyRuleSet[K]) =>
    setDraft((prev) => ({ ...prev, [key]: val }));

  const inputCls =
    "mt-1 w-full rounded-lg border border-[var(--td-border-strong)] bg-[var(--td-surface-input)] px-2.5 py-1.5 text-[13px] font-mono-price text-[var(--td-text)] focus:border-[var(--td-cyan)] focus:outline-none";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit strategy rules"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
    >
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl border border-[var(--td-border-strong)] bg-[var(--td-surface)] shadow-2xl overflow-hidden">
        <div className="h-[52px] px-5 border-b border-[var(--td-border)] flex items-center justify-between shrink-0">
          <h2 className="text-[15px] font-semibold text-[var(--td-text)] m-0">
            Edit strategy &amp; execution settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close editor"
            className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--td-text-muted)] hover:text-[var(--td-text)] hover:bg-[var(--td-surface-elevated)] cursor-pointer bg-transparent border-0"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-[12.5px]">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="text-[var(--td-text-muted)]">
              Symbol
              <select
                value={draft.symbol}
                onChange={(e) => update("symbol", e.target.value as StrategyRuleSet["symbol"])}
                className={inputCls}
              >
                {SYMBOL_LIST.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="text-[var(--td-text-muted)]">
              Timeframe
              <select
                value={draft.timeframe}
                onChange={(e) => update("timeframe", e.target.value as StrategyRuleSet["timeframe"])}
                className={inputCls}
              >
                {TIMEFRAME_LIST.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </label>
            <label className="text-[var(--td-text-muted)]">
              Signal basis
              <select
                value={draft.priceBasis}
                onChange={(e) => update("priceBasis", e.target.value as StrategyRuleSet["priceBasis"])}
                className={inputCls}
              >
                <option value="bid">bid</option>
                <option value="ask">ask</option>
                <option value="mid">mid (signal only)</option>
              </select>
            </label>
            <label className="text-[var(--td-text-muted)]">
              Direction
              <select
                value={draft.direction}
                onChange={(e) => update("direction", e.target.value as StrategyRuleSet["direction"])}
                className={inputCls}
              >
                <option value="long">Long only</option>
                <option value="short">Short only</option>
                <option value="both">Both</option>
              </select>
            </label>
          </div>

          <div className="border-t border-[var(--td-border)] pt-4 grid grid-cols-2 sm:grid-cols-3 gap-3">
            <label className="text-[var(--td-text-muted)]">
              Starting balance ($)
              <input
                type="number"
                step="any"
                value={draft.risk.startingBalanceUsd}
                onChange={(e) => update("risk", { ...draft.risk, startingBalanceUsd: Number(e.target.value) })}
                className={inputCls}
              />
            </label>
            <label className="text-[var(--td-text-muted)]">
              Risk per trade ($)
              <input
                type="number"
                step="any"
                value={draft.risk.riskPerTradeUsd}
                onChange={(e) => update("risk", { ...draft.risk, riskPerTradeUsd: Number(e.target.value) })}
                className={inputCls}
              />
            </label>
            <label className="text-[var(--td-text-muted)]">
              Max trades/day (0 off)
              <input
                type="number"
                value={draft.risk.maxTradesPerDay}
                onChange={(e) => update("risk", { ...draft.risk, maxTradesPerDay: Number(e.target.value) })}
                className={inputCls}
              />
            </label>
            <label className="text-[var(--td-text-muted)]">
              Stop mode
              <select
                value={draft.stop.mode}
                onChange={(e) => update("stop", { ...draft.stop, mode: e.target.value as StrategyRuleSet["stop"]["mode"] })}
                className={inputCls}
              >
                <option value="sweep_extreme">Sweep extreme</option>
                <option value="signal_extreme">Signal extreme</option>
                <option value="fixed_distance">Fixed distance</option>
                <option value="atr_multiple">ATR multiple</option>
              </select>
            </label>
            <label className="text-[var(--td-text-muted)]">
              Max stop distance (0 off)
              <input
                type="number"
                step="any"
                value={draft.stop.maxDistancePrice}
                onChange={(e) => update("stop", { ...draft.stop, maxDistancePrice: Number(e.target.value) })}
                className={inputCls}
              />
            </label>
            <label className="text-[var(--td-text-muted)]">
              Target R multiple
              <input
                type="number"
                step="0.1"
                value={draft.target.rMultiple}
                onChange={(e) => update("target", { ...draft.target, mode: "r_multiple", rMultiple: Number(e.target.value) })}
                className={inputCls}
              />
            </label>
            <label className="text-[var(--td-text-muted)]">
              Limit expiry (bars)
              <input
                type="number"
                value={draft.entry.expiryBars}
                onChange={(e) => update("entry", { ...draft.entry, expiryBars: Number(e.target.value) })}
                className={inputCls}
              />
            </label>
            <label className="text-[var(--td-text-muted)]">
              Session window (HH:MM-HH:MM)
              <input
                type="text"
                value={draft.session.window}
                onChange={(e) => update("session", { ...draft.session, window: e.target.value, label: e.target.value })}
                className={inputCls}
              />
            </label>
            <label className="text-[var(--td-text-muted)]">
              Session timezone
              <select
                value={draft.session.timezone}
                onChange={(e) => update("session", { ...draft.session, timezone: e.target.value })}
                className={inputCls}
              >
                <option value="UTC">UTC</option>
                <option value="America/New_York">America/New_York</option>
                <option value="Europe/London">Europe/London</option>
                <option value="Asia/Kolkata">Asia/Kolkata</option>
              </select>
            </label>
          </div>

          <div className="border-t border-[var(--td-border)] pt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="text-[var(--td-text-muted)]">
              Commission / unit ($)
              <input
                type="number"
                step="any"
                value={draft.costs.commissionPerUnitUsd}
                onChange={(e) => update("costs", { ...draft.costs, commissionPerUnitUsd: Number(e.target.value) })}
                className={inputCls}
              />
            </label>
            <label className="text-[var(--td-text-muted)]">
              Slippage (price)
              <input
                type="number"
                step="any"
                value={draft.costs.slippagePrice}
                onChange={(e) => update("costs", { ...draft.costs, slippagePrice: Number(e.target.value) })}
                className={inputCls}
              />
            </label>
            <label className="text-[var(--td-text-muted)]">
              Max spread cap (0 off)
              <input
                type="number"
                step="any"
                value={draft.costs.maxSpreadPrice}
                onChange={(e) => update("costs", { ...draft.costs, maxSpreadPrice: Number(e.target.value) })}
                className={inputCls}
              />
            </label>
            <label className="text-[var(--td-text-muted)]">
              Margin rate override (0.005 = 200:1)
              <input
                type="number"
                step="any"
                placeholder="Default"
                value={draft.risk.marginRateOverride ?? ""}
                onChange={(e) =>
                  update("risk", {
                    ...draft.risk,
                    marginRateOverride: e.target.value === "" ? null : Number(e.target.value),
                  })
                }
                className={inputCls}
              />
            </label>
            <label className="text-[var(--td-text-muted)]">
              Candle spread approx.
              <input
                type="number"
                step="any"
                value={draft.costs.candleModeSpreadPrice}
                onChange={(e) => update("costs", { ...draft.costs, candleModeSpreadPrice: Number(e.target.value) })}
                className={inputCls}
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-5 pt-1 text-[12px] text-[var(--td-text-muted)]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.requireMss}
                onChange={(e) => update("requireMss", e.target.checked)}
                className="accent-[#52dcf0]"
              />
              Require MSS filter
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.costs.liquidateAtEnd}
                onChange={(e) => update("costs", { ...draft.costs, liquidateAtEnd: e.target.checked })}
                className="accent-[#52dcf0]"
              />
              Liquidate open trade at range end
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.risk.theoreticalSizing}
                onChange={(e) => update("risk", { ...draft.risk, theoreticalSizing: e.target.checked })}
                className="accent-[#52dcf0]"
              />
              Theoretical continuous sizing
            </label>
          </div>
        </div>

        <div className="h-[58px] px-5 border-t border-[var(--td-border)] flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--td-border-strong)] bg-transparent hover:bg-[var(--td-surface-elevated)] px-4 py-2 text-[13px] font-medium text-[var(--td-text)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave(draft)}
            className="rounded-lg bg-[var(--td-cyan)] hover:bg-[#6ae3f4] px-4 py-2 text-[13px] font-semibold text-[var(--td-cyan-ink)] cursor-pointer"
          >
            Apply rules (new version)
          </button>
        </div>
      </div>
    </div>
  );
}
