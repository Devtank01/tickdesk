"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Upload, Database, Trash2, AlertTriangle, CheckCircle2, Radio, ArrowUpRight } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import type { DatasetSummary, SymbolCode, Timeframe } from "@/lib/domain/types";
import { SYMBOL_LIST, TIMEFRAME_LIST } from "@/lib/domain/instruments";
import type { CsvPreview } from "@/lib/data/csv-importer";
import type { BybitTicker } from "@/lib/data/bybit";

export default function DataPage() {
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Bybit live status
  const [bybitTickers, setBybitTickers] = useState<BybitTicker[]>([]);
  const [bybitNote, setBybitNote] = useState<string>("Checking Bybit V5 live connection…");
  const [bybitConnected, setBybitConnected] = useState(false);

  // CSV importer state
  const [symbol, setSymbol] = useState<SymbolCode>("XAUUSD");
  const [mode, setMode] = useState<"tick" | "approximate_candle">("tick");
  const [candleTf, setCandleTf] = useState<Timeframe>("5m");
  const [tz, setTz] = useState("UTC");
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [importing, setImporting] = useState(false);

  async function loadDatasets() {
    const res = await fetch("/api/data/datasets", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { datasets: DatasetSummary[] };
      setDatasets(data.datasets ?? []);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [dRes, bRes] = await Promise.all([
          fetch("/api/data/datasets", { cache: "no-store" }),
          fetch("/api/data/bybit/status", { cache: "no-store" }),
        ]);
        if (dRes.ok && active) {
          const d = (await dRes.json()) as { datasets: DatasetSummary[] };
          setDatasets(d.datasets ?? []);
        }
        if (bRes.ok && active) {
          const b = (await bRes.json()) as {
            connected: boolean;
            tickers: BybitTicker[];
            config: { note: string };
          };
          setBybitConnected(b.connected);
          setBybitTickers(b.tickers ?? []);
          setBybitNote(b.config.note);
        }
      } catch {
        if (active) setBybitNote("Unable to reach Bybit V5 API right now.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleFileSelect(files: FileList | null) {
    if (!files || files.length === 0) return;
    setErrorMsg(null);
    setStatusMsg(null);
    const first = files[0]!;
    const text = await first.text();
    setFileName(first.name);
    setFileContent(text);
    const res = await fetch("/api/data/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "preview", contentSample: text.slice(0, 120_000) }),
    });
    if (res.ok) {
      const data = (await res.json()) as { preview: CsvPreview };
      setPreview(data.preview);
      if (data.preview.detectedMode === "approximate_candle") setMode("approximate_candle");
    }
  }

  async function handleImport() {
    if (!fileContent || !fileName) return;
    setImporting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/data/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "import",
          label: `${symbol} · ${fileName}`,
          fileName,
          symbol,
          mode,
          timeframe: mode === "approximate_candle" ? candleTf : undefined,
          delimiter: preview?.delimiter,
          timezone: tz,
          hasHeader: true,
          content: fileContent,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Import failed.");
        return;
      }
      setStatusMsg(
        `Imported ${data.dataset.tickCount.toLocaleString("en-US")} row(s) with coverage status: ${data.dataset.coverageStatus}.`
      );
      setFileContent(null);
      setFileName(null);
      setPreview(null);
      await loadDatasets();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setImporting(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Permanently delete this private dataset?")) return;
    await fetch(`/api/data/datasets?id=${id}`, { method: "DELETE" });
    await loadDatasets();
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--td-bg)]">
      <AppHeader badgeLabel="Bybit V5 Live Data" badgeTone={bybitConnected ? "mint" : "amber"} />

      <main className="flex-1 max-w-6xl w-full mx-auto px-5 py-7 space-y-6">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--td-text)] m-0">
            Market data sources
          </h1>
          <p className="text-[13px] text-[var(--td-text-muted)] mt-1 m-0">
            Live &amp; historical OHLCV klines from Bybit V5 (read-only), plus optional private CSV uploads.
          </p>
        </div>

        {statusMsg && (
          <div className="rounded-lg border border-[#1f6250] bg-[var(--td-mint-dim)] px-4 py-2.5 text-[12.5px] text-[var(--td-mint)] flex items-center gap-2">
            <CheckCircle2 size={15} />
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-lg border border-[#6e2d38] bg-[var(--td-coral-dim)] px-4 py-2.5 text-[12.5px] text-[#ffb6bc] flex items-center gap-2">
            <AlertTriangle size={15} />
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Live Bybit V5 Connector */}
          <section className="rounded-xl border border-[var(--td-border)] bg-[var(--td-surface)] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio size={16} className={bybitConnected ? "text-[var(--td-mint)]" : "text-[var(--td-amber)]"} />
                <h2 className="text-[15px] font-semibold text-[var(--td-text)] m-0">
                  Bybit V5 Live Linear Feeds
                </h2>
              </div>
              <Link
                href="/"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--td-cyan)] hover:underline no-underline"
              >
                Open chart <ArrowUpRight size={13} />
              </Link>
            </div>

            <p className="text-[12px] text-[var(--td-text-muted)] m-0 leading-relaxed">
              {bybitNote}
            </p>

            <div className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] overflow-x-auto">
              <table className="w-full text-[12px] font-mono-price border-collapse whitespace-nowrap">
                <thead>
                  <tr className="font-sans text-[11px] text-[var(--td-text-muted)] border-b border-[var(--td-border)]">
                    <th className="px-3 py-2 text-left">Symbol</th>
                    <th className="px-3 py-2 text-right">Last</th>
                    <th className="px-3 py-2 text-right">Bid</th>
                    <th className="px-3 py-2 text-right">Ask</th>
                    <th className="px-3 py-2 text-right">Spread</th>
                  </tr>
                </thead>
                <tbody>
                  {bybitTickers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-4 text-center font-sans text-[var(--td-text-dim)]">
                        {loading ? "Connecting to Bybit V5…" : "No live tickers returned."}
                      </td>
                    </tr>
                  ) : (
                    bybitTickers.map((t) => (
                      <tr key={t.symbol} className="border-b border-[var(--td-border)] last:border-b-0">
                        <td className="px-3 py-2 text-[var(--td-cyan)] font-semibold">{t.symbol}</td>
                        <td className="px-3 py-2 text-right text-[var(--td-text)]">{t.lastPrice.toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
                        <td className="px-3 py-2 text-right text-[var(--td-mint)]">{t.bid1Price.toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
                        <td className="px-3 py-2 text-right text-[var(--td-coral)]">{t.ask1Price.toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
                        <td className="px-3 py-2 text-right text-[var(--td-text-muted)]">{t.spread}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="text-[11px] text-[var(--td-amber)] leading-snug">
              Note: Bybit V5 <code className="font-mono-price">XAUUSDT</code> is a USDT linear perpetual contract (not spot XAUUSD). Backtests run on live OHLCV klines using conservative stop-first candle execution.
            </div>
          </section>

          {/* Optional Private CSV Importer */}
          <section className="rounded-xl border border-[var(--td-border)] bg-[var(--td-surface)] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Upload size={16} className="text-[var(--td-cyan)]" />
              <h2 className="text-[15px] font-semibold text-[var(--td-text)] m-0">
                Optional: Import private CSV
              </h2>
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void handleFileSelect(e.dataTransfer.files);
              }}
              className="rounded-xl border border-dashed border-[var(--td-border-strong)] bg-[var(--td-bg)] p-6 text-center space-y-2"
            >
              <Upload size={22} className="mx-auto text-[var(--td-cyan)]" />
              <div className="text-[13px] text-[var(--td-text)]">
                {fileName ? `Selected: ${fileName}` : "Drag & drop tick CSV or candle CSV here"}
              </div>
              <input
                type="file"
                accept=".csv,.txt"
                onChange={(e) => void handleFileSelect(e.target.files)}
                className="text-[12px] text-[var(--td-text-muted)]"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-[12px]">
              <label className="text-[var(--td-text-muted)]">
                Symbol
                <select
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value as SymbolCode)}
                  className="mt-1 w-full rounded border border-[var(--td-border-strong)] bg-[var(--td-bg)] px-2 py-1.5 text-[var(--td-text)] font-mono-price"
                >
                  {SYMBOL_LIST.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="text-[var(--td-text-muted)]">
                Data mode
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as "tick" | "approximate_candle")}
                  className="mt-1 w-full rounded border border-[var(--td-border-strong)] bg-[var(--td-bg)] px-2 py-1.5 text-[var(--td-text)]"
                >
                  <option value="tick">Tick bid/ask (exact)</option>
                  <option value="approximate_candle">Candle CSV (approx.)</option>
                </select>
              </label>
              <label className="text-[var(--td-text-muted)]">
                Timezone
                <select
                  value={tz}
                  onChange={(e) => setTz(e.target.value)}
                  className="mt-1 w-full rounded border border-[var(--td-border-strong)] bg-[var(--td-bg)] px-2 py-1.5 text-[var(--td-text)] font-mono-price"
                >
                  <option value="UTC">UTC</option>
                  <option value="America/New_York">America/New_York</option>
                  <option value="Europe/London">Europe/London</option>
                  <option value="Asia/Kolkata">Asia/Kolkata</option>
                </select>
              </label>
            </div>

            {mode === "approximate_candle" && (
              <div className="rounded-lg border border-[var(--td-amber-border)] bg-[var(--td-amber-dim)] p-2.5 text-[11.5px] text-[var(--td-amber)] flex items-center justify-between gap-2">
                <span>Candle mode never invents ticks.</span>
                <select
                  value={candleTf}
                  onChange={(e) => setCandleTf(e.target.value as Timeframe)}
                  className="rounded border border-[#6b5323] bg-[#1e180d] px-2 py-1 text-[var(--td-amber)] font-mono-price"
                >
                  {TIMEFRAME_LIST.map((tf) => (
                    <option key={tf} value={tf}>{tf}</option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              disabled={!fileContent || importing}
              onClick={handleImport}
              className="w-full h-[40px] rounded-lg bg-[var(--td-cyan)] hover:bg-[#6ae3f4] text-[var(--td-cyan-ink)] text-[13px] font-semibold disabled:opacity-45 cursor-pointer"
            >
              {importing ? "Validating & storing…" : "Validate & import private dataset"}
            </button>
          </section>
        </div>

        <section className="rounded-xl border border-[var(--td-border)] bg-[var(--td-surface)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--td-border)] flex items-center gap-2">
            <Database size={15} className="text-[var(--td-cyan)]" />
            <h2 className="text-[14px] font-semibold text-[var(--td-text)] m-0">
              Private uploaded datasets ({datasets.length})
            </h2>
          </div>

          {datasets.length === 0 ? (
            <div className="p-6 text-center text-[13px] text-[var(--td-text-muted)]">
              No uploaded CSV files. Bybit V5 live feeds work automatically in the Workspace.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12px] font-mono-price border-collapse whitespace-nowrap">
                <thead>
                  <tr className="bg-[#0d151c] font-sans text-[11px] text-[var(--td-text-muted)] border-b border-[var(--td-border)]">
                    <th className="px-4 py-2 text-left">Label</th>
                    <th className="px-3 py-2 text-left">Symbol</th>
                    <th className="px-3 py-2 text-right">Rows</th>
                    <th className="px-3 py-2 text-left">Coverage</th>
                    <th className="px-4 py-2 text-right">Delete</th>
                  </tr>
                </thead>
                <tbody>
                  {datasets.map((d) => (
                    <tr key={d.id} className="border-b border-[var(--td-border)]">
                      <td className="px-4 py-2.5 font-sans text-[var(--td-text)]">{d.label}</td>
                      <td className="px-3 py-2.5 text-[var(--td-cyan)]">{d.symbol}</td>
                      <td className="px-3 py-2.5 text-right">{d.tickCount.toLocaleString("en-US")}</td>
                      <td className="px-3 py-2.5 uppercase text-[10.5px] text-[var(--td-mint)]">{d.coverageStatus}</td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleDelete(d.id)}
                          aria-label={`Delete ${d.label}`}
                          className="p-1.5 rounded hover:bg-[#361a20] text-[var(--td-text-muted)] hover:text-[var(--td-coral)] cursor-pointer bg-transparent border-0"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
