"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import { Eye, EyeOff } from "lucide-react";
import type { Candle, DisplayTimezone, TradeRecord } from "@/lib/domain/types";
import { formatAxisTime, getLocalParts } from "@/lib/domain/time";
import { formatMoney, formatPrice } from "@/lib/domain/decimal";

export interface OverlayVisibility {
  entriesExits: boolean;
  levels: boolean;
  fvgZones: boolean;
  sweepMarkers: boolean;
  ema: boolean;
  sessions: boolean;
}

export interface IndicatorConfig {
  enabled: boolean;
  period: number;
}

export interface IndicatorSettings {
  emaFast: IndicatorConfig;
  emaSlow: IndicatorConfig;
  sma: IndicatorConfig;
  trendEma: IndicatorConfig;
  rsi: IndicatorConfig;
}

export const DEFAULT_INDICATOR_SETTINGS: IndicatorSettings = {
  emaFast: { enabled: false, period: 9 },
  emaSlow: { enabled: false, period: 21 },
  sma: { enabled: false, period: 50 },
  trendEma: { enabled: false, period: 200 },
  rsi: { enabled: false, period: 14 },
};

interface CandlestickChartProps {
  candles: Candle[];
  symbolDisplay: string;
  timeframeLabel: string;
  priceBasis: string;
  displayDecimals: number;
  displayTimezone: DisplayTimezone;
  trades: TradeRecord[];
  selectedTrade: TradeRecord | null;
  overlays: OverlayVisibility;
  indicators?: IndicatorSettings;
  onToggleIndicator?: (key: keyof IndicatorSettings) => void;
  isPartialData?: boolean;
  isSynthetic?: boolean;
  isLiveBybit?: boolean;
  liveBid?: number | null;
  liveAsk?: number | null;
  loadingLive?: boolean;
  fitSignal?: number;
  resizeSignal?: boolean;
  onSelectTrade?: (trade: TradeRecord) => void;
}

function calcEmaSeries(closes: number[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  let prev: number | null = null;
  const k = 2 / (period + 1);
  for (let i = 0; i < closes.length; i++) {
    const c = closes[i]!;
    prev = prev === null ? c : prev + k * (c - prev);
    out.push(i + 1 >= period ? Number(prev.toFixed(4)) : null);
  }
  return out;
}

function calcSmaSeries(closes: number[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i]!;
    if (i >= period) sum -= closes[i - period]!;
    out.push(i + 1 >= period ? Number((sum / period).toFixed(4)) : null);
  }
  return out;
}

function calcRsiSeries(closes: number[], period: number): (number | null)[] {
  const out: (number | null)[] = closes.map(() => null);
  if (closes.length <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i]! - closes[i - 1]!;
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i]! - closes[i - 1]!;
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
  }
  return out;
}

export function CandlestickChart({
  candles,
  symbolDisplay,
  timeframeLabel,
  priceBasis,
  displayDecimals,
  displayTimezone,
  trades,
  selectedTrade,
  overlays,
  indicators = DEFAULT_INDICATOR_SETTINGS,
  onToggleIndicator,
  isPartialData = false,
  isSynthetic = false,
  isLiveBybit = false,
  liveBid = null,
  liveAsk = null,
  loadingLive = false,
  fitSignal = 0,
  resizeSignal = false,
  onSelectTrade,
}: CandlestickChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const [hoverBar, setHoverBar] = useState<Candle | null>(null);

  // Sensible display-only aggregation when very large candle counts exist (NEVER alters trade math!)
  const visibleCandles = useMemo(() => {
    if (candles.length <= 2200) return candles;
    // Focus around selected trade if one is active
    if (selectedTrade) {
      const targetTs = Date.parse(selectedTrade.entryUtc);
      const idx = candles.findIndex((c) => c.openTime >= targetTs);
      const center = idx >= 0 ? idx : Math.floor(candles.length / 2);
      const start = Math.max(0, center - 450);
      const end = Math.min(candles.length, center + 450);
      return candles.slice(start, end);
    }
    return candles.slice(-2000);
  }, [candles, selectedTrade]);

  const activeBar = hoverBar ?? visibleCandles.at(-1) ?? null;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (!chartRef.current) {
      chartRef.current = echarts.init(el, undefined, {
        renderer: "canvas",
      });
    }
    const chart = chartRef.current;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    const id = requestAnimationFrame(() => chartRef.current?.resize());
    const t = setTimeout(() => chartRef.current?.resize(), 120);
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(t);
    };
  }, [resizeSignal]);

  useEffect(() => {
    return () => {
      chartRef.current?.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!chartRef.current && containerRef.current) {
      chartRef.current = echarts.init(containerRef.current, undefined, {
        renderer: "canvas",
      });
    }
    const chart = chartRef.current;
    if (!chart) return;
    chart.resize();

    if (visibleCandles.length === 0) {
      chart.clear();
      return;
    }

    const categories = visibleCandles.map((c) =>
      formatAxisTime(c.openTime, displayTimezone, false)
    );
    const ohlcData = visibleCandles.map((c) => [c.open, c.close, c.low, c.high]);
    const closes = visibleCandles.map((c) => c.close);

    // Find candle index helper
    const findIdx = (tsMs: number): number => {
      let lo = 0;
      let hi = visibleCandles.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (visibleCandles[mid]!.closeTime <= tsMs) lo = mid + 1;
        else hi = mid;
      }
      return Math.max(0, Math.min(visibleCandles.length - 1, lo));
    };

    const focusTrade = selectedTrade ?? null;

    // Default zoom window: show ~65 candles around selected trade, or last ~75 candles
    let startPct = 0;
    let endPct = 100;
    if (visibleCandles.length > 70) {
      if (focusTrade) {
        const entryIdx = findIdx(Date.parse(focusTrade.entryUtc));
        const exitIdx = focusTrade.exitUtc
          ? findIdx(Date.parse(focusTrade.exitUtc))
          : Math.min(visibleCandles.length - 1, entryIdx + 8);
        const left = Math.max(0, entryIdx - 38);
        const right = Math.min(visibleCandles.length - 1, Math.max(entryIdx + 24, exitIdx + 16));
        startPct = (left / visibleCandles.length) * 100;
        endPct = ((right + 1) / visibleCandles.length) * 100;
      } else if (trades.length > 0) {
        const latest = trades[trades.length - 1]!;
        const entryIdx = findIdx(Date.parse(latest.entryUtc));
        const exitIdx = latest.exitUtc
          ? findIdx(Date.parse(latest.exitUtc))
          : Math.min(visibleCandles.length - 1, entryIdx + 8);
        const left = Math.max(0, entryIdx - 38);
        const right = Math.min(visibleCandles.length - 1, Math.max(entryIdx + 24, exitIdx + 16));
        startPct = (left / visibleCandles.length) * 100;
        endPct = ((right + 1) / visibleCandles.length) * 100;
      } else {
        const win = Math.min(90, visibleCandles.length);
        startPct = ((visibleCandles.length - win) / visibleCandles.length) * 100;
        endPct = 100;
      }
    }
    if (fitSignal > 0) {
      // Pressing Fit cycles nicely back to full visible slice
      startPct = 0;
      endPct = 100;
    }

    // Build overlays matching TickDesk-UI.pdf precisely!
    const markLines: unknown[] = [];
    const markPoints: unknown[] = [];
    const markAreas: unknown[] = [];

    if (overlays.sessions) {
      let inOverlap = false;
      let segStart = 0;
      for (let i = 0; i < visibleCandles.length; i++) {
        const ldnH = getLocalParts(visibleCandles[i]!.openTime, "Europe/London").hour;
        const nyH = getLocalParts(visibleCandles[i]!.openTime, "America/New_York").hour;
        const overlap = ldnH >= 8 && ldnH < 16 && nyH >= 8 && nyH < 17;
        if (overlap && !inOverlap) {
          inOverlap = true;
          segStart = i;
        } else if ((!overlap || i === visibleCandles.length - 1) && inOverlap) {
          inOverlap = false;
          markAreas.push([
            {
              xAxis: segStart,
              itemStyle: { color: "rgba(82, 220, 240, 0.035)" },
            },
            { xAxis: i },
          ]);
        }
      }
    }

    // Draw markers for visible trades (focused trade gets full SL/TP/IN/FVG/Sweep anatomy!)
    const tradesToDraw = focusTrade ? [focusTrade] : trades.slice(-20);

    for (const t of tradesToDraw) {
      const entryIdx = findIdx(Date.parse(t.entryUtc));
      const exitIdx = t.exitUtc ? findIdx(Date.parse(t.exitUtc)) : entryIdx;
      const entryP = Number(t.entryPrice);
      const slP = Number(t.stopLoss);
      const tpP = Number(t.takeProfit);
      const isLong = t.side === "long";
      const netNum = Number(t.netPnlUsd);

      if (overlays.entriesExits) {
        markPoints.push({
          name: `trade-${t.tradeSeq}`,
          coord: [entryIdx, entryP],
          value: `${isLong ? "BUY" : "SELL"} ${String(t.tradeSeq).padStart(2, "0")}`,
          symbol: "roundRect",
          symbolSize: [64, 22],
          symbolOffset: [0, isLong ? 22 : -22],
          itemStyle: {
            color: isLong ? "#52dcf0" : "#f0656d",
            borderRadius: 5,
          },
          label: {
            show: true,
            color: "#06151c",
            fontWeight: 700,
            fontSize: 10.5,
            fontFamily: "DM Mono, monospace",
            formatter: () => `${isLong ? "BUY" : "SELL"} ${String(t.tradeSeq).padStart(2, "0")}`,
          },
        });

        if (t.status === "closed" && t.exitPrice !== null) {
          const isWin = netNum >= 0;
          const lbl =
            t.exitReason === "Take profit"
              ? `TP ${formatMoney(netNum, { signed: true })}`
              : t.exitReason === "Stop loss"
                ? `SL ${formatMoney(netNum, { signed: true })}`
                : formatMoney(netNum, { signed: true });
          markPoints.push({
            name: `trade-exit-${t.tradeSeq}`,
            coord: [exitIdx, Number(t.exitPrice)],
            value: lbl,
            symbol: "roundRect",
            symbolSize: [78, 22],
            symbolOffset: [0, isWin ? -26 : 26],
            itemStyle: {
              color: isWin ? "#32d6a4" : "#f0656d",
              borderRadius: 5,
            },
            label: {
              show: true,
              color: "#06151c",
              fontWeight: 700,
              fontSize: 10.5,
              fontFamily: "DM Mono, monospace",
              formatter: () => lbl,
            },
          });
        }
      }

      if (focusTrade && t.tradeSeq === focusTrade.tradeSeq) {
        if (overlays.levels) {
          // Horizontal TP, IN, SL dashed lines with right-side price pill tags
          const lineEndIdx = Math.min(visibleCandles.length - 1, Math.max(exitIdx + 18, entryIdx + 20));
          const addLevelLine = (price: number, tag: string, color: string, bg: string) => {
            markLines.push([
              {
                coord: [entryIdx, price],
                lineStyle: { color, type: "dashed", width: 1.2 },
                label: {
                  show: true,
                  position: "insideEndTop",
                  formatter: `${tag}   ${formatPrice(price, displayDecimals)}`,
                  backgroundColor: bg,
                  color,
                  borderRadius: 4,
                  padding: [2, 7],
                  fontSize: 10.5,
                  fontFamily: "DM Mono, monospace",
                },
              },
              { coord: [lineEndIdx, price] },
            ]);
          };
          addLevelLine(tpP, "TP", "#32d6a4", "#0f3028");
          addLevelLine(entryP, "IN", "#52dcf0", "#10323c");
          addLevelLine(slP, "SL", "#f0656d", "#361a20");
        }

        if (overlays.sweepMarkers && t.overlay.priorLevel) {
          const p = t.overlay.priorLevel;
          const sIdx = findIdx(p.startTime);
          const eIdx = findIdx(p.endTime);
          markLines.push([
            {
              coord: [sIdx, p.price],
              lineStyle: { color: "#eec268", type: "dashed", width: 1.2 },
              label: {
                show: true,
                position: "middle",
                formatter: p.label,
                color: "#eec268",
                fontSize: 10.5,
              },
            },
            { coord: [Math.max(eIdx, sIdx + 1), p.price] },
          ]);
        }

        if (overlays.sweepMarkers && t.overlay.sweepPoint) {
          const sp = t.overlay.sweepPoint;
          const idx = findIdx(sp.time);
          markPoints.push({
            coord: [idx, sp.price],
            symbol: "pin",
            symbolSize: 8,
            symbolOffset: [0, 8],
            itemStyle: { color: "#eec268" },
            label: {
              show: true,
              position: "bottom",
              offset: [0, 14],
              formatter: "Sweep",
              color: "#eec268",
              fontSize: 10.5,
            },
          });
        }

        if (overlays.fvgZones && t.overlay.fvgZone) {
          const z = t.overlay.fvgZone;
          const sIdx = findIdx(z.startTime);
          const eIdx = Math.max(findIdx(z.endTime), sIdx + 2);
          markAreas.push([
            {
              coord: [sIdx, z.low],
              itemStyle: {
                color: "rgba(82, 220, 240, 0.14)",
                borderColor: "rgba(82, 220, 240, 0.38)",
                borderWidth: 1,
              },
              label: {
                show: true,
                position: "top",
                formatter: z.label,
                color: "#52dcf0",
                fontSize: 10.5,
                distance: 6,
              },
            },
            { coord: [eIdx, z.high] },
          ]);
        }
      }
    }

    const lastClose = visibleCandles.at(-1)!.close;
    const minP = Math.min(...visibleCandles.map((c) => c.low));
    const maxP = Math.max(...visibleCandles.map((c) => c.high));
    const closeAvoidBand = Math.max((maxP - minP) * 0.045, 0.08);
    const series: echarts.SeriesOption[] = [
      {
        name: symbolDisplay,
        type: "candlestick",
        data: ohlcData,
        barMaxWidth: 11,
        itemStyle: {
          color: "#32d6a4",
          color0: "#f0656d",
          borderColor: "#32d6a4",
          borderColor0: "#f0656d",
        },
        markPoint: {
          animation: false,
          data: markPoints as never,
        },
        markLine: {
          symbol: ["none", "none"],
          silent: true,
          animation: false,
          data: [
            ...(markLines as never[]),
            {
              yAxis: lastClose,
              lineStyle: { color: "#32d6a4", type: "dotted", width: 1, opacity: 0.55 },
              label: {
                show: true,
                position: "end",
                formatter: formatPrice(lastClose, displayDecimals),
                backgroundColor: "#32d6a4",
                color: "#06151c",
                fontWeight: 700,
                padding: [3, 8],
                borderRadius: 3,
                borderColor: "#0b1218",
                borderWidth: 2,
                fontSize: 10.5,
                fontFamily: "DM Mono, monospace",
              },
            },
          ],
        },
        markArea: {
          silent: true,
          animation: false,
          data: markAreas as never,
        },
      },
    ];

    const showEmaFast = indicators.emaFast.enabled || overlays.ema;
    const showEmaSlow = indicators.emaSlow.enabled || overlays.ema;
    const showSma = indicators.sma.enabled;
    const showTrendEma = indicators.trendEma.enabled;
    const showRsi = indicators.rsi.enabled;

    if (showEmaFast) {
      series.push({
        name: `EMA ${indicators.emaFast.period}`,
        type: "line",
        data: calcEmaSeries(closes, indicators.emaFast.period),
        showSymbol: false,
        lineStyle: { color: "#52dcf0", width: 1.35, opacity: 0.92 },
      });
    }
    if (showEmaSlow) {
      series.push({
        name: `EMA ${indicators.emaSlow.period}`,
        type: "line",
        data: calcEmaSeries(closes, indicators.emaSlow.period),
        showSymbol: false,
        lineStyle: { color: "#eec268", width: 1.35, opacity: 0.9 },
      });
    }
    if (showSma) {
      series.push({
        name: `SMA ${indicators.sma.period}`,
        type: "line",
        data: calcSmaSeries(closes, indicators.sma.period),
        showSymbol: false,
        lineStyle: { color: "#f472b6", width: 1.3, opacity: 0.88 },
      });
    }
    if (showTrendEma) {
      series.push({
        name: `EMA ${indicators.trendEma.period}`,
        type: "line",
        data: calcEmaSeries(closes, indicators.trendEma.period),
        showSymbol: false,
        lineStyle: { color: "#a78bfa", width: 1.6, opacity: 0.9 },
      });
    }
    if (showRsi) {
      series.push({
        name: `RSI ${indicators.rsi.period}`,
        type: "line",
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: calcRsiSeries(closes, indicators.rsi.period),
        showSymbol: false,
        lineStyle: { color: "#a78bfa", width: 1.4 },
        markLine: {
          symbol: ["none", "none"],
          silent: true,
          animation: false,
          label: { show: false },
          lineStyle: { color: "#334759", type: "dashed", width: 1 },
          data: [{ yAxis: 70 }, { yAxis: 30 }],
        },
      });
    }

    const mainBottom = resizeSignal ? (showRsi ? "33%" : 66) : showRsi ? "32%" : 30;
    const grids = showRsi
      ? [
          { left: 14, right: 84, top: 44, bottom: mainBottom },
          { left: 14, right: 84, top: "77%", bottom: resizeSignal ? 64 : 26 },
        ]
      : [{ left: 14, right: 84, top: 44, bottom: mainBottom }];

    const xAxes = showRsi
      ? [
          {
            type: "category",
            gridIndex: 0,
            data: categories,
            boundaryGap: true,
            axisLine: { lineStyle: { color: "#1e2d3b" } },
            axisTick: { show: false },
            axisLabel: { show: false },
            splitLine: { show: false },
          },
          {
            type: "category",
            gridIndex: 1,
            data: categories,
            boundaryGap: true,
            axisLine: { lineStyle: { color: "#1e2d3b" } },
            axisTick: { show: false },
            axisLabel: {
              color: "#7e95a8",
              fontSize: 10,
              fontFamily: "DM Mono, monospace",
              margin: 6,
            },
            splitLine: { show: false },
          },
        ]
      : [
          {
            type: "category",
            data: categories,
            boundaryGap: true,
            axisLine: { lineStyle: { color: "#1e2d3b" } },
            axisTick: { show: false },
            axisLabel: {
              color: "#7e95a8",
              fontSize: 10.5,
              fontFamily: "DM Mono, monospace",
              margin: 10,
            },
            splitLine: { show: false },
          },
        ];

    const yAxes = showRsi
      ? [
          {
            scale: true,
            gridIndex: 0,
            position: "right",
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: {
              color: "#7e95a8",
              fontSize: 10.5,
              fontFamily: "DM Mono, monospace",
              formatter: (v: number) =>
                Math.abs(v - lastClose) < closeAvoidBand ? "" : formatPrice(v, displayDecimals),
            },
            splitLine: { lineStyle: { color: "#16232f", width: 1 } },
          },
          {
            gridIndex: 1,
            position: "right",
            min: 0,
            max: 100,
            interval: 50,
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: {
              color: "#7e95a8",
              fontSize: 9.5,
              fontFamily: "DM Mono, monospace",
            },
            splitLine: { lineStyle: { color: "#16232f", width: 1 } },
          },
        ]
      : [
          {
            scale: true,
            position: "right",
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: {
              color: "#7e95a8",
              fontSize: 10.5,
              fontFamily: "DM Mono, monospace",
              formatter: (v: number) =>
                Math.abs(v - lastClose) < closeAvoidBand ? "" : formatPrice(v, displayDecimals),
            },
            splitLine: { lineStyle: { color: "#16232f", width: 1 } },
          },
        ];

    chart.setOption(
      {
        backgroundColor: "transparent",
        animation: false,
        grid: grids,
        tooltip: {
          trigger: "axis",
          axisPointer: {
            type: "cross",
            lineStyle: { color: "#3a5064", type: "dashed", width: 1 },
            crossStyle: { color: "#3a5064", type: "dashed", width: 1 },
            label: {
              backgroundColor: "#1a2b3b",
              color: "#eef3f7",
              fontFamily: "DM Mono, monospace",
              fontSize: 10.5,
            },
          },
          backgroundColor: "rgba(15, 24, 33, 0.94)",
          borderColor: "#2a3d4f",
          borderWidth: 1,
          textStyle: { color: "#eef3f7", fontSize: 11.5, fontFamily: "DM Mono, monospace" },
          formatter: (params: unknown) => {
            const arr = Array.isArray(params) ? params : [];
            const first = arr[0] as { dataIndex?: number } | undefined;
            if (first?.dataIndex === undefined) return "";
            const b = visibleCandles[first.dataIndex];
            if (!b) return "";
            return [
              `<div style="color:#8aa0b2;margin-bottom:4px">${new Date(b.openTime).toISOString().slice(0, 16).replace("T", " ")} UTC</div>`,
              `O <b>${formatPrice(b.open, displayDecimals)}</b>  H <b>${formatPrice(b.high, displayDecimals)}</b>`,
              `L <b>${formatPrice(b.low, displayDecimals)}</b>  C <b>${formatPrice(b.close, displayDecimals)}</b>`,
            ].join("<br/>");
          },
        },
        xAxis: xAxes,
        yAxis: yAxes,
        dataZoom: [
          {
            type: "inside",
            xAxisIndex: showRsi ? [0, 1] : [0],
            start: startPct,
            end: endPct,
            zoomOnMouseWheel: true,
            moveOnMouseMove: true,
          },
        ],
        series,
      },
      true
    );

    chart.off("mouseover");
    chart.on("mouseover", (params: { dataIndex?: number }) => {
      if (typeof params.dataIndex === "number" && visibleCandles[params.dataIndex]) {
        setHoverBar(visibleCandles[params.dataIndex]!);
      }
    });
    chart.off("click");
    chart.on("click", (params: { componentType?: string; name?: string }) => {
      if (params.componentType === "markPoint" && params.name?.startsWith("trade-")) {
        const num = Number(params.name.replace("trade-exit-", "").replace("trade-", ""));
        const match = trades.find((t) => t.tradeSeq === num);
        if (match && onSelectTrade) onSelectTrade(match);
      }
    });
  }, [
    visibleCandles,
    symbolDisplay,
    displayDecimals,
    displayTimezone,
    trades,
    selectedTrade,
    overlays,
    indicators,
    fitSignal,
    resizeSignal,
    onSelectTrade,
  ]);

  const barDateLabel = activeBar
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: displayTimezone,
        day: "2-digit",
        month: "short",
      })
        .format(new Date(activeBar.openTime))
        .toUpperCase()
    : "";

  return (
    <div className="relative h-full w-full bg-[var(--td-bg)] select-none overflow-hidden">
      {/* Floating top chart readout bar matching TickDesk-UI.pdf */}
      <div className="absolute top-2.5 left-3.5 right-3.5 flex items-center justify-between gap-2 z-10 pointer-events-none">
        <div className="flex items-center gap-3 flex-wrap min-w-0">
          <span className="text-[13.5px] font-semibold text-[var(--td-text)]">
            {symbolDisplay}
          </span>
          <span className="text-[12px] text-[var(--td-text-muted)]">
            · {timeframeLabel} {priceBasis}
          </span>
          {barDateLabel && (
            <span className="font-mono-price text-[11px] text-[var(--td-text-muted)] tracking-[0.04em]">
              {barDateLabel}
            </span>
          )}
          {activeBar && (
            <div className="hidden sm:flex items-center gap-2.5 font-mono-price text-[11.5px]">
              <span className="text-[var(--td-text-dim)]">
                O <span className="text-[var(--td-text)]">{formatPrice(activeBar.open, displayDecimals)}</span>
              </span>
              <span className="text-[var(--td-text-dim)]">
                H <span className="text-[var(--td-text)]">{formatPrice(activeBar.high, displayDecimals)}</span>
              </span>
              <span className="text-[var(--td-text-dim)]">
                L <span className="text-[var(--td-text)]">{formatPrice(activeBar.low, displayDecimals)}</span>
              </span>
              <span className="text-[var(--td-text-dim)]">
                C{" "}
                <span
                  className={
                    activeBar.close >= activeBar.open
                      ? "text-[var(--td-mint)]"
                      : "text-[var(--td-coral)]"
                  }
                >
                  {formatPrice(activeBar.close, displayDecimals)}
                </span>
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isPartialData && (
            <span className="rounded border border-[var(--td-amber-border)] bg-[var(--td-amber-dim)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--td-amber)]">
              Partial data
            </span>
          )}
          {selectedTrade && (
            <span
              className={`rounded-md border px-2.5 py-0.5 font-mono-price text-[10.5px] font-semibold uppercase tracking-[0.05em] ${
                selectedTrade.side === "long"
                  ? "bg-[var(--td-mint-dim)] border-[#1f6250] text-[var(--td-mint)]"
                  : "bg-[var(--td-coral-dim)] border-[#6e2d38] text-[var(--td-coral)]"
              }`}
            >
              Trade {String(selectedTrade.tradeSeq).padStart(2, "0")} / {selectedTrade.side}
            </span>
          )}
        </div>
      </div>

      {/* TradingView-style active indicator pills with Eye on/off toggle */}
      {onToggleIndicator && visibleCandles.length > 0 && (
        <div className="absolute top-9 left-3.5 z-10 flex items-center gap-1.5 flex-wrap">
          {(
            [
              ["emaFast", `EMA ${indicators.emaFast.period}`, "#52dcf0"],
              ["emaSlow", `EMA ${indicators.emaSlow.period}`, "#eec268"],
              ["sma", `SMA ${indicators.sma.period}`, "#f472b6"],
              ["trendEma", `EMA ${indicators.trendEma.period}`, "#a78bfa"],
              ["rsi", `RSI ${indicators.rsi.period}`, "#a78bfa"],
            ] as const
          )
            .filter(([k]) => indicators[k].enabled)
            .map(([k, lbl, color]) => (
              <button
                key={k}
                type="button"
                onClick={() => onToggleIndicator(k)}
                title={`Hide ${lbl} (click eye to toggle)`}
                className="inline-flex items-center gap-1.5 rounded bg-[rgba(15,24,33,0.88)] border border-[var(--td-border-strong)] hover:border-[var(--td-cyan)] px-2 py-0.5 font-mono-price text-[10.5px] text-[var(--td-text)] cursor-pointer"
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
                {lbl}
                {indicators[k].enabled ? (
                  <Eye size={11} className="text-[var(--td-text-muted)]" />
                ) : (
                  <EyeOff size={11} className="text-[var(--td-text-dim)]" />
                )}
              </button>
            ))}
        </div>
      )}

      <div
        ref={containerRef}
        className={`h-full w-full ${visibleCandles.length === 0 ? "invisible" : ""}`}
        aria-label={`${symbolDisplay} candlestick chart`}
      />

      {visibleCandles.length === 0 && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6">
          <div className="text-[15px] font-medium text-[var(--td-text)]">
            {loadingLive ? "Loading live Bybit candles…" : "No candles loaded yet"}
          </div>
          <p className="mt-1.5 text-[13px] text-[var(--td-text-muted)] max-w-md">
            {loadingLive
              ? "Connecting to Bybit V5 market data API…"
              : "Pick a live Bybit symbol in the toolbar, or import a CSV dataset on the Data page."}
          </p>
        </div>
      )}

      {isLiveBybit && liveBid !== null && liveAsk !== null && (
        <div className="pointer-events-none absolute top-9 right-[94px] flex items-center gap-2 font-mono-price text-[10px]">
          <span className="inline-flex items-center gap-1 rounded bg-[#0f3028]/90 border border-[#1f6250] px-1.5 py-0.5 text-[var(--td-mint)] font-semibold uppercase tracking-[0.06em]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--td-mint)] animate-pulse" />
            Live Bybit
          </span>
          <span className="text-[var(--td-text-muted)]">
            B {formatPrice(liveBid, displayDecimals)} / A {formatPrice(liveAsk, displayDecimals)}
          </span>
        </div>
      )}

      {isSynthetic && !isLiveBybit && visibleCandles.length > 0 && (
        <div className="pointer-events-none absolute top-9 right-[92px] text-[9.5px] uppercase tracking-[0.08em] text-[var(--td-amber)]/75">
          Synthetic preview · not live market data
        </div>
      )}
    </div>
  );
}
