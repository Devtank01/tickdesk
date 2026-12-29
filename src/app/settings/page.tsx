"use client";

import React, { useEffect, useState } from "react";
import { ShieldCheck, KeyRound, Cloud, CheckCircle2, AlertTriangle } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import type { InstrumentSpec } from "@/lib/domain/types";

interface SettingsPayload {
  owner: { email: string; initials: string; isLocalDevAuth: boolean };
  environment: {
    storageMode: string;
    supabaseConfigured: boolean;
    geminiConfigured: boolean;
    geminiModel: string;
    publicSignupDisabled: boolean;
    engineVersion: string;
    maxConcurrentRuns: number;
    maxTicksPerChunk: number;
    maxRunsPerHour: number;
    bybit: {
      baseUrl: string;
      hasApiKey: boolean;
      hasApiSecret: boolean;
      category: string;
      symbols: string[];
      note: string;
    };
  };
  instruments: InstrumentSpec[];
}

function StatusRow({ label, ok, detail }: { label: string; ok: boolean; detail: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2 border-b border-[var(--td-border)] last:border-b-0 text-[12.5px]">
      <span className="text-[var(--td-text-muted)]">{label}</span>
      <span className={`inline-flex items-center gap-1.5 font-mono-price ${ok ? "text-[var(--td-mint)]" : "text-[var(--td-amber)]"}`}>
        {ok ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
        {detail}
      </span>
    </div>
  );
}

export default function SettingsPage() {
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const res = await fetch("/api/settings", { cache: "no-store" });
      if (!res.ok) {
        setError("Unable to load settings. Sign in first.");
        return;
      }
      setData(await res.json());
    })();
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-[var(--td-bg)]">
      <AppHeader badgeLabel="Settings" badgeTone="cyan" initials={data?.owner.initials ?? "DT"} />

      <main className="flex-1 max-w-5xl w-full mx-auto px-5 py-7 space-y-6">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--td-text)] m-0">
            Settings &amp; security status
          </h1>
          <p className="text-[13px] text-[var(--td-text-muted)] mt-1 m-0">
            Secrets live strictly in server environment variables (.env.local or Vercel Project Settings) and are never exposed to the browser.
          </p>
        </div>

        {error && (
          <div className="rounded-lg border border-[#6e2d38] bg-[var(--td-coral-dim)] p-3.5 text-[13px] text-[#ffb6bc]">
            {error}
          </div>
        )}

        {data && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <section className="rounded-xl border border-[var(--td-border)] bg-[var(--td-surface)] p-5">
              <div className="flex items-center gap-2 mb-3">
                <ShieldCheck size={16} className="text-[var(--td-cyan)]" />
                <h2 className="text-[14.5px] font-semibold m-0">Auth &amp; persistence</h2>
              </div>
              <StatusRow label="Owner" ok detail={data.owner.email} />
              <StatusRow
                label="Storage mode"
                ok={data.environment.storageMode === "supabase"}
                detail={data.environment.storageMode}
              />
              <StatusRow
                label="Supabase configured"
                ok={data.environment.supabaseConfigured}
                detail={data.environment.supabaseConfigured ? "Connected" : "Local dev mode"}
              />
              <StatusRow
                label="Public signup"
                ok={data.environment.publicSignupDisabled}
                detail={data.environment.publicSignupDisabled ? "Disabled" : "Enabled"}
              />
              <StatusRow label="Engine version" ok detail={data.environment.engineVersion} />
            </section>

            <section className="rounded-xl border border-[var(--td-border)] bg-[var(--td-surface)] p-5">
              <div className="flex items-center gap-2 mb-3">
                <KeyRound size={16} className="text-[var(--td-cyan)]" />
                <h2 className="text-[14.5px] font-semibold m-0">AI &amp; execution caps</h2>
              </div>
              <StatusRow
                label="GEMINI_API_KEY"
                ok={data.environment.geminiConfigured}
                detail={data.environment.geminiConfigured ? data.environment.geminiModel : "Not set (offline reader)"}
              />
              <StatusRow label="Max concurrent runs" ok detail={String(data.environment.maxConcurrentRuns)} />
              <StatusRow label="Max ticks / chunk" ok detail={data.environment.maxTicksPerChunk.toLocaleString("en-US")} />
              <StatusRow label="Max runs / hour" ok detail={String(data.environment.maxRunsPerHour)} />
            </section>

            <section className="rounded-xl border border-[var(--td-border)] bg-[var(--td-surface)] p-5 md:col-span-2">
              <div className="flex items-center gap-2 mb-3">
                <Cloud size={16} className="text-[var(--td-cyan)]" />
                <h2 className="text-[14.5px] font-semibold m-0">Bybit V5 Live Data &amp; instruments</h2>
              </div>
              <StatusRow
                label="Bybit API endpoint"
                ok
                detail={`${data.environment.bybit.baseUrl} (${data.environment.bybit.category})`}
              />
              <StatusRow
                label="BYBIT_API_KEY"
                ok={data.environment.bybit.hasApiKey}
                detail={data.environment.bybit.hasApiKey ? "Configured (read-only)" : "Public market mode"}
              />
              <StatusRow
                label="Live symbols"
                ok
                detail={data.environment.bybit.symbols.join(", ")}
              />

              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-[12px] font-mono-price border-collapse">
                  <thead>
                    <tr className="font-sans text-[11px] text-[var(--td-text-muted)] border-b border-[var(--td-border)]">
                      <th className="py-2 pr-3 text-left">Symbol</th>
                      <th className="py-2 px-3 text-right">BI5 Scale</th>
                      <th className="py-2 px-3 text-right">Tick size</th>
                      <th className="py-2 px-3 text-right">Contract</th>
                      <th className="py-2 pl-3 text-left">Verification</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.instruments.map((inst) => (
                      <tr key={inst.symbol} className="border-b border-[var(--td-border)] last:border-b-0">
                        <td className="py-2 pr-3 text-[var(--td-cyan)]">{inst.symbol}</td>
                        <td className="py-2 px-3 text-right">{inst.dukascopyBi5Scale}</td>
                        <td className="py-2 px-3 text-right">{inst.tickSize}</td>
                        <td className="py-2 px-3 text-right">{inst.contractSize} {inst.volumeUnit}</td>
                        <td className="py-2 pl-3 font-sans text-[var(--td-amber)]">
                          {inst.verified ? "Verified" : inst.verificationNote}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
