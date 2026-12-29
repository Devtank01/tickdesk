"use client";

import React, { useEffect, useRef } from "react";
import * as echarts from "echarts";
import type { DisplayTimezone, EquityPoint } from "@/lib/domain/types";
import { formatMoney } from "@/lib/domain/decimal";

interface EquityCurveChartProps {
  points: EquityPoint[];
  startingBalance: number;
  closingBalance: number;
  displayTimezone: DisplayTimezone;
  mode?: "equity" | "drawdown";
  onClickTrade?: (tradeSeq: number) => void;
}

export function EquityCurveChart({
  points,
  startingBalance,
  closingBalance,
  displayTimezone,
  mode = "equity",
  onClickTrade,
}: EquityCurveChartProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    if (!chartRef.current) {
      chartRef.current = echarts.init(ref.current, undefined, { renderer: "canvas" });
    }
    const ro = new ResizeObserver(() => chartRef.current?.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    return () => {
      chartRef.current?.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (points.length === 0) {
      chart.clear();
      return;
    }

    const fmtDate = new Intl.DateTimeFormat("en-GB", {
      timeZone: displayTimezone,
      day: "2-digit",
      month: "short",
    });
    const labels = points.map((p) => fmtDate.format(new Date(p.ts)));

    if (mode === "drawdown") {
      chart.setOption(
        {
          backgroundColor: "transparent",
          animation: false,
          grid: { left: 10, right: 64, top: 10, bottom: 24 },
          tooltip: {
            trigger: "axis",
            backgroundColor: "rgba(15, 24, 33, 0.95)",
            borderColor: "#2a3d4f",
            textStyle: { color: "#eef3f7", fontSize: 11.5, fontFamily: "DM Mono, monospace" },
          },
          xAxis: {
            type: "category",
            data: labels,
            axisLine: { lineStyle: { color: "#1e2d3b" } },
            axisTick: { show: false },
            axisLabel: { color: "#7e95a8", fontSize: 10.5 },
          },
          yAxis: {
            type: "value",
            position: "right",
            axisLine: { show: false },
            axisLabel: {
              color: "#7e95a8",
              fontSize: 10.5,
              fontFamily: "DM Mono, monospace",
              formatter: (v: number) => `${v.toFixed(1)}%`,
            },
            splitLine: { lineStyle: { color: "#16232f" } },
          },
          series: [
            {
              name: "Drawdown %",
              type: "line",
              data: points.map((p) => p.drawdownPct),
              showSymbol: false,
              lineStyle: { color: "#f0656d", width: 1.5 },
              areaStyle: {
                color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                  { offset: 0, color: "rgba(240,101,109,0.28)" },
                  { offset: 1, color: "rgba(240,101,109,0.03)" },
                ]),
              },
            },
          ],
        },
        true
      );
      return;
    }

    const values = points.flatMap((p) => [p.equity, p.balance]);
    const minV = Math.min(startingBalance, ...values);
    const maxV = Math.max(startingBalance, ...values);
    const pad = Math.max((maxV - minV) * 0.16, 0.25);

    chart.setOption(
      {
        backgroundColor: "transparent",
        animation: false,
        grid: { left: 12, right: 68, top: 10, bottom: 24 },
        tooltip: {
          trigger: "axis",
          backgroundColor: "rgba(15, 24, 33, 0.95)",
          borderColor: "#2a3d4f",
          textStyle: { color: "#eef3f7", fontSize: 11.5, fontFamily: "DM Mono, monospace" },
          formatter: (params: unknown) => {
            const arr = Array.isArray(params) ? params : [];
            const first = arr[0] as { dataIndex?: number } | undefined;
            const p = first?.dataIndex !== undefined ? points[first.dataIndex] : undefined;
            if (!p) return "";
            const tradeTag = p.tradeSeq ? ` · Trade #${String(p.tradeSeq).padStart(2, "0")}` : "";
            return `${new Date(p.ts).toISOString().slice(0, 16).replace("T", " ")} UTC${tradeTag}<br/>Equity: <b>${formatMoney(p.equity)}</b><br/>Balance: <b>${formatMoney(p.balance)}</b>`;
          },
        },
        xAxis: {
          type: "category",
          data: labels,
          boundaryGap: false,
          axisLine: { lineStyle: { color: "#1e2d3b" } },
          axisTick: { show: false },
          axisLabel: {
            color: "#7e95a8",
            fontSize: 10.5,
            margin: 8,
            hideOverlap: true,
            interval: Math.max(0, Math.floor(labels.length / 8) - 1),
          },
        },
        yAxis: {
          type: "value",
          position: "right",
          min: Number((minV - pad).toFixed(2)),
          max: Number((maxV + pad).toFixed(2)),
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: {
            color: "#7e95a8",
            fontSize: 10.5,
            fontFamily: "DM Mono, monospace",
            formatter: (v: number) => `$${v.toFixed(2)}`,
          },
          splitLine: { lineStyle: { color: "#16232f", width: 1 } },
        },
        series: [
          {
            name: "Equity",
            type: "line",
            data: points.map((p) => p.equity),
            showSymbol: false,
            smooth: false,
            lineStyle: { color: "#52dcf0", width: 1.9 },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: "rgba(82, 220, 240, 0.22)" },
                { offset: 1, color: "rgba(82, 220, 240, 0.01)" },
              ]),
            },
          },
          {
            name: "Balance",
            type: "line",
            step: "end",
            data: points.map((p) => p.balance),
            showSymbol: true,
            symbol: "circle",
            symbolSize: (_val: unknown, params: { dataIndex: number }) =>
              points[params.dataIndex]?.tradeSeq ? 5 : 0,
            itemStyle: { color: "#52dcf0" },
            lineStyle: { color: "#9c8cf0", width: 1.25, type: "dashed" },
          },
        ],
      },
      true
    );

    chart.off("click");
    chart.on("click", (params: { dataIndex?: number }) => {
      if (typeof params.dataIndex === "number") {
        const pt = points[params.dataIndex];
        if (pt?.tradeSeq && onClickTrade) onClickTrade(pt.tradeSeq);
      }
    });
  }, [points, startingBalance, closingBalance, displayTimezone, mode, onClickTrade]);

  if (points.length === 0) {
    return (
      <div className="h-[115px] flex items-center justify-center text-[12px] text-[var(--td-text-dim)]">
        Run a strategy to plot real equity and closed balance.
      </div>
    );
  }

  return <div ref={ref} className="h-full w-full min-h-[120px]" aria-label="Equity and balance curve" />;
}
