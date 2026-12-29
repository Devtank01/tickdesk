"use client";

import React, { useState } from "react";
import {
  Sparkles,
  Check,
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  Square,
  SlidersHorizontal,
  GitCompare,
  Info,
  X,
  Eye,
  EyeOff,
} from "lucide-react";
import type { IndicatorSettings, OverlayVisibility } from "./CandlestickChart";
import type {
  ClarificationQuestion,
  ClauseMapping,
  DataSourceType,
  RuleDiffItem,
} from "@/lib/domain/types";
import { buildRuleSummaryRows, type StrategyRuleSet } from "@/lib/rules/schema";
import { STRATEGY_EXAMPLES } from "@/lib/rules/examples";
import { formatMoney } from "@/lib/domain/decimal";

export interface StrategyStudioPanelProps {
  strategyText: string;
  onStrategyTextChange: (val: string) => void;
  followUpText: string;
  onFollowUpTextChange: (val: string) => void;
  rules: StrategyRuleSet | null;
  versionNumber: number | null;
  statusLabel: "Saved" | "Draft" | "Running" | "Needs review" | "Failed";
  clauses: ClauseMapping[];
  clarifications: ClarificationQuestion[];
  diff: RuleDiffItem[];
  notes: string[];
  warnings: string[];
  parseError: string | null;
  analyzing: boolean;
  running: boolean;
  progressPct: number;
  progressMessage: string;
  hasCompletedRun: boolean;
  rulesConfirmedForRun: boolean;
  geminiConfigured: boolean;
  sourceLabel: string;
  dataModeLabel: string;
  sourceType: DataSourceType;
  onAnalyze: (followUp?: string) => void;
  onPickExample: (id: string) => void;
  onOpenManualEditor: () => void;
  onConfirmAndRun: () => void;
  onCancelRun: () => void;
  onEditAndRerun: () => void;
  onApplyClarificationOption: (option: string) => void;
  allowPartialRun: boolean;
  onTogglePartialRun: (v: boolean) => void;
  indicators?: IndicatorSettings;
  overlays?: OverlayVisibility;
  onToggleIndicator?: (key: keyof IndicatorSettings) => void;
  onToggleOverlay?: (key: keyof OverlayVisibility) => void;
  onCloseDrawer?: () => void;
}

export function StrategyStudioPanel(props: StrategyStudioPanelProps) {
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [showClauses, setShowClauses] = useState(false);

  const summaryRows = props.rules ? buildRuleSummaryRows(props.rules) : [];
  const hasBlockers = props.clarifications.length > 0 && !props.rules;

  const statusColor =
    props.statusLabel === "Saved"
      ? "text-[var(--td-mint)]"
      : props.statusLabel === "Running"
        ? "text-[var(--td-cyan)]"
        : props.statusLabel === "Failed"
          ? "text-[var(--td-coral)]"
          : "text-[var(--td-amber)]";

  return (
    <aside
      aria-label="Strategy Studio"
      className="h-full flex flex-col bg-[var(--td-surface)] border-l border-[var(--td-border)] overflow-hidden"
    >
      {/* Header */}
      <div className="shrink-0 h-[48px] px-4 border-b border-[var(--td-border)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles size={15} className="text-[var(--td-cyan)]" />
          <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--td-text)] m-0">
            Strategy Studio
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <span className={`flex items-center gap-1.5 text-[11.5px] font-medium ${statusColor}`}>
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            {props.statusLabel}
          </span>
          {props.onCloseDrawer && (
            <button
              type="button"
              onClick={props.onCloseDrawer}
              aria-label="Close panel"
              className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--td-text-muted)] hover:text-[var(--td-text)] hover:bg-[var(--td-surface-elevated)] cursor-pointer bg-transparent border-0"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {/* Gemini status hint when missing */}
        {!props.geminiConfigured && (
          <div className="rounded-lg border border-[var(--td-border-strong)] bg-[#111c26] px-3 py-2 text-[11.5px] text-[var(--td-text-muted)] flex gap-2 items-start">
            <Info size={13} className="text-[var(--td-cyan)] shrink-0 mt-0.5" />
            <span>
              Using deterministic offline reader. Set <code className="font-mono-price text-[var(--td-text)]">GEMINI_API_KEY</code> on the server for free-form AI parsing, or use <button type="button" onClick={props.onOpenManualEditor} className="text-[var(--td-cyan)] underline cursor-pointer bg-transparent border-0 p-0">Edit strategy</button>.
            </span>
          </div>
        )}

        {/* Strategy in English */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="strategy-english-input"
              className="text-[12.5px] font-medium text-[var(--td-text)]"
            >
              Strategy in English
            </label>
            <div className="relative">
              <button
                type="button"
                onClick={() => setExamplesOpen((v) => !v)}
                className="flex items-center gap-1 text-[12px] font-medium text-[var(--td-cyan)] hover:underline cursor-pointer bg-transparent border-0 p-0"
              >
                Examples
                <ChevronDown size={13} />
              </button>
              {examplesOpen && (
                <div className="absolute right-0 mt-1.5 w-72 rounded-xl border border-[var(--td-border-strong)] bg-[var(--td-surface-elevated)] shadow-2xl p-1.5 z-40">
                  {STRATEGY_EXAMPLES.map((ex) => (
                    <button
                      key={ex.id}
                      type="button"
                      onClick={() => {
                        props.onPickExample(ex.id);
                        setExamplesOpen(false);
                      }}
                      className="w-full text-left rounded-lg px-2.5 py-2 hover:bg-[#1a2b3b] transition-colors cursor-pointer bg-transparent border-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12.5px] font-medium text-[var(--td-text)]">
                          {ex.label}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                            ex.isAmbiguousTest
                              ? "bg-[var(--td-amber-dim)] text-[var(--td-amber)]"
                              : "bg-[var(--td-cyan-dim)] text-[var(--td-cyan)]"
                          }`}
                        >
                          {ex.tag}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--td-text-muted)] mt-0.5 leading-snug">
                        {ex.description}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <textarea
            id="strategy-english-input"
            value={props.strategyText}
            onChange={(e) => props.onStrategyTextChange(e.target.value)}
            rows={5}
            spellCheck={false}
            placeholder="Describe your entry, exit, stop loss, target, risk and filters in ordinary English..."
            className="w-full rounded-lg border border-[var(--td-border-strong)] bg-[var(--td-surface-input)] px-3 py-2.5 text-[13px] leading-[1.52] text-[var(--td-text)] placeholder:text-[var(--td-text-dim)] resize-y focus:border-[var(--td-cyan)] focus:outline-none"
          />

          <div className="mt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={props.onOpenManualEditor}
              className="flex items-center gap-1.5 text-[12px] text-[var(--td-text-muted)] hover:text-[var(--td-text)] cursor-pointer bg-transparent border-0 p-0"
            >
              <SlidersHorizontal size={12.5} />
              Edit strategy
            </button>
            <button
              type="button"
              disabled={props.analyzing || props.running}
              onClick={() => props.onAnalyze()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#236578] bg-[#102d38] hover:bg-[#143c4a] px-3 py-1.5 text-[12px] font-medium text-[var(--td-cyan)] disabled:opacity-50 cursor-pointer transition-colors"
            >
              <Sparkles size={12.5} />
              {props.analyzing ? "Analyzing…" : "Analyze rules"}
            </button>
          </div>
        </div>

        {/* Error banner */}
        {props.parseError && (
          <div
            role="alert"
            className="rounded-lg border border-[#6e2d38] bg-[var(--td-coral-dim)] px-3 py-2.5 text-[12px] text-[#ffb6bc]"
          >
            {props.parseError}
          </div>
        )}

        {/* Clarification questions (block run until resolved!) */}
        {props.clarifications.length > 0 && (
          <div
            role="region"
            aria-label="Clarification required"
            className="rounded-lg border border-[var(--td-amber-border)] bg-[var(--td-amber-dim)] p-3 space-y-2.5"
          >
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--td-amber)]">
              <AlertTriangle size={14} />
              Clarification needed before running
            </div>
            {props.clarifications.map((q) => (
              <div key={q.id} className="space-y-1.5">
                <p className="text-[12px] text-[var(--td-text)] leading-snug">
                  {q.question}
                </p>
                {q.reason && (
                  <p className="text-[11px] text-[var(--td-amber)]/85">{q.reason}</p>
                )}
                {q.options.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {q.options.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => props.onApplyClarificationOption(opt)}
                        className="rounded border border-[#6b5323] bg-[#1e180d] hover:bg-[#352a16] px-2 py-1 text-[11px] text-[#f5d58c] cursor-pointer text-left"
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Highlighted rule diff from follow-up edit */}
        {props.diff.length > 0 && (
          <div className="rounded-lg border border-[#225d6d] bg-[#0e2630] p-2.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--td-cyan)]">
              <GitCompare size={13} />
              Changes in v{props.versionNumber ?? "new"}
            </div>
            {props.diff.map((d) => (
              <div
                key={d.path}
                className="flex items-center justify-between gap-2 text-[11.5px] font-mono-price"
              >
                <span className="text-[var(--td-text-muted)] font-sans">{d.label}</span>
                <span>
                  <span className="text-[var(--td-coral)] line-through mr-1.5">
                    {d.before}
                  </span>
                  <span className="text-[var(--td-mint)]">{d.after}</span>
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Follow-up tweak input (when rules already exist) */}
        {props.rules && (
          <div className="flex gap-1.5">
            <input
              type="text"
              value={props.followUpText}
              onChange={(e) => props.onFollowUpTextChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && props.followUpText.trim()) {
                  props.onAnalyze(props.followUpText.trim());
                }
              }}
              placeholder='Follow-up: "Change target to 2R"'
              aria-label="Follow-up rule change"
              className="flex-1 min-w-0 rounded-lg border border-[var(--td-border)] bg-[var(--td-surface-input)] px-2.5 py-1.5 text-[12px] text-[var(--td-text)] placeholder:text-[var(--td-text-dim)] focus:border-[var(--td-cyan)] focus:outline-none"
            />
            <button
              type="button"
              disabled={!props.followUpText.trim() || props.analyzing || props.running}
              onClick={() => props.onAnalyze(props.followUpText.trim())}
              className="rounded-lg border border-[var(--td-border-strong)] bg-[var(--td-surface-elevated)] hover:border-[var(--td-cyan)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--td-text)] disabled:opacity-40 cursor-pointer shrink-0"
            >
              Apply
            </button>
          </div>
        )}

        {/* Confirmed rules summary matching TickDesk-UI.pdf */}
        {props.rules && (
          <div className="border-t border-[var(--td-border)] pt-3.5">
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-[13px] font-semibold text-[var(--td-text)] m-0">
                Confirmed rules
              </h3>
              <span className="rounded-md bg-[var(--td-mint-dim)] border border-[#1d5b4a] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--td-mint)]">
                Version {props.versionNumber ?? 1}
              </span>
            </div>

            <div className="space-y-2">
              {summaryRows.map((row) => (
                <div
                  key={`${row.label}-${row.value}`}
                  className="grid grid-cols-[16px_64px_1fr] items-start gap-2 text-[12.5px]"
                >
                  <Check
                    size={13}
                    className="text-[var(--td-mint)] mt-0.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="text-[var(--td-text-muted)] truncate">
                    {row.label}
                  </span>
                  <span className="text-[var(--td-text)] text-right leading-snug tabular-nums">
                    {row.value}
                  </span>
                </div>
              ))}
            </div>

            {props.clauses.length > 0 && (
              <button
                type="button"
                onClick={() => setShowClauses((v) => !v)}
                className="mt-2.5 text-[11px] text-[var(--td-text-dim)] hover:text-[var(--td-cyan)] cursor-pointer bg-transparent border-0 p-0"
              >
                {showClauses ? "Hide clause mapping" : `View clause mapping (${props.clauses.length})`}
              </button>
            )}
            {showClauses && (
              <div className="mt-2 space-y-1 rounded-lg bg-[var(--td-bg)] p-2 border border-[var(--td-border)]">
                {props.clauses.map((c, i) => (
                  <div key={i} className="text-[11px] flex justify-between gap-2">
                    <span className="text-[var(--td-text-muted)] truncate">{c.clause}</span>
                    <span
                      className={
                        c.status === "mapped"
                          ? "text-[var(--td-mint)]"
                          : c.status === "unsupported"
                            ? "text-[var(--td-coral)]"
                            : "text-[var(--td-amber)]"
                      }
                    >
                      {c.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Account & risk 2x2 grid matching TickDesk-UI.pdf */}
        {props.rules && (
          <div className="border-t border-[var(--td-border)] pt-3.5">
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-[13px] font-semibold text-[var(--td-text)] m-0">
                Account &amp; risk
              </h3>
              <button
                type="button"
                onClick={props.onOpenManualEditor}
                className="text-[12px] font-medium text-[var(--td-cyan)] hover:underline cursor-pointer bg-transparent border-0 p-0"
              >
                Edit
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] px-3 py-2">
                <div className="text-[10.5px] text-[var(--td-text-muted)]">
                  Starting balance
                </div>
                <div className="font-mono-price text-[13.5px] font-medium text-[var(--td-text)] mt-0.5">
                  {formatMoney(props.rules.risk.startingBalanceUsd)}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] px-3 py-2">
                <div className="text-[10.5px] text-[var(--td-text-muted)]">
                  Risk per trade
                </div>
                <div className="font-mono-price text-[13.5px] font-medium text-[var(--td-text)] mt-0.5">
                  {formatMoney(props.rules.risk.riskPerTradeUsd)}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] px-3 py-2">
                <div className="text-[10.5px] text-[var(--td-text-muted)]">
                  Max stop distance
                </div>
                <div className="font-mono-price text-[13.5px] font-medium text-[var(--td-text)] mt-0.5">
                  {props.rules.stop.maxDistancePrice > 0
                    ? `$${props.rules.stop.maxDistancePrice.toFixed(2)} ${props.rules.symbol.startsWith("XA") ? "/ oz" : ""}`
                    : "Off"}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] px-3 py-2">
                <div className="text-[10.5px] text-[var(--td-text-muted)]">
                  Position limit
                </div>
                <div className="font-mono-price text-[13.5px] font-medium text-[var(--td-text)] mt-0.5">
                  {props.rules.risk.maxOpenPositions} trade
                </div>
              </div>
            </div>

            <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-[var(--td-text-muted)] flex-wrap">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--td-mint)]" aria-hidden="true" />
              <span>{props.dataModeLabel}</span>
              <span className="text-[var(--td-text-dim)]">/</span>
              <span>Bid and ask</span>
              <span className="text-[var(--td-text-dim)]">/</span>
              <span>{props.sourceLabel}</span>
            </div>

            {/* Optional partial-data control */}
            <label className="mt-2.5 flex items-start gap-2 text-[11px] text-[var(--td-text-muted)] cursor-pointer">
              <input
                type="checkbox"
                checked={props.allowPartialRun}
                onChange={(e) => props.onTogglePartialRun(e.target.checked)}
                className="mt-0.5 accent-[#52dcf0]"
              />
              <span>Allow flagged partial report if data gaps exist</span>
            </label>
          </div>
        )}

        {/* Warnings */}
        {props.warnings.length > 0 && (
          <div className="rounded-lg border border-[var(--td-border-strong)] bg-[#141d26] p-2.5 space-y-1">
            {props.warnings.map((w, idx) => (
              <p key={idx} className="text-[11px] text-[var(--td-amber)] m-0">
                {w}
              </p>
            ))}
          </div>
        )}
      </div>

      {/* Sticky Primary Bottom CTA with TradingView-style Eye toggles right above */}
      <div className="shrink-0 px-4 pt-2.5 pb-3.5 border-t border-[var(--td-border)] bg-[var(--td-surface)] space-y-2">
        {props.indicators && props.onToggleIndicator && props.overlays && props.onToggleOverlay && (
          <div
            role="group"
            aria-label="Chart indicators and overlays"
            className="space-y-1 pb-1.5 border-b border-[var(--td-border)]"
          >
            <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.06em] text-[var(--td-text-dim)] font-semibold">
              <span>Indicators &amp; overlays</span>
              <span className="normal-case tracking-normal font-normal">Eye = on / off</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: "emaFast", label: `EMA ${props.indicators.emaFast.period}`, on: props.indicators.emaFast.enabled, click: () => props.onToggleIndicator!("emaFast") },
                  { id: "emaSlow", label: `EMA ${props.indicators.emaSlow.period}`, on: props.indicators.emaSlow.enabled, click: () => props.onToggleIndicator!("emaSlow") },
                  { id: "sma", label: `SMA ${props.indicators.sma.period}`, on: props.indicators.sma.enabled, click: () => props.onToggleIndicator!("sma") },
                  { id: "trendEma", label: `EMA ${props.indicators.trendEma.period}`, on: props.indicators.trendEma.enabled, click: () => props.onToggleIndicator!("trendEma") },
                  { id: "rsi", label: `RSI ${props.indicators.rsi.period}`, on: props.indicators.rsi.enabled, click: () => props.onToggleIndicator!("rsi") },
                  { id: "fvg", label: "FVG", on: props.overlays.fvgZones, click: () => props.onToggleOverlay!("fvgZones") },
                  { id: "sweeps", label: "Sweeps", on: props.overlays.sweepMarkers, click: () => props.onToggleOverlay!("sweepMarkers") },
                  { id: "levels", label: "SL/TP", on: props.overlays.levels, click: () => props.onToggleOverlay!("levels") },
                  { id: "entries", label: "Trades", on: props.overlays.entriesExits, click: () => props.onToggleOverlay!("entriesExits") },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={item.on}
                  onClick={item.click}
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-mono-price cursor-pointer transition-colors ${
                    item.on
                      ? "bg-[var(--td-cyan-dim)] border-[#226274] text-[var(--td-cyan)]"
                      : "bg-[var(--td-bg)] border-[var(--td-border)] text-[var(--td-text-dim)] hover:text-[var(--td-text-muted)]"
                  }`}
                >
                  {item.on ? <Eye size={10.5} /> : <EyeOff size={10.5} />}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {props.running ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="text-[var(--td-cyan)] truncate pr-2">
                {props.progressMessage || "Replaying quotes…"}
              </span>
              <span className="font-mono-price text-[var(--td-text)]">
                {Math.round(props.progressPct)}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#1a2936] overflow-hidden">
              <div
                className="h-full bg-[var(--td-cyan)] transition-all duration-200"
                style={{ width: `${Math.max(4, props.progressPct)}%` }}
              />
            </div>
            <button
              type="button"
              onClick={props.onCancelRun}
              className="w-full h-[42px] rounded-xl border border-[#6e2d38] bg-[var(--td-coral-dim)] hover:bg-[#49212a] text-[var(--td-coral)] text-[13.5px] font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Square size={13} fill="currentColor" />
              Cancel run
            </button>
          </div>
        ) : !props.rules || hasBlockers ? (
          <button
            type="button"
            disabled={props.analyzing}
            onClick={() => props.onAnalyze()}
            className="w-full h-[44px] rounded-xl bg-[var(--td-cyan)] hover:bg-[#6ae3f4] text-[var(--td-cyan-ink)] text-[14px] font-semibold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer transition-colors"
          >
            <span>{props.analyzing ? "Analyzing rules…" : "Analyze rules"}</span>
            <ArrowRight size={16} />
          </button>
        ) : props.hasCompletedRun && !props.rulesConfirmedForRun ? (
          <button
            type="button"
            onClick={props.onEditAndRerun}
            className="w-full h-[44px] rounded-xl bg-[var(--td-cyan)] hover:bg-[#6ae3f4] text-[var(--td-cyan-ink)] text-[14px] font-semibold flex items-center justify-between px-5 cursor-pointer transition-colors"
          >
            <span className="w-4" aria-hidden="true" />
            <span>Edit &amp; rerun</span>
            <ArrowRight size={16} />
          </button>
        ) : (
          <button
            type="button"
            onClick={props.onConfirmAndRun}
            className="w-full h-[44px] rounded-xl bg-[var(--td-cyan)] hover:bg-[#6ae3f4] text-[var(--td-cyan-ink)] text-[14px] font-semibold flex items-center justify-between px-5 disabled:opacity-45 cursor-pointer transition-colors"
          >
            <span className="w-4" aria-hidden="true" />
            <span>Confirm &amp; run</span>
            <ArrowRight size={16} />
          </button>
        )}

        <div className="text-center text-[11px] text-[var(--td-text-dim)]">
          Changes create a new version.
        </div>
      </div>
    </aside>
  );
}
