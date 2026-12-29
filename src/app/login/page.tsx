"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { TickDeskLogo } from "@/components/AppHeader";
import { createSupabaseBrowser } from "@/lib/db/supabase-browser";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const sb = createSupabaseBrowser();
      if (!sb) {
        setError(
          "Supabase Auth is not configured in this environment. In local dev mode you can go straight to Workspace."
        );
        return;
      }
      const { error: authErr } = await sb.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (authErr) {
        setError(authErr.message);
        return;
      }
      router.push("/");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--td-bg)] px-4">
      <div className="w-full max-w-sm rounded-2xl border border-[var(--td-border-strong)] bg-[var(--td-surface)] p-7 space-y-5 shadow-2xl">
        <div className="flex items-center gap-2.5">
          <TickDeskLogo size={28} />
          <div>
            <div className="text-[19px] font-semibold tracking-[-0.03em] text-[var(--td-text)]">
              TickDesk
            </div>
            <div className="text-[11.5px] text-[var(--td-text-muted)]">
              Private strategy tester
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-[13px]">
          <label className="block text-[var(--td-text-muted)]">
            Owner email
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--td-border-strong)] bg-[var(--td-surface-input)] px-3 py-2 text-[var(--td-text)] focus:border-[var(--td-cyan)] focus:outline-none"
            />
          </label>
          <label className="block text-[var(--td-text-muted)]">
            Password
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--td-border-strong)] bg-[var(--td-surface-input)] px-3 py-2 text-[var(--td-text)] focus:border-[var(--td-cyan)] focus:outline-none"
            />
          </label>

          {error && (
            <div className="rounded-lg border border-[#6e2d38] bg-[var(--td-coral-dim)] p-2.5 text-[12px] text-[#ffb6bc]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full h-[42px] rounded-xl bg-[var(--td-cyan)] hover:bg-[#6ae3f4] text-[var(--td-cyan-ink)] font-semibold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            <Lock size={14} />
            {loading ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <p className="text-[11.5px] text-[var(--td-text-dim)] text-center m-0">
          Public registration is disabled. Create your owner account inside Supabase Auth.
        </p>
      </div>
    </div>
  );
}
