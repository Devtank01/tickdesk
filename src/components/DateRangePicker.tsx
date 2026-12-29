"use client";

import React, { useMemo, useState } from "react";
import { Calendar, AlertTriangle } from "lucide-react";
import {
  formatDateRangeLabel,
  lastSixCompleteCalendarMonths,
  parseDateUtcStart,
  shiftUtcDays,
} from "@/lib/domain/time";
import { TIMEFRAME_MS } from "@/lib/domain/instruments";
import type { Timeframe } from "@/lib/domain/types";

interface DateRangePickerProps {
  startDate: string;
  endDate: string;
  timeframe: Timeframe;
  onChange: (start: string, end: string) => void;
}

type PickerTab = "dates" | "month" | "year";

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function monthRangeUtc(year: number, monthIndex0: number, todayUtc: string): { start: string; end: string } {
  const start = `${year}-${pad2(monthIndex0 + 1)}-01`;
  const lastDay = new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
  const rawEnd = `${year}-${pad2(monthIndex0 + 1)}-${pad2(lastDay)}`;
  return { start, end: rawEnd > todayUtc ? todayUtc : rawEnd };
}

function yearRangeUtc(year: number, todayUtc: string): { start: string; end: string } {
  const start = `${year}-01-01`;
  const rawEnd = `${year}-12-31`;
  return { start, end: rawEnd > todayUtc ? todayUtc : rawEnd };
}

function countDaysInclusive(start: string, end: string): number {
  try {
    const a = parseDateUtcStart(start);
    const b = parseDateUtcStart(end);
    return Math.max(1, Math.round((b - a) / 86_400_000) + 1);
  } catch {
    return 0;
  }
}

export function DateRangePicker({
  startDate,
  endDate,
  timeframe,
  onChange,
}: DateRangePickerProps) {
  const todayUtc = new Date().toISOString().slice(0, 10);
  const currentYear = Number(todayUtc.slice(0, 4));
  const years = [currentYear, currentYear - 1, currentYear - 2, currentYear - 3];

  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 108, left: 260 });
  const btnRef = React.useRef<HTMLButtonElement | null>(null);
  const [tab, setTab] = useState<PickerTab>("dates");
  const [draftStart, setDraftStart] = useState(startDate);
  const [draftEnd, setDraftEnd] = useState(endDate);
  const [pickerYear, setPickerYear] = useState(() => Number(startDate.slice(0, 4)) || currentYear);
  const [err, setErr] = useState<string | null>(null);

  const days = useMemo(() => countDaysInclusive(startDate, endDate), [startDate, endDate]);
  const draftDays = useMemo(() => countDaysInclusive(draftStart, draftEnd), [draftStart, draftEnd]);
  const estBars = useMemo(() => {
    if (draftDays <= 0) return 0;
    return Math.ceil((draftDays * 86_400_000) / TIMEFRAME_MS[timeframe]);
  }, [draftDays, timeframe]);

  function openMenu() {
    if (btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const left = Math.max(12, Math.min(r.left, window.innerWidth - 348));
      setCoords({ top: r.bottom + 8, left });
    }
    setDraftStart(startDate);
    setDraftEnd(endDate);
    setPickerYear(Number(startDate.slice(0, 4)) || currentYear);
    setErr(null);
    setOpen((v) => !v);
  }

  function applyRange(start: string, end: string) {
    if (!start || !end) {
      setErr("Choose both start and end dates.");
      return;
    }
    if (start > end) {
      setErr("Start date must be on or before end date.");
      return;
    }
    setErr(null);
    onChange(start, end);
    setOpen(false);
  }

  return (
    <div className="relative pr-3 border-r border-[var(--td-border)]">
      <button
        ref={btnRef}
        type="button"
        onClick={openMenu}
        aria-expanded={open}
        aria-label="Select backtest date range"
        className="flex items-center gap-2 text-[12.5px] font-mono-price text-[var(--td-text)] hover:text-[var(--td-cyan)] cursor-pointer bg-transparent border-0 whitespace-nowrap"
      >
        <Calendar size={14} className="text-[var(--td-text-muted)] shrink-0" />
        <span>{formatDateRangeLabel(startDate, endDate)}</span>
        <span className="rounded bg-[#162430] px-1.5 py-0.5 text-[10px] text-[var(--td-cyan)]">
          {days}d
        </span>
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label="Backtest date range picker"
            style={{ top: coords.top, left: coords.left }}
            className="fixed w-[332px] max-w-[94vw] rounded-xl border border-[var(--td-border-strong)] bg-[var(--td-surface-elevated)] shadow-2xl p-3.5 space-y-3 z-50"
          >
          {/* Mode Tabs */}
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--td-bg)] p-1 border border-[var(--td-border)]">
            {(
              [
                ["dates", "Custom dates"],
                ["month", "Month"],
                ["year", "Year"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setErr(null);
                }}
                className={`h-7 rounded-md text-[11.5px] font-medium cursor-pointer border-0 transition-colors ${
                  tab === id
                    ? "bg-[var(--td-cyan-dim)] text-[var(--td-cyan)]"
                    : "bg-transparent text-[var(--td-text-muted)] hover:text-[var(--td-text)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "dates" && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5 text-[11.5px]">
                <label className="text-[var(--td-text-muted)]">
                  Start date (UTC)
                  <input
                    type="date"
                    value={draftStart}
                    max={todayUtc}
                    onChange={(e) => {
                      setDraftStart(e.target.value);
                      setErr(null);
                    }}
                    className="mt-1 w-full rounded-md border border-[var(--td-border-strong)] bg-[var(--td-bg)] px-2 py-1.5 font-mono-price text-[12px] text-[var(--td-text)] focus:border-[var(--td-cyan)] focus:outline-none"
                  />
                </label>
                <label className="text-[var(--td-text-muted)]">
                  End date (UTC)
                  <input
                    type="date"
                    value={draftEnd}
                    max={todayUtc}
                    onChange={(e) => {
                      setDraftEnd(e.target.value);
                      setErr(null);
                    }}
                    className="mt-1 w-full rounded-md border border-[var(--td-border-strong)] bg-[var(--td-bg)] px-2 py-1.5 font-mono-price text-[12px] text-[var(--td-text)] focus:border-[var(--td-cyan)] focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono-price text-[var(--td-text-muted)]">
                <span>{draftDays} day{draftDays === 1 ? "" : "s"} selected</span>
                <span>~{estBars.toLocaleString("en-US")} {timeframe} bars</span>
              </div>

              {estBars > 50_000 && (
                <div className="flex items-start gap-1.5 rounded-md border border-[var(--td-amber-border)] bg-[var(--td-amber-dim)] p-2 text-[11px] text-[var(--td-amber)] leading-snug">
                  <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                  <span>
                    Exceeds 50,000 Bybit bar cap on {timeframe}. Switch to 15m/1h/4h/1D or shorten range to avoid truncation.
                  </span>
                </div>
              )}

              {err && <div className="text-[11px] text-[var(--td-coral)]">{err}</div>}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="h-7 px-3 rounded-md border border-[var(--td-border)] text-[11.5px] text-[var(--td-text-muted)] hover:text-[var(--td-text)] bg-transparent cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => applyRange(draftStart, draftEnd)}
                  className="h-7 px-3 rounded-md bg-[var(--td-cyan)] hover:bg-[#6ae3f4] text-[var(--td-cyan-ink)] text-[11.5px] font-semibold border-0 cursor-pointer"
                >
                  Apply range
                </button>
              </div>
            </div>
          )}

          {tab === "month" && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="text-[var(--td-text-muted)]">Select year</span>
                <select
                  aria-label="Picker year"
                  value={pickerYear}
                  onChange={(e) => setPickerYear(Number(e.target.value))}
                  className="rounded-md border border-[var(--td-border-strong)] bg-[var(--td-bg)] px-2.5 py-1 font-mono-price text-[12px] text-[var(--td-text)]"
                >
                  {years.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {MONTH_NAMES.map((mName, idx) => {
                  const firstOfMonth = `${pickerYear}-${pad2(idx + 1)}-01`;
                  const isFuture = firstOfMonth > todayUtc;
                  const range = monthRangeUtc(pickerYear, idx, todayUtc);
                  const active = startDate === range.start && endDate === range.end;
                  return (
                    <button
                      key={mName}
                      type="button"
                      disabled={isFuture}
                      onClick={() => applyRange(range.start, range.end)}
                      className={`h-8 rounded-md font-mono-price text-[11.5px] border cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                        active
                          ? "bg-[var(--td-cyan-dim)] border-[var(--td-cyan)] text-[var(--td-cyan)] font-semibold"
                          : "bg-[var(--td-bg)] border-[var(--td-border)] text-[var(--td-text)] hover:border-[var(--td-cyan)]"
                      }`}
                    >
                      {mName}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {tab === "year" && (
            <div className="grid grid-cols-2 gap-2">
              {years.map((y) => {
                const range = yearRangeUtc(y, todayUtc);
                const dCount = countDaysInclusive(range.start, range.end);
                const active = startDate === range.start && endDate === range.end;
                return (
                  <button
                    key={y}
                    type="button"
                    onClick={() => applyRange(range.start, range.end)}
                    className={`rounded-lg border p-2.5 text-left cursor-pointer ${
                      active
                        ? "bg-[var(--td-cyan-dim)] border-[var(--td-cyan)]"
                        : "bg-[var(--td-bg)] border-[var(--td-border)] hover:border-[var(--td-cyan)]"
                    }`}
                  >
                    <div className="font-mono-price text-[14px] font-semibold text-[var(--td-text)]">
                      {y}
                    </div>
                    <div className="text-[10.5px] text-[var(--td-text-muted)] font-mono-price mt-0.5">
                      {range.start.slice(5)} → {range.end.slice(5)} · {dCount}d
                    </div>
                  </button>
                );
              })}
              <p className="col-span-2 text-[10.5px] text-[var(--td-text-dim)] m-0 pt-0.5">
                Tip: for a full year on Bybit, use 15m, 30m, 1h, 4h, or 1D to stay under the 50,000-bar cap.
              </p>
            </div>
          )}

          {/* Quick presets */}
          <div className="border-t border-[var(--td-border)] pt-2.5 flex flex-wrap gap-1.5">
            {[
              { label: "Today", range: { start: todayUtc, end: todayUtc } },
              { label: "7d", range: { start: shiftUtcDays(todayUtc, -6), end: todayUtc } },
              { label: "30d", range: { start: shiftUtcDays(todayUtc, -29), end: todayUtc } },
              {
                label: "This mo",
                range: monthRangeUtc(currentYear, Number(todayUtc.slice(5, 7)) - 1, todayUtc),
              },
              {
                label: "Last mo",
                range: (() => {
                  const m0 = Number(todayUtc.slice(5, 7)) - 2;
                  const y = m0 < 0 ? currentYear - 1 : currentYear;
                  const adj = m0 < 0 ? 11 : m0;
                  return monthRangeUtc(y, adj, todayUtc);
                })(),
              },
              {
                label: "6 mo",
                range: (() => {
                  const p = lastSixCompleteCalendarMonths();
                  return { start: p.startDate, end: p.endDate };
                })(),
              },
              { label: "YTD", range: yearRangeUtc(currentYear, todayUtc) },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => applyRange(p.range.start, p.range.end)}
                className="rounded border border-[var(--td-border)] bg-[var(--td-bg)] hover:border-[var(--td-cyan)] px-2 py-0.5 text-[11px] text-[var(--td-text-muted)] hover:text-[var(--td-text)] cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        </>
      )}
    </div>
  );
}
