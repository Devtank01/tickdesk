"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, GitCompare } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import type { RunSummary } from "@/lib/domain/types";
import { formatMoney, formatPercent } from "@/lib/domain/decimal";

export default function RunsPage() {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/runs", { cache: "no-store" });
        if (!res.ok) throw new Error("Unable to load run history. Sign in if required.");
        const data = (await res.json()) as { runs: RunSummary[] };
        setRuns(data.runs ?? []);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load runs.");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const toggleCompare = (id: string) => {
    setCompareIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length >= 2
          ? [prev[1]!, id]
          : [...prev, id]
    );
  };

  const pair =
    compareIds.length === 2
      ? [
          runs.find((r) => r.id === compareIds[0]),
          runs.find((r) => r.id === compareIds[1]),
        ].filter((r): r is RunSummary => Boolean(r))
      : [];

  const mismatchWarnings: string[] = [];
  if (pair.length === 2) {
    const [a, b] = pair as [RunSummary, RunSummary];
    if (a.datasetId !== b.datasetId || a.isSynthetic !== b.isSynthetic) {
      mismatchWarnings.push("Runs use DIFFERENT datasets or data sources.");
    }
    if (a.startDateUtc !== b.startDateUtc || a.endDateUtc !== b.endDateUtc) {
      mismatchWarnings.push("Runs cover DIFFERENT UTC date ranges.");
    }
    if (
      JSON.stringify(a.frozenRules.costs) !== JSON.stringify(b.frozenRules.costs)
    ) {
      mismatchWarnings.push("Runs use DIFFERENT execution cost assumptions.");
    }
    if (a.engineVersion !== b.engineVersion) {
      mismatchWarnings.push("Runs were produced by DIFFERENT engine versions.");
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--td-bg)]">
      <AppHeader badgeLabel="Run History" badgeTone="cyan" />

      <main className="flex-1 max-w-6xl w-full mx-auto px-5 py-7 space-y-6">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--td-text)] m-0">
              Run history &amp; comparison
            </h1>
            <p className="text-[13px] text-[var(--td-text-muted)] mt-1 m-0">
              Select any two completed runs to compare side by side. Changing a draft never relabels an old run.
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--td-cyan)] hover:bg-[#6ae3f4] px-3.5 py-2 text-[12.5px] font-semibold text-[var(--td-cyan-ink)] no-underline"
          >
            New run in Workspace
            <ArrowUpRight size={14} />
          </Link>
        </div>

        {/* Side-by-side comparison */}
        {pair.length === 2 && (
          <section className="rounded-xl border border-[#226274] bg-[var(--td-surface)] p-4 space-y-3">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--td-cyan)]">
              <GitCompare size={16} />
              Side-by-side comparison: Run {String(pair[0]!.runNumber).padStart(3, "0")} vs Run{" "}
              {String(pair[1]!.runNumber).padStart(3, "0")}
            </div>

            {mismatchWarnings.length > 0 && (
              <div className="rounded-lg border border-[var(--td-amber-border)] bg-[var(--td-amber-dim)] p-2.5 text-[12px] text-[var(--td-amber)] flex items-start gap-2">
                <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                <div>{mismatchWarnings.join(" ")}</div>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px] font-mono-price border-collapse">
                <thead>
                  <tr className="text-[var(--td-text-muted)] font-sans border-b border-[var(--td-border)]">
                    <th className="text-left py-2 pr-4">Metric</th>
                    <th className="text-right py-2 px-4">
                      Run {String(pair[0]!.runNumber).padStart(3, "0")} ({pair[0]!.frozenRules.target.rMultiple}R)
                    </th>
                    <th className="text-right py-2 pl-4">
                      Run {String(pair[1]!.runNumber).padStart(3, "0")} ({pair[1]!.frozenRules.target.rMultiple}R)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ["Net P&L", (r: RunSummary) => formatMoney(r.summaryStats?.netRealizedPnl, { signed: true })],
                    ["Return %", (r: RunSummary) => formatPercent(r.summaryStats?.returnPct, { signed: true })],
                    ["Closed trades", (r: RunSummary) => String(r.summaryStats?.closedTrades ?? 0)],
                    ["Win rate", (r: RunSummary) => r.summaryStats?.winRatePct != null ? formatPercent(r.summaryStats.winRatePct) : "N/A"],
                    ["Profit factor", (r: RunSummary) => r.summaryStats?.profitFactor ? Number(r.summaryStats.profitFactor).toFixed(2) : "N/A"],
                    ["Max DD (equity)", (r: RunSummary) => formatMoney(r.summaryStats?.maxDrawdownEquityUsd)],
                    ["Target rule", (r: RunSummary) => r.frozenRules.target.mode === "r_multiple" ? `${r.frozenRules.target.rMultiple}R` : `Fixed ${r.frozenRules.target.fixedDistancePrice}`],
                    ["Source", (r: RunSummary) => r.isSynthetic ? "SYNTHETIC DEMO" : r.frozenAssumptions.sourceType],
                  ].map(([label, fn]) => (
                    <tr key={label as string} className="border-b border-[var(--td-border)]">
                      <td className="font-sans text-[var(--td-text-muted)] py-2 pr-4">{label as string}</td>
                      <td className="text-right py-2 px-4 text-[var(--td-text)]">{(fn as (r: RunSummary) => string)(pair[0]!)}</td>
                      <td className="text-right py-2 pl-4 text-[var(--td-text)]">{(fn as (r: RunSummary) => string)(pair[1]!)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {error && (
          <div className="rounded-lg border border-[#6e2d38] bg-[var(--td-coral-dim)] p-3.5 text-[13px] text-[#ffb6bc]">
            {error}
          </div>
        )}

        {loading ? (
          <div className="text-[13px] text-[var(--td-text-muted)] py-12 text-center">
            Loading runs…
          </div>
        ) : runs.length === 0 ? (
          <div className="rounded-xl border border-[var(--td-border)] bg-[var(--td-surface)] p-10 text-center text-[13px] text-[var(--td-text-muted)]">
            No runs recorded yet. Confirm &amp; run a strategy from the Workspace.
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--td-border)] bg-[var(--td-surface)] overflow-x-auto">
            <table className="w-full text-[12.5px] font-mono-price border-collapse whitespace-nowrap">
              <thead>
                <tr className="bg-[#0d151c] font-sans text-[11px] text-[var(--td-text-muted)] border-b border-[var(--td-border)]">
                  <th className="px-3 py-2.5 text-left">Cmp</th>
                  <th className="px-3 py-2.5 text-left">Run</th>
                  <th className="px-3 py-2.5 text-left">Market</th>
                  <th className="px-3 py-2.5 text-left">Dates UTC</th>
                  <th className="px-3 py-2.5 text-left">Provenance</th>
                  <th className="px-3 py-2.5 text-left">Status</th>
                  <th className="px-3 py-2.5 text-right">Trades</th>
                  <th className="px-3 py-2.5 text-right">Net P&amp;L</th>
                  <th className="px-3 py-2.5 text-right">Target</th>
                  <th className="px-4 py-2.5 text-right">Open</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className="border-b border-[var(--td-border)] hover:bg-[#13202b]">
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        aria-label={`Compare Run ${r.runNumber}`}
                        checked={compareIds.includes(r.id)}
                        onChange={() => toggleCompare(r.id)}
                        className="accent-[#52dcf0]"
                      />
                    </td>
                    <td className="px-3 py-2.5 text-[var(--td-cyan)]">
                      #{String(r.runNumber).padStart(3, "0")}
                    </td>
                    <td className="px-3 py-2.5 text-[var(--td-text)]">
                      {r.symbol} · {r.timeframe}
                    </td>
                    <td className="px-3 py-2.5 text-[var(--td-text-muted)]">
                      {r.startDateUtc} → {r.endDateUtc}
                    </td>
                    <td className="px-3 py-2.5 font-sans">
                      {r.isSynthetic ? (
                        <span className="rounded bg-[var(--td-amber-dim)] border border-[var(--td-amber-border)] text-[var(--td-amber)] px-2 py-0.5 text-[10.5px] font-semibold">
                          SYNTHETIC
                        </span>
                      ) : r.isPartialData ? (
                        <span className="rounded bg-[var(--td-amber-dim)] text-[var(--td-amber)] px-2 py-0.5 text-[10.5px] font-semibold">
                          PARTIAL
                        </span>
                      ) : (
                        <span className="text-[var(--td-mint)] text-[11.5px]">
                          {r.frozenAssumptions.sourceType}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-sans uppercase text-[10.5px] text-[var(--td-text-muted)]">
                      {r.status}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[var(--td-text)]">
                      {r.summaryStats?.closedTrades ?? "—"}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-semibold ${
                        Number(r.summaryStats?.netRealizedPnl ?? 0) > 0
                          ? "text-[var(--td-mint)]"
                          : Number(r.summaryStats?.netRealizedPnl ?? 0) < 0
                            ? "text-[var(--td-coral)]"
                            : "text-[var(--td-text-muted)]"
                      }`}
                    >
                      {r.summaryStats ? formatMoney(r.summaryStats.netRealizedPnl, { signed: true }) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[var(--td-text-muted)]">
                      {r.frozenRules.target.mode === "r_multiple" ? `${r.frozenRules.target.rMultiple}R` : "fixed"}
                    </td>
                    <td className="px-4 py-2.5 text-right font-sans">
                      <Link
                        href={`/runs/${r.id}`}
                        className="inline-flex items-center gap-1 text-[var(--td-cyan)] hover:underline no-underline text-[12px]"
                      >
                        Reopen
                        <ArrowUpRight size={13} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
