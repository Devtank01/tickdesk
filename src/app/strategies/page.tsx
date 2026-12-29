"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Trash2, GitCompare, ArrowUpRight, BookOpen } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import type { StrategySummary } from "@/lib/domain/types";
import { CONDITION_REGISTRY } from "@/lib/rules/registry";

export default function StrategiesPage() {
  const [strategies, setStrategies] = useState<StrategySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showRegistry, setShowRegistry] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/strategies", { cache: "no-store" });
      if (!res.ok) throw new Error("Unable to load strategies. Sign in if required.");
      const data = (await res.json()) as { strategies: StrategySummary[] };
      setStrategies(data.strategies ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load strategies.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/strategies", { cache: "no-store" });
        if (!res.ok) throw new Error("Unable to load strategies. Sign in if required.");
        const data = (await res.json()) as { strategies: StrategySummary[] };
        if (active) setStrategies(data.strategies ?? []);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Failed to load strategies.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleDelete(id: string) {
    if (!confirm("Delete this strategy and all its immutable versions?")) return;
    await fetch(`/api/strategies/${id}`, { method: "DELETE" });
    await load();
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--td-bg)]">
      <AppHeader badgeLabel="Strategy Library" badgeTone="cyan" />

      <main className="flex-1 max-w-6xl w-full mx-auto px-5 py-7 space-y-6">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--td-text)] m-0">
              Strategies &amp; versions
            </h1>
            <p className="text-[13px] text-[var(--td-text-muted)] mt-1 m-0">
              Every analysis and follow-up edit creates an immutable version with highlighted diffs.
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowRegistry((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--td-border-strong)] bg-[var(--td-surface)] hover:border-[var(--td-cyan)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--td-text)] cursor-pointer"
            >
              <BookOpen size={14} className="text-[var(--td-cyan)]" />
              {showRegistry ? "Hide condition registry" : "Condition definitions"}
            </button>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--td-cyan)] hover:bg-[#6ae3f4] px-3.5 py-2 text-[12.5px] font-semibold text-[var(--td-cyan-ink)] no-underline"
            >
              Open Workspace
              <ArrowUpRight size={14} />
            </Link>
          </div>
        </div>

        {showRegistry && (
          <section className="rounded-xl border border-[var(--td-border)] bg-[var(--td-surface)] p-4">
            <h2 className="text-[14px] font-semibold text-[var(--td-text)] mb-3 m-0">
              Supported deterministic conditions (allowlisted registry)
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {CONDITION_REGISTRY.map((c) => (
                <div
                  key={c.type}
                  className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] p-3 text-[12px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--td-text)]">{c.label}</span>
                    <code className="font-mono-price text-[10.5px] text-[var(--td-cyan)]">{c.type}</code>
                  </div>
                  <p className="text-[var(--td-text-muted)] mt-1 leading-snug m-0">{c.definition}</p>
                  <p className="text-[11px] text-[var(--td-mint)] mt-1.5 m-0">
                    No-lookahead: {c.lookaheadSafety}
                  </p>
                </div>
              ))}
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
            Loading saved strategies…
          </div>
        ) : strategies.length === 0 ? (
          <div className="rounded-xl border border-[var(--td-border)] bg-[var(--td-surface)] p-10 text-center">
            <p className="text-[14px] font-medium text-[var(--td-text)] m-0">
              No saved strategies yet
            </p>
            <p className="text-[12.5px] text-[var(--td-text-muted)] mt-1 mb-4">
              Analyze a strategy in English inside the Workspace Strategy Studio to save version 1.
            </p>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--td-cyan)] px-4 py-2 text-[13px] font-semibold text-[var(--td-cyan-ink)] no-underline"
            >
              Go to Workspace
            </Link>
          </div>
        ) : (
          <div className="space-y-3">
            {strategies.map((st) => (
              <div
                key={st.id}
                className="rounded-xl border border-[var(--td-border)] bg-[var(--td-surface)] p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="text-[15px] font-semibold text-[var(--td-text)]">
                        {st.name}
                      </span>
                      <span className="font-mono-price text-[11px] rounded bg-[var(--td-cyan-dim)] text-[var(--td-cyan)] px-2 py-0.5">
                        {st.symbol} · {st.timeframe}
                      </span>
                      <span className="font-mono-price text-[11px] text-[var(--td-text-muted)]">
                        v{st.latestVersion}
                      </span>
                    </div>
                    <p className="text-[12px] text-[var(--td-text-muted)] mt-1 m-0">
                      Updated {new Date(st.updatedAt).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDelete(st.id)}
                    aria-label={`Delete ${st.name}`}
                    className="rounded-lg border border-[var(--td-border)] hover:border-[var(--td-coral)] p-2 text-[var(--td-text-muted)] hover:text-[var(--td-coral)] cursor-pointer bg-transparent"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>

                {st.versions && st.versions.length > 0 && (
                  <div className="border-t border-[var(--td-border)] pt-2.5 space-y-2">
                    {st.versions.slice(0, 4).map((v) => (
                      <div
                        key={v.id}
                        className="rounded-lg border border-[var(--td-border)] bg-[var(--td-bg)] px-3 py-2 text-[12px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-price font-semibold text-[var(--td-mint)]">
                            Version {v.versionNumber}{" "}
                            <span className="font-sans font-normal text-[var(--td-text-dim)]">
                              · {v.parserMode}
                              {v.followUpInstruction ? ` · "${v.followUpInstruction}"` : ""}
                            </span>
                          </span>
                          <span className="font-mono-price text-[11px] text-[var(--td-text-dim)]">
                            {v.rules.target.mode === "r_multiple" ? `${v.rules.target.rMultiple}R` : "fixed"} · {v.rules.direction}
                          </span>
                        </div>
                        {v.diff.length > 0 && (
                          <div className="mt-1.5 flex items-center gap-2 flex-wrap text-[11px] font-mono-price">
                            <GitCompare size={12} className="text-[var(--td-cyan)]" />
                            {v.diff.map((d) => (
                              <span key={d.path} className="rounded bg-[#102630] px-1.5 py-0.5">
                                {d.label}: <span className="text-[var(--td-coral)] line-through">{d.before}</span>{" "}
                                <span className="text-[var(--td-mint)]">{d.after}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
