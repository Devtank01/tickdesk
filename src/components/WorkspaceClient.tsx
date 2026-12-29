"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Layers,
  Maximize2,
  Minimize2,
  Diamond,
  Radio,
  ChevronLeft,
  ChevronRight,
  Focus,
  Activity,
  Eye,
  EyeOff,
} from "lucide-react";
import { DateRangePicker } from "./DateRangePicker";
import { AppHeader } from "./AppHeader";
import {
  CandlestickChart,
  DEFAULT_INDICATOR_SETTINGS,
  type IndicatorSettings,
  type OverlayVisibility,
} from "./CandlestickChart";
import { ResultsPanel, type ResultsTab } from "./ResultsPanel";
import { StrategyStudioPanel } from "./StrategyStudioPanel";
import { TradeReviewPanel } from "./TradeReviewPanel";
import { ManualRuleEditor } from "./ManualRuleEditor";
import {
  BYBIT_SYMBOLS,
  INSTRUMENTS,
  SYMBOL_LIST,
  TIMEFRAME_LABEL,
  TIMEFRAME_LIST,
} from "@/lib/domain/instruments";
import {
  DEFAULT_DISPLAY_TIMEZONE,
  DISPLAY_TIMEZONES,
  formatShortDateTime,
  shiftUtcDays,
} from "@/lib/domain/time";
import {
  formatDuration,
  formatMoney,
  formatPrice,
  formatR,
} from "@/lib/domain/decimal";
import type {
  Candle,
  ClarificationQuestion,
  ClauseMapping,
  DataSourceType,
  DatasetSummary,
  DisplayTimezone,
  RuleDiffItem,
  RunDetail,
  SymbolCode,
  Timeframe,
  TradeRecord,
} from "@/lib/domain/types";
import { EMA_CROSS_RULES, STRATEGY_EXAMPLES } from "@/lib/rules/examples";
import type { StrategyRuleSet } from "@/lib/rules/schema";

interface WorkspaceClientProps {
  initialRunId?: string | null;
}

const DEFAULT_BYBIT_RULES: StrategyRuleSet = {
  ...EMA_CROSS_RULES,
  symbol: "XAUUSDT",
  timeframe: "5m",
  session: { timezone: "UTC", window: "00:00-24:00", label: "All sessions" },
};

const DEFAULT_BYBIT_ENGLISH =
  "On XAUUSDT 5-minute bid candles, go long when the 9 EMA crosses above the 21 EMA and short on the reverse. Enter at market. Fixed stop $2.00. Target 2R. All sessions. Risk $1 from $100.";

function defaultRecentRange(): { start: string; end: string } {
  const today = new Date().toISOString().slice(0, 10);
  return { start: shiftUtcDays(today, -3), end: today };
}

export function WorkspaceClient({ initialRunId = null }: WorkspaceClientProps) {
  const [rightWidth, setRightWidth] = useState(392);
  const [bottomHeight, setBottomHeight] = useState(336);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(true);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Toolbar controls — default to real live Bybit XAUUSDT!
  const [symbol, setSymbol] = useState<SymbolCode>("XAUUSDT");
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  const [startDate, setStartDate] = useState(() => defaultRecentRange().start);
  const [endDate, setEndDate] = useState(() => defaultRecentRange().end);
  const [displayTimezone, setDisplayTimezone] = useState<DisplayTimezone>(DEFAULT_DISPLAY_TIMEZONE);
  const [overlayMenuOpen, setOverlayMenuOpen] = useState(false);
  const [indicatorMenuOpen, setIndicatorMenuOpen] = useState(false);
  const [indicatorCoords, setIndicatorCoords] = useState<{ top: number; left: number }>({ top: 108, left: 420 });
  const indicatorBtnRef = useRef<HTMLButtonElement | null>(null);
  const [indicators, setIndicators] = useState<IndicatorSettings>(DEFAULT_INDICATOR_SETTINGS);
  const [fitSignal, setFitSignal] = useState(0);
  const [chartFullscreen, setChartFullscreen] = useState(false);
  const [overlays, setOverlays] = useState<OverlayVisibility>({
    entriesExits: true,
    levels: true,
    fvgZones: true,
    sweepMarkers: true,
    ema: false,
    sessions: false,
  });

  // Live Bybit chart feed
  const [liveCandles, setLiveCandles] = useState<Candle[]>([]);
  const [liveBid, setLiveBid] = useState<number | null>(null);
  const [liveAsk, setLiveAsk] = useState<number | null>(null);
  const [loadingLive, setLoadingLive] = useState(false);
  const [liveStreamEnabled, setLiveStreamEnabled] = useState(true);
  const [liveError, setLiveError] = useState<string | null>(null);

  // Data source state
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [selectedSourceType, setSelectedSourceType] = useState<DataSourceType>("bybit_live");
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const [allowPartialRun, setAllowPartialRun] = useState(false);

  // App capability status
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [ownerInitials, setOwnerInitials] = useState("DT");

  // Strategy Studio state
  const [strategyText, setStrategyText] = useState(DEFAULT_BYBIT_ENGLISH);
  const [followUpText, setFollowUpText] = useState("");
  const [rules, setRules] = useState<StrategyRuleSet | null>(DEFAULT_BYBIT_RULES);
  const [strategyId, setStrategyId] = useState<string | null>(null);
  const [versionId, setVersionId] = useState<string | null>(null);
  const [versionNumber, setVersionNumber] = useState<number>(1);
  const [clauses, setClauses] = useState<ClauseMapping[]>([]);
  const [clarifications, setClarifications] = useState<ClarificationQuestion[]>([]);
  const [diff, setDiff] = useState<RuleDiffItem[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [rulesConfirmedForRun, setRulesConfirmedForRun] = useState(true);
  const [manualEditorOpen, setManualEditorOpen] = useState(false);

  // Run state
  const [activeRun, setActiveRun] = useState<RunDetail | null>(null);
  const [activeTab, setActiveTab] = useState<ResultsTab>("overview");
  const [selectedTrade, setSelectedTrade] = useState<TradeRecord | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadRunById = useCallback(async (runId: string) => {
    const fetchAndSchedule = async () => {
      const res = await fetch(`/api/runs/${runId}`, { cache: "no-store" });
      if (!res.ok) return null;
      const data = (await res.json()) as { run: RunDetail };
      setActiveRun(data.run);
      setSymbol(data.run.symbol);
      setTimeframe(data.run.timeframe);
      setStartDate(data.run.startDateUtc);
      setEndDate(data.run.endDateUtc);
      if (data.run.status === "running" || data.run.status === "queued") {
        if (pollRef.current) clearTimeout(pollRef.current);
        pollRef.current = setTimeout(() => {
          void fetchAndSchedule();
        }, 650);
      }
      return data.run;
    };
    return fetchAndSchedule();
  }, []);

  // Fetch real live Bybit candles for the chart whenever symbol/timeframe/source changes
  const fetchLiveFeed = useCallback(async (quiet = false) => {
    if (selectedSourceType !== "bybit_live" || !BYBIT_SYMBOLS.includes(symbol)) return;
    if (!quiet) setLoadingLive(true);
    try {
      const qs = new URLSearchParams({
        symbol,
        timeframe,
        limit: "250",
      });
      const res = await fetch(`/api/data/bybit/klines?${qs.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        if (!quiet) setLiveError(data.error || "Failed to fetch live Bybit data.");
        return;
      }
      setLiveError(null);
      setLiveCandles(data.candles ?? []);
      if (data.ticker) {
        setLiveBid(data.ticker.bid1Price);
        setLiveAsk(data.ticker.ask1Price);
      }
    } catch (err) {
      if (!quiet) setLiveError(err instanceof Error ? err.message : "Bybit fetch error.");
    } finally {
      if (!quiet) setLoadingLive(false);
    }
  }, [selectedSourceType, symbol, timeframe]);

  useEffect(() => {
    if (selectedSourceType !== "bybit_live" || !BYBIT_SYMBOLS.includes(symbol)) return;
    let active = true;
    const run = async (quiet: boolean) => {
      if (!active) return;
      await fetchLiveFeed(quiet);
    };
    const kickoff = setTimeout(() => {
      void run(false);
    }, 0);
    if (!liveStreamEnabled) {
      return () => {
        active = false;
        clearTimeout(kickoff);
      };
    }
    const timer = setInterval(() => {
      void run(true);
    }, 5000);
    return () => {
      active = false;
      clearTimeout(kickoff);
      clearInterval(timer);
    };
  }, [fetchLiveFeed, liveStreamEnabled, selectedSourceType, symbol]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [hRes, dRes] = await Promise.all([
          fetch("/api/health"),
          fetch("/api/data/datasets"),
        ]);
        if (hRes.ok && active) {
          const h = (await hRes.json()) as { geminiConfigured: boolean };
          setGeminiConfigured(Boolean(h.geminiConfigured));
        }
        if (dRes.ok && active) {
          const d = (await dRes.json()) as { datasets: DatasetSummary[] };
          setDatasets(d.datasets ?? []);
        }
        const sRes = await fetch("/api/settings");
        if (sRes.ok && active) {
          const s = (await sRes.json()) as { owner?: { initials?: string } };
          if (s.owner?.initials) setOwnerInitials(s.owner.initials);
        }
        if (initialRunId && active) {
          await loadRunById(initialRunId);
        }
      } catch {
        // Signed-out visitors still see clean shell
      }
    })();
    return () => {
      active = false;
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, [initialRunId, loadRunById]);

  const startRightResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const initW = rightWidth;
    const onMove = (ev: MouseEvent) => {
      setRightWidth(Math.max(340, Math.min(440, initW + (startX - ev.clientX))));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startBottomResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const initH = bottomHeight;
    const onMove = (ev: MouseEvent) => {
      setBottomHeight(Math.max(190, Math.min(540, initH + (startY - ev.clientY))));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleAnalyze = async (followUp?: string) => {
    setAnalyzing(true);
    setParseError(null);
    try {
      const res = await fetch("/api/strategy/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: strategyText,
          followUpInstruction: followUp || null,
          previousRules: followUp ? rules : null,
          strategyId,
          parentVersionId: versionId,
          mode: "auto",
          saveVersion: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setParseError(data.error || "Analysis failed.");
        return;
      }
      setClauses(data.clauses ?? []);
      setClarifications(data.clarifications ?? []);
      setDiff(data.diff ?? []);
      setNotes(data.notes ?? []);
      setWarnings(data.warnings ?? []);

      if (data.ok && data.rules) {
        setRules(data.rules);
        setSymbol(data.rules.symbol);
        setTimeframe(data.rules.timeframe);
        setRulesConfirmedForRun(true);
        if (data.saved) {
          setStrategyId(data.saved.strategyId);
          setVersionId(data.saved.versionId);
          setVersionNumber(data.saved.versionNumber);
        }
        if (followUp) setFollowUpText("");
      } else {
        setRules(null);
        setRulesConfirmedForRun(false);
      }
    } catch (e) {
      setParseError(e instanceof Error ? e.message : "Network error during analysis.");
    } finally {
      setAnalyzing(false);
    }
  };

  const handlePickExample = (id: string) => {
    const ex = STRATEGY_EXAMPLES.find((x) => x.id === id);
    if (!ex) return;
    setStrategyText(ex.english);
    setDiff([]);
    setParseError(null);
    setFollowUpText("");
    if (ex.presetRules) {
      setRules(ex.presetRules);
      setSymbol(ex.presetRules.symbol);
      setTimeframe(ex.presetRules.timeframe);
      setClarifications([]);
      setRulesConfirmedForRun(true);
      setVersionNumber(1);
      if (id === "sweep-fvg-acceptance" && ex.presetRules.symbol === "XAUUSD") {
        setSelectedSourceType("synthetic_demo");
        setStartDate("2026-03-02");
        setEndDate("2026-03-11");
      } else if (BYBIT_SYMBOLS.includes(ex.presetRules.symbol)) {
        setSelectedSourceType("bybit_live");
      }
    } else {
      setRules(null);
      setClarifications([]);
      setRulesConfirmedForRun(false);
    }
  };

  const handleSaveManualRules = async (updated: StrategyRuleSet) => {
    setManualEditorOpen(false);
    setParseError(null);
    try {
      const res = await fetch("/api/strategies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          strategyId,
          parentVersionId: versionId,
          name: `${updated.symbol} ${updated.timeframe} Strategy`,
          originalText: strategyText,
          rules: updated,
          previousRules: rules,
          confirmed: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setParseError(data.error || "Invalid rules.");
        return;
      }
      setRules(data.version.rules);
      setSymbol(data.version.rules.symbol);
      setTimeframe(data.version.rules.timeframe);
      setDiff(data.version.diff ?? []);
      setStrategyId(data.strategy.id);
      setVersionId(data.version.id);
      setVersionNumber(data.version.versionNumber);
      setClarifications([]);
      setRulesConfirmedForRun(true);
    } catch (e) {
      setParseError(e instanceof Error ? e.message : "Failed to save rules.");
    }
  };

  const handleConfirmAndRun = async () => {
    if (!rules) return;
    setParseError(null);
    setSelectedTrade(null);
    const mergedRules: StrategyRuleSet = { ...rules, symbol, timeframe };
    try {
      const res = await fetch("/api/runs/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rules: mergedRules,
          sourceType: selectedSourceType,
          datasetId:
            selectedSourceType === "csv_ticks" || selectedSourceType === "csv_candles"
              ? selectedDatasetId
              : null,
          strategyId,
          strategyVersionId: versionId,
          startDate,
          endDate,
          allowPartialRun,
          displayTimezone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setParseError(data.error || "Could not start backtest.");
        return;
      }
      setRulesConfirmedForRun(false);
      await loadRunById(data.runId);
    } catch (e) {
      setParseError(e instanceof Error ? e.message : "Failed to start backtest.");
    }
  };

  const handleCancelRun = async () => {
    if (!activeRun) return;
    await fetch(`/api/runs/${activeRun.id}/cancel`, { method: "POST" });
  };

  const toggleIndicator = (key: keyof IndicatorSettings) => {
    setIndicators((prev) => ({
      ...prev,
      [key]: { ...prev[key], enabled: !prev[key].enabled },
    }));
  };

  const setIndicatorPeriod = (key: keyof IndicatorSettings, period: number) => {
    if (!Number.isFinite(period) || period < 2 || period > 500) return;
    setIndicators((prev) => ({
      ...prev,
      [key]: { ...prev[key], period: Math.round(period) },
    }));
  };

  const toggleOverlay = (key: keyof OverlayVisibility) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSelectTrade = (trade: TradeRecord) => {
    setSelectedTrade(trade);
    if (!isDesktop && !chartFullscreen) setMobileDrawerOpen(true);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }
      if (e.key === "Escape" && chartFullscreen) {
        setChartFullscreen(false);
        return;
      }
      const list = activeRun?.trades ?? [];
      if (list.length === 0) return;
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && (chartFullscreen || selectedTrade)) {
        e.preventDefault();
        const curIdx = selectedTrade
          ? list.findIndex((t) => t.tradeSeq === selectedTrade.tradeSeq)
          : list.length - 1;
        const nextIdx =
          e.key === "ArrowLeft"
            ? Math.max(0, curIdx - 1)
            : Math.min(list.length - 1, curIdx + 1);
        setSelectedTrade(list[nextIdx] ?? null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeRun, chartFullscreen, selectedTrade]);

  const stepTrade = (delta: -1 | 1) => {
    const list = activeRun?.trades ?? [];
    if (list.length === 0) return;
    const curIdx = selectedTrade
      ? list.findIndex((t) => t.tradeSeq === selectedTrade.tradeSeq)
      : delta === -1
        ? list.length
        : -1;
    const nextIdx = Math.max(0, Math.min(list.length - 1, curIdx + delta));
    setSelectedTrade(list[nextIdx] ?? null);
  };

  const isRunning = activeRun?.status === "running" || activeRun?.status === "queued";
  const spec = INSTRUMENTS[symbol];

  // Show live Bybit candles directly unless viewing a completed backtest for a different source/symbol
  const showingRunCandles =
    Boolean(activeRun?.candles.length) &&
    activeRun?.symbol === symbol &&
    activeRun?.timeframe === timeframe &&
    activeRun?.sourceType === selectedSourceType;
  const chartCandles = showingRunCandles ? activeRun!.candles : liveCandles;

  const headerBadge = activeRun?.isSynthetic && selectedSourceType === "synthetic_demo"
    ? { label: "Simulated example / Synthetic data", tone: "amber" as const }
    : selectedSourceType === "bybit_live"
      ? { label: "Bybit V5 Live · Candle mode", tone: "mint" as const }
      : activeRun?.isPartialData
        ? { label: "Partial data warning", tone: "amber" as const }
        : selectedSourceType === "synthetic_demo"
          ? { label: "Demo fixture / Synthetic data", tone: "amber" as const }
          : { label: "Private CSV dataset", tone: "cyan" as const };

  const sourceLabel =
    selectedSourceType === "bybit_live"
      ? "Bybit V5"
      : selectedSourceType === "synthetic_demo"
        ? "Demo"
        : selectedSourceType === "csv_candles"
          ? "Candle CSV"
          : "Tick CSV";

  const studioStatus = isRunning
    ? "Running"
    : activeRun?.status === "failed"
      ? "Failed"
      : clarifications.length > 0 && !rules
        ? "Needs review"
        : rulesConfirmedForRun
          ? "Saved"
          : "Draft";

  const rightRailContent = selectedTrade ? (
    <TradeReviewPanel
      trade={selectedTrade}
      symbol={activeRun?.symbol ?? symbol}
      timeframe={TIMEFRAME_LABEL[activeRun?.timeframe ?? timeframe]}
      displayDecimals={INSTRUMENTS[activeRun?.symbol ?? symbol].displayDecimals}
      displayTimezone={displayTimezone}
      sourceLabel={
        activeRun?.isSynthetic
          ? "Synthetic quotes"
          : activeRun?.sourceType === "bybit_live"
            ? "Bybit V5 klines"
            : activeRun?.datasetLabel ?? sourceLabel
      }
      onBackToStrategy={() => setSelectedTrade(null)}
    />
  ) : (
    <StrategyStudioPanel
      strategyText={strategyText}
      onStrategyTextChange={(v) => {
        setStrategyText(v);
        setRulesConfirmedForRun(true);
      }}
      followUpText={followUpText}
      onFollowUpTextChange={setFollowUpText}
      rules={rules}
      versionNumber={versionNumber}
      statusLabel={studioStatus}
      clauses={clauses}
      clarifications={clarifications}
      diff={diff}
      notes={notes}
      warnings={liveError ? [liveError, ...warnings] : warnings}
      parseError={parseError}
      analyzing={analyzing}
      running={Boolean(isRunning)}
      progressPct={activeRun?.progressPct ?? 0}
      progressMessage={activeRun?.progressMessage ?? ""}
      hasCompletedRun={activeRun?.status === "completed"}
      rulesConfirmedForRun={rulesConfirmedForRun}
      geminiConfigured={geminiConfigured}
      sourceLabel={sourceLabel}
      dataModeLabel={
        selectedSourceType === "csv_ticks" || selectedSourceType === "synthetic_demo"
          ? "Tick replay"
          : "Bybit klines"
      }
      sourceType={selectedSourceType}
      onAnalyze={handleAnalyze}
      onPickExample={handlePickExample}
      onOpenManualEditor={() => setManualEditorOpen(true)}
      onConfirmAndRun={handleConfirmAndRun}
      onCancelRun={handleCancelRun}
      onEditAndRerun={() => {
        setRulesConfirmedForRun(true);
        document.getElementById("strategy-english-input")?.focus();
      }}
      onApplyClarificationOption={(opt) => {
        setStrategyText((prev) => `${prev.trim()}. ${opt}`);
      }}
      allowPartialRun={allowPartialRun}
      onTogglePartialRun={setAllowPartialRun}
      indicators={indicators}
      overlays={overlays}
      onToggleIndicator={toggleIndicator}
      onToggleOverlay={toggleOverlay}
      onCloseDrawer={!isDesktop ? () => setMobileDrawerOpen(false) : undefined}
    />
  );

  return (
    <div className="h-screen w-screen flex flex-col bg-[var(--td-bg)] overflow-hidden">
      <AppHeader
        badgeLabel={headerBadge.label}
        badgeTone={headerBadge.tone}
        initials={ownerInitials}
        showMobileStudioButton
        onMobileDrawerToggle={() => setMobileDrawerOpen((v) => !v)}
      />

      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {/* Slim Toolbar */}
          <div className="shrink-0 h-[48px] px-3.5 border-b border-[var(--td-border)] bg-[var(--td-surface)] flex items-center justify-between gap-2 overflow-x-auto">
            <div className="flex items-center gap-3 shrink-0">
              <div className="flex items-center gap-1.5 pr-3 border-r border-[var(--td-border)]">
                <Diamond size={14} className="text-[var(--td-amber)] fill-[var(--td-amber)]/30" />
                <select
                  aria-label="Symbol"
                  value={symbol}
                  onChange={(e) => {
                    const next = e.target.value as SymbolCode;
                    setSymbol(next);
                    setSelectedTrade(null);
                    if (rules) setRules({ ...rules, symbol: next });
                    if (BYBIT_SYMBOLS.includes(next) && selectedSourceType === "synthetic_demo") {
                      setSelectedSourceType("bybit_live");
                    }
                  }}
                  className="bg-transparent text-[13.5px] font-semibold font-mono-price text-[var(--td-text)] border-0 focus:outline-none cursor-pointer pr-1"
                >
                  {SYMBOL_LIST.map((s) => (
                    <option key={s} value={s} className="bg-[#0f1821]">
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div role="group" aria-label="Timeframe" className="flex items-center gap-1 pr-3 border-r border-[var(--td-border)]">
                {TIMEFRAME_LIST.map((tf) => {
                  const active = timeframe === tf;
                  return (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => {
                        setTimeframe(tf);
                        setSelectedTrade(null);
                        if (rules) setRules({ ...rules, timeframe: tf });
                      }}
                      className={`h-[28px] px-2.5 rounded-md font-mono-price text-[12px] font-medium cursor-pointer border transition-colors ${
                        active
                          ? "bg-[var(--td-cyan-dim)] border-[#226274] text-[var(--td-cyan)]"
                          : "bg-transparent border-transparent text-[var(--td-text-muted)] hover:text-[var(--td-text)]"
                      }`}
                    >
                      {tf}
                    </button>
                  );
                })}
              </div>

              <DateRangePicker
                startDate={startDate}
                endDate={endDate}
                timeframe={timeframe}
                onChange={(s, e) => {
                  setStartDate(s);
                  setEndDate(e);
                  setSelectedTrade(null);
                  setRulesConfirmedForRun(true);
                }}
              />

              <div className="relative flex items-center gap-2.5">
                <button
                  ref={indicatorBtnRef}
                  type="button"
                  onClick={() => {
                    if (indicatorBtnRef.current) {
                      const r = indicatorBtnRef.current.getBoundingClientRect();
                      setIndicatorCoords({
                        top: r.bottom + 8,
                        left: Math.max(12, Math.min(r.left, window.innerWidth - 310)),
                      });
                    }
                    setOverlayMenuOpen(false);
                    setIndicatorMenuOpen((v) => !v);
                  }}
                  aria-expanded={indicatorMenuOpen}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium cursor-pointer border transition-colors ${
                    Object.values(indicators).some((i) => i.enabled)
                      ? "bg-[var(--td-cyan-dim)] border-[#226274] text-[var(--td-cyan)]"
                      : "bg-transparent border-transparent text-[var(--td-text-muted)] hover:text-[var(--td-text)]"
                  }`}
                >
                  <Activity size={13.5} />
                  Indicators
                </button>

                {indicatorMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setIndicatorMenuOpen(false)}
                      aria-hidden="true"
                    />
                    <div
                      role="dialog"
                      aria-label="Chart indicators"
                      style={{ top: indicatorCoords.top, left: indicatorCoords.left }}
                      className="fixed w-[290px] rounded-xl border border-[var(--td-border-strong)] bg-[var(--td-surface-elevated)] shadow-2xl p-3 space-y-2 z-50 text-[12px]"
                    >
                      <div className="flex items-center justify-between border-b border-[var(--td-border)] pb-1.5">
                        <span className="font-semibold text-[var(--td-text)]">Indicators</span>
                        <span className="text-[10.5px] text-[var(--td-text-dim)]">Period · Eye</span>
                      </div>
                      {(
                        [
                          ["emaFast", "EMA Fast", "#52dcf0"],
                          ["emaSlow", "EMA Slow", "#eec268"],
                          ["sma", "SMA", "#f472b6"],
                          ["trendEma", "Trend EMA", "#a78bfa"],
                          ["rsi", "Wilder RSI", "#a78bfa"],
                        ] as const
                      ).map(([k, lbl, color]) => (
                        <div key={k} className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-[var(--td-text)]">
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                            {lbl}
                          </span>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min={2}
                              max={500}
                              aria-label={`${lbl} period`}
                              value={indicators[k].period}
                              onChange={(e) => setIndicatorPeriod(k, Number(e.target.value))}
                              className="w-16 rounded border border-[var(--td-border-strong)] bg-[var(--td-bg)] px-2 py-0.5 font-mono-price text-[11.5px] text-[var(--td-text)] text-right"
                            />
                            <button
                              type="button"
                              aria-label={`Toggle ${lbl}`}
                              aria-pressed={indicators[k].enabled}
                              onClick={() => toggleIndicator(k)}
                              className={`h-7 w-7 rounded-md border flex items-center justify-center cursor-pointer ${
                                indicators[k].enabled
                                  ? "bg-[var(--td-cyan-dim)] border-[#226274] text-[var(--td-cyan)]"
                                  : "bg-[var(--td-bg)] border-[var(--td-border)] text-[var(--td-text-dim)] hover:text-[var(--td-text)]"
                              }`}
                            >
                              {indicators[k].enabled ? <Eye size={13.5} /> : <EyeOff size={13.5} />}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setIndicatorMenuOpen(false);
                    setOverlayMenuOpen((v) => !v);
                  }}
                  className="flex items-center gap-1.5 text-[12.5px] text-[var(--td-text-muted)] hover:text-[var(--td-text)] cursor-pointer bg-transparent border-0"
                >
                  <Layers size={14} />
                  Overlays
                </button>
                {overlayMenuOpen && (
                  <div className="absolute left-0 mt-2 w-56 rounded-xl border border-[var(--td-border-strong)] bg-[var(--td-surface-elevated)] shadow-2xl p-2.5 space-y-1.5 z-40 text-[12px]">
                    {(
                      [
                        ["entriesExits", "Entries & exits"],
                        ["levels", "IN / SL / TP lines"],
                        ["fvgZones", "FVG rectangles"],
                        ["sweepMarkers", "Swept levels"],
                        ["ema", "EMA 9 / 21"],
                        ["sessions", "NY/London overlap"],
                      ] as const
                    ).map(([k, lbl]) => (
                      <label key={k} className="flex items-center gap-2 text-[var(--td-text)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={overlays[k]}
                          onChange={(e) => setOverlays((prev) => ({ ...prev, [k]: e.target.checked }))}
                          className="accent-[#52dcf0]"
                        />
                        {lbl}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {selectedSourceType === "bybit_live" && (
                <button
                  type="button"
                  onClick={() => setLiveStreamEnabled((v) => !v)}
                  title="Toggle 5-second live Bybit refresh"
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                    liveStreamEnabled
                      ? "bg-[#0f3028] border-[#1f6250] text-[var(--td-mint)]"
                      : "bg-transparent border-[var(--td-border)] text-[var(--td-text-muted)]"
                  }`}
                >
                  <Radio size={11} />
                  {liveStreamEnabled ? "LIVE" : "Paused"}
                </button>
              )}

              <select
                aria-label="Data source"
                value={
                  selectedSourceType === "bybit_live" || selectedSourceType === "synthetic_demo"
                    ? selectedSourceType
                    : `ds:${selectedDatasetId ?? ""}`
                }
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "bybit_live" || v === "synthetic_demo") {
                    setSelectedSourceType(v);
                    setSelectedDatasetId(null);
                    if (v === "synthetic_demo") {
                      setSymbol("XAUUSD");
                      setStartDate("2026-03-02");
                      setEndDate("2026-03-11");
                    } else if (!BYBIT_SYMBOLS.includes(symbol)) {
                      setSymbol("XAUUSDT");
                    }
                  } else if (v.startsWith("ds:")) {
                    const id = v.slice(3);
                    const found = datasets.find((d) => d.id === id);
                    if (found) {
                      setSelectedDatasetId(found.id);
                      setSelectedSourceType(found.sourceType);
                      setSymbol(found.symbol);
                    }
                  }
                }}
                className="rounded-md border border-[var(--td-border)] bg-[var(--td-bg)] px-2 py-1 text-[11.5px] text-[var(--td-text-muted)] max-w-[195px]"
              >
                <option value="bybit_live">Bybit V5 Live</option>
                <option value="synthetic_demo">Demo Fixture (Synthetic)</option>
                {datasets
                  .filter((d) => d.sourceType !== "synthetic_demo")
                  .map((d) => (
                    <option key={d.id} value={`ds:${d.id}`}>
                      {d.label}
                    </option>
                  ))}
              </select>

              <select
                aria-label="Display timezone"
                value={displayTimezone}
                onChange={(e) => setDisplayTimezone(e.target.value as DisplayTimezone)}
                className="bg-transparent text-[12px] font-mono-price text-[var(--td-text-muted)] hover:text-[var(--td-text)] border-0 focus:outline-none cursor-pointer"
              >
                {DISPLAY_TIMEZONES.map((tz) => (
                  <option key={tz.value} value={tz.value} className="bg-[#0f1821]">
                    {tz.short}
                  </option>
                ))}
              </select>

              <button
                type="button"
                aria-label="Fit chart"
                title="Fit full range"
                onClick={() => {
                  setSelectedTrade(null);
                  setFitSignal((n) => n + 1);
                }}
                className="h-7 px-2 rounded-md flex items-center gap-1 text-[11.5px] font-medium text-[var(--td-text-muted)] hover:text-[var(--td-text)] hover:bg-[var(--td-surface-elevated)] cursor-pointer bg-transparent border border-transparent hover:border-[var(--td-border)]"
              >
                <Focus size={13} />
                <span className="hidden sm:inline">Fit</span>
              </button>

              <button
                type="button"
                aria-label={chartFullscreen ? "Exit full chart" : "Expand full chart"}
                title={chartFullscreen ? "Exit full chart (Esc)" : "Full chart to inspect trades manually"}
                onClick={() => setChartFullscreen((v) => !v)}
                className={`h-7 px-2 rounded-md flex items-center gap-1 text-[11.5px] font-medium cursor-pointer border transition-colors ${
                  chartFullscreen
                    ? "bg-[var(--td-cyan-dim)] border-[#226274] text-[var(--td-cyan)]"
                    : "bg-transparent border-[var(--td-border)] text-[var(--td-text-muted)] hover:text-[var(--td-text)] hover:border-[var(--td-cyan)]"
                }`}
              >
                {chartFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                <span className="hidden sm:inline">{chartFullscreen ? "Exit full" : "Full"}</span>
              </button>
            </div>
          </div>

          {/* Chart Pane */}
          <div className="flex-1 min-h-[240px] relative">
            <CandlestickChart
              candles={chartCandles}
              symbolDisplay={spec.displayName}
              timeframeLabel={TIMEFRAME_LABEL[activeRun?.timeframe ?? timeframe]}
              priceBasis={activeRun?.frozenRules.priceBasis ?? rules?.priceBasis ?? "bid"}
              displayDecimals={spec.displayDecimals}
              displayTimezone={displayTimezone}
              trades={showingRunCandles ? activeRun!.trades : []}
              selectedTrade={selectedTrade}
              overlays={overlays}
              indicators={indicators}
              onToggleIndicator={toggleIndicator}
              isPartialData={Boolean(activeRun?.isPartialData)}
              isSynthetic={selectedSourceType === "synthetic_demo"}
              isLiveBybit={selectedSourceType === "bybit_live"}
              liveBid={liveBid}
              liveAsk={liveAsk}
              loadingLive={loadingLive}
              fitSignal={fitSignal}
              resizeSignal={chartFullscreen}
              onSelectTrade={handleSelectTrade}
            />

            {/* Floating Manual Trade Inspector bar in Full Chart mode */}
            {chartFullscreen && activeRun && activeRun.trades.length > 0 && (() => {
              const list = activeRun.trades;
              const curIdx = selectedTrade
                ? list.findIndex((t) => t.tradeSeq === selectedTrade.tradeSeq)
                : -1;
              const t = selectedTrade;
              const netNum = t ? Number(t.netPnlUsd) : 0;
              return (
                <div
                  role="region"
                  aria-label="Manual trade inspector"
                  className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 max-w-[96vw] flex items-center gap-2 rounded-xl border border-[var(--td-border-strong)] bg-[rgba(15,24,33,0.95)] backdrop-blur px-3 py-2 shadow-2xl"
                >
                  <button
                    type="button"
                    onClick={() => stepTrade(-1)}
                    disabled={curIdx === 0}
                    aria-label="Previous trade"
                    className="h-7 px-2 rounded-lg border border-[var(--td-border-strong)] bg-[var(--td-bg)] hover:border-[var(--td-cyan)] text-[12px] text-[var(--td-text)] disabled:opacity-35 inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <ChevronLeft size={14} /> Prev
                  </button>

                  {t ? (
                    <div className="flex items-center gap-3 px-2 font-mono-price text-[11.5px] whitespace-nowrap overflow-x-auto">
                      <span className="text-[var(--td-cyan)] font-semibold">
                        #{String(t.tradeSeq).padStart(2, "0")} / {list.length}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-sans text-[10px] font-semibold uppercase ${
                          t.side === "long"
                            ? "bg-[var(--td-mint-dim)] text-[var(--td-mint)]"
                            : "bg-[var(--td-coral-dim)] text-[var(--td-coral)]"
                        }`}
                      >
                        {t.side}
                      </span>
                      <span className="text-[var(--td-text-muted)]">
                        {formatShortDateTime(t.entryUtc, displayTimezone)}
                      </span>
                      <span className="text-[var(--td-text)]">
                        IN {formatPrice(t.entryPrice, spec.displayDecimals)}
                      </span>
                      <span className="text-[var(--td-coral)]">
                        SL {formatPrice(t.stopLoss, spec.displayDecimals)}
                      </span>
                      <span className="text-[var(--td-mint)]">
                        TP {formatPrice(t.takeProfit, spec.displayDecimals)}
                      </span>
                      <span className="text-[var(--td-text-muted)] hidden md:inline">
                        {formatDuration(t.holdingSeconds)}
                      </span>
                      <span
                        className={`font-semibold ${
                          netNum >= 0 ? "text-[var(--td-mint)]" : "text-[var(--td-coral)]"
                        }`}
                      >
                        {formatMoney(t.netPnlUsd, { signed: true })} ({formatR(t.realizedR)})
                      </span>
                    </div>
                  ) : (
                    <span className="px-2 text-[12px] text-[var(--td-text-muted)] whitespace-nowrap">
                      {list.length} trade{list.length === 1 ? "" : "s"} · click Prev/Next or arrow keys to inspect
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => stepTrade(1)}
                    disabled={curIdx === list.length - 1}
                    aria-label="Next trade"
                    className="h-7 px-2 rounded-lg border border-[var(--td-border-strong)] bg-[var(--td-bg)] hover:border-[var(--td-cyan)] text-[12px] text-[var(--td-text)] disabled:opacity-35 inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    Next <ChevronRight size={14} />
                  </button>

                  {selectedTrade && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTrade(null);
                        setFitSignal((n) => n + 1);
                      }}
                      className="h-7 px-2.5 rounded-lg border border-[var(--td-border)] hover:border-[var(--td-cyan)] text-[11.5px] text-[var(--td-text-muted)] hover:text-[var(--td-text)] cursor-pointer bg-transparent shrink-0"
                    >
                      All
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setChartFullscreen(false)}
                    className="h-7 px-2.5 rounded-lg bg-[var(--td-cyan)] text-[var(--td-cyan-ink)] text-[11.5px] font-semibold cursor-pointer border-0 shrink-0"
                  >
                    Done
                  </button>
                </div>
              );
            })()}
          </div>

          {!chartFullscreen && (
            <>
              <div
                onMouseDown={startBottomResize}
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize results panel"
                className="h-[5px] shrink-0 cursor-row-resize bg-transparent hover:bg-[var(--td-cyan)]/40 transition-colors border-t border-[var(--td-border)]"
              />

              <div style={{ height: bottomHeight }} className="shrink-0 min-h-[180px]">
                <ResultsPanel
                  run={activeRun}
                  displayDecimals={spec.displayDecimals}
                  displayTimezone={displayTimezone}
                  selectedTradeSeq={selectedTrade?.tradeSeq ?? null}
                  onSelectTrade={handleSelectTrade}
                  activeTab={activeTab}
                  onTabChange={setActiveTab}
                />
              </div>
            </>
          )}
        </div>

        {!chartFullscreen && (
          <div
            onMouseDown={startRightResize}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize Strategy Studio"
            className="hidden lg:block w-[4px] shrink-0 cursor-col-resize bg-transparent hover:bg-[var(--td-cyan)]/40 transition-colors"
          />
        )}

        {isDesktop && !chartFullscreen && (
          <div style={{ width: rightWidth }} className="shrink-0 h-full overflow-hidden">
            {rightRailContent}
          </div>
        )}

        {!isDesktop && !chartFullscreen && mobileDrawerOpen && (
          <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
            <div className="w-[min(92vw,400px)] h-full shadow-2xl">
              {rightRailContent}
            </div>
          </div>
        )}
      </div>

      {manualEditorOpen && (
        <ManualRuleEditor
          initialRules={rules}
          onSave={handleSaveManualRules}
          onClose={() => setManualEditorOpen(false)}
        />
      )}
    </div>
  );
}
