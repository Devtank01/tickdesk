import type { Tick } from "@/lib/domain/types";

/**
 * STRICTLY ISOLATED SYNTHETIC TEST FIXTURES.
 * Never used inside real backtest runs. Used ONLY for:
 *   1. Automated unit & integration tests (vitest)
 *   2. An explicitly user-triggered demo ("SIMULATED EXAMPLE / SYNTHETIC DATA")
 */

function makeTick(ts: number, seq: number, bid: number, spread = 0.05): Tick {
  const b = Number(bid.toFixed(2));
  const a = Number((bid + spread).toFixed(2));
  return { ts, seq, bid: b, ask: a, bidVol: 1.0, askVol: 1.0 };
}

/**
 * Generates deterministic 5-minute synthetic XAUUSD ticks from 02–11 Mar 2026
 * that contain real bullish liquidity sweeps + 3-candle bullish FVGs + midpoint retests
 * + winners and losers so the entire pipeline can be exercised cleanly offline.
 * Marked SIMULATED EXAMPLE everywhere in the UI and exports.
 */
export function generateSyntheticSweepDemoTicks(): Tick[] {
  const ticks: Tick[] = [];
  let seq = 0;
  const startDay = Date.UTC(2026, 2, 2, 0, 0, 0); // 02 Mar 2026 UTC
  const barMs = 300_000; // 5m

  // Helper to emit a single deterministic 5m bar as 4 ticks (O -> L -> H -> C or O -> H -> L -> C)
  const emitBar = (
    openTime: number,
    o: number,
    h: number,
    l: number,
    c: number,
    highFirst = false,
    spread = 0.05
  ) => {
    const seqPrices = highFirst ? [o, h, l, c] : [o, l, h, c];
    const offsets = [5_000, 90_000, 180_000, 290_000];
    for (let i = 0; i < 4; i++) {
      ticks.push(makeTick(openTime + offsets[i]!, seq++, seqPrices[i]!, spread));
    }
  };

  // Emit 8 weekday sessions (02–06 Mar, 09–11 Mar 2026)
  const tradingDays = [0, 1, 2, 3, 4, 7, 8, 9];
  const basePrices = [2998.5, 3000.0, 3002.2, 3001.5, 3004.0, 3001.8, 3007.2, 3010.2];
  const winPattern = [true, true, true, false, true, false, false, true];

  for (let dIdx = 0; dIdx < tradingDays.length; dIdx++) {
    const dayOffset = tradingDays[dIdx]!;
    const dayStart = startDay + dayOffset * 86_400_000;
    const base = basePrices[dIdx]!;
    const isWin = winPattern[dIdx]!;

    // 00:00–09:55 UTC baseline bars (oscillating between base+0.15 and base+1.40)
    // This establishes a clean 20-bar rolling low at base + 0.00!
    let t = dayStart;
    for (let b = 0; b < 120; b++) {
      const wave = Math.sin(b * 0.45) * 0.45;
      const o = base + 0.72 + wave;
      const c = base + 0.72 + Math.sin((b + 1) * 0.45) * 0.45;
      const h = Math.max(o, c) + 0.14;
      const l = b % 18 === 10 ? base : Math.min(o, c) - 0.14;
      emitBar(t, o, h, l, c, b % 2 === 0);
      t += barMs;
    }

    // 10:00 UTC: Bullish liquidity sweep candle!
    // Low sweeps to base - 0.19 (below prior 20-bar low = base + 0.00), closes back above at base + 0.12
    const sweepTime = dayStart + 10 * 3_600_000;
    const sweepLow = base - 0.19;
    emitBar(sweepTime, base + 0.16, base + 0.24, sweepLow, base + 0.06, false, 0.05);

    // 10:05 UTC: FVG candle 1 (high = base + 0.15)
    emitBar(sweepTime + barMs, base + 0.06, base + 0.15, base + 0.02, base + 0.14, false, 0.05);

    // 10:10 UTC: FVG candle 2 (strong displacement up)
    emitBar(sweepTime + 2 * barMs, base + 0.14, base + 0.56, base + 0.12, base + 0.52, false, 0.05);

    // 10:15 UTC: FVG candle 3 (low = base + 0.45 > candle 1 high = base + 0.15 => FVG gap [base+0.15, base+0.45], midpoint = base+0.30!)
    // Stop = sweepLow - 0.01 = base - 0.20 => distance = (base+0.30) - (base-0.20) = $0.50 (hits cap cleanly!)
    emitBar(sweepTime + 3 * barMs, base + 0.52, base + 0.68, base + 0.45, base + 0.64, false, 0.05);

    // 10:20 UTC: Pullback bar fills buy limit at ask = base + 0.30 (bid = base + 0.25)
    emitBar(sweepTime + 4 * barMs, base + 0.60, base + 0.62, base + 0.24, base + 0.38, true, 0.05);

    // 10:25–10:40 UTC: Outcome — either reaches TP (+$0.50 -> base+0.80) or SL (base-0.20)
    if (isWin) {
      emitBar(sweepTime + 5 * barMs, base + 0.38, base + 0.60, base + 0.34, base + 0.56, false, 0.05);
      emitBar(sweepTime + 6 * barMs, base + 0.56, base + 0.78, base + 0.50, base + 0.74, false, 0.05);
      emitBar(sweepTime + 7 * barMs, base + 0.74, base + 0.92, base + 0.68, base + 0.86, false, 0.05);
    } else {
      emitBar(sweepTime + 5 * barMs, base + 0.38, base + 0.42, base + 0.10, base + 0.14, true, 0.05);
      emitBar(sweepTime + 6 * barMs, base + 0.14, base + 0.18, base - 0.24, base - 0.18, true, 0.05);
      emitBar(sweepTime + 7 * barMs, base - 0.18, base + 0.08, base - 0.22, base + 0.02, false, 0.05);
    }

    // Rest of day 10:40–23:55 UTC (calm drift)
    t = sweepTime + 8 * barMs;
    const endDay = dayStart + 86_400_000;
    let idx = 0;
    while (t < endDay) {
      const wave = Math.sin(idx * 0.35) * 0.28;
      const o = base + (isWin ? 0.85 : 0.05) + wave;
      const c = base + (isWin ? 0.85 : 0.05) + Math.sin((idx + 1) * 0.35) * 0.28;
      emitBar(t, o, Math.max(o, c) + 0.12, Math.min(o, c) - 0.12, c, idx % 2 === 0, 0.05);
      t += barMs;
      idx++;
    }
  }

  return ticks;
}

/** Generates a deterministic synthetic CSV string (Dukascopy header style) for testing import flow. */
export function generateSyntheticCsvSample(limitTicks = 200): string {
  const ticks = generateSyntheticSweepDemoTicks().slice(0, limitTicks);
  const lines = ["Gmt time,Ask,Bid,AskVolume,BidVolume"];
  for (const t of ticks) {
    const dt = new Date(t.ts).toISOString().replace("T", " ").replace("Z", "");
    lines.push(`${dt},${t.ask.toFixed(3)},${t.bid.toFixed(3)},1.00,1.00`);
  }
  return lines.join("\n");
}
