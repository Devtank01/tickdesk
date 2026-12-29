import type { Candle } from "@/lib/domain/types";

export interface IndicatorState {
  count: number;
  prevClose: number | null;
  ema: Record<number, number>;
  prevEma: Record<number, number>;
  smaWindows: Record<number, number[]>;
  prevSma: Record<number, number>;
  sma: Record<number, number>;
  rsi: Record<number, { avgGain: number; avgLoss: number; value: number | null; prevValue: number | null; seeded: number }>;
  atr: Record<number, { trSum: number; value: number | null; seeded: number }>;
  lastConfirmedSwingLow: { barIndex: number; confirmedAtBarIndex: number; time: number; price: number } | null;
  lastConfirmedSwingHigh: { barIndex: number; confirmedAtBarIndex: number; time: number; price: number } | null;
  swingBuffer: { barIndex: number; time: number; high: number; low: number }[];
}

export function createIndicatorState(): IndicatorState {
  return {
    count: 0,
    prevClose: null,
    ema: {},
    prevEma: {},
    smaWindows: {},
    prevSma: {},
    sma: {},
    rsi: {},
    atr: {},
    lastConfirmedSwingLow: null,
    lastConfirmedSwingHigh: null,
    swingBuffer: [],
  };
}

export interface IndicatorUpdateConfig {
  emaPeriods: number[];
  smaPeriods: number[];
  rsiPeriods: number[];
  atrPeriods: number[];
  swingPairs: { left: number; right: number }[];
}

export function updateIndicators(
  state: IndicatorState,
  bar: Candle,
  barIndex: number,
  cfg: IndicatorUpdateConfig
): {
  newSwingLowConfirmed: boolean;
  newSwingHighConfirmed: boolean;
} {
  state.count += 1;
  const c = bar.close;

  // EMA (standard multiplier 2 / (n + 1))
  for (const n of cfg.emaPeriods) {
    if (state.ema[n] === undefined) {
      state.prevEma[n] = c;
      state.ema[n] = c;
    } else {
      state.prevEma[n] = state.ema[n]!;
      state.ema[n] = state.ema[n]! + (2 * (c - state.ema[n]!)) / (n + 1);
    }
  }

  // SMA
  for (const n of cfg.smaPeriods) {
    const win = state.smaWindows[n] ?? [];
    if (state.sma[n] !== undefined) state.prevSma[n] = state.sma[n]!;
    win.push(c);
    if (win.length > n) win.shift();
    state.smaWindows[n] = win;
    if (win.length === n) {
      const avg = win.reduce((a, b) => a + b, 0) / n;
      if (state.prevSma[n] === undefined) state.prevSma[n] = avg;
      state.sma[n] = avg;
    }
  }

  // Wilder RSI
  if (state.prevClose !== null) {
    const delta = c - state.prevClose;
    const gain = Math.max(delta, 0);
    const loss = Math.max(-delta, 0);
    for (const n of cfg.rsiPeriods) {
      const rec = state.rsi[n] ?? { avgGain: 0, avgLoss: 0, value: null, prevValue: null, seeded: 0 };
      rec.prevValue = rec.value;
      if (rec.seeded < n) {
        rec.avgGain += gain / n;
        rec.avgLoss += loss / n;
        rec.seeded += 1;
        if (rec.seeded === n) {
          rec.value = rec.avgGain + rec.avgLoss === 0 ? 50 : (100 * rec.avgGain) / (rec.avgGain + rec.avgLoss);
        }
      } else {
        rec.avgGain = (rec.avgGain * (n - 1) + gain) / n;
        rec.avgLoss = (rec.avgLoss * (n - 1) + loss) / n;
        rec.value = rec.avgGain + rec.avgLoss === 0 ? 50 : (100 * rec.avgGain) / (rec.avgGain + rec.avgLoss);
      }
      state.rsi[n] = rec;
    }
  }

  // Wilder ATR
  const tr =
    state.prevClose === null
      ? bar.high - bar.low
      : Math.max(
          bar.high - bar.low,
          Math.abs(bar.high - state.prevClose),
          Math.abs(bar.low - state.prevClose)
        );
  for (const n of cfg.atrPeriods) {
    const rec = state.atr[n] ?? { trSum: 0, value: null, seeded: 0 };
    if (rec.seeded < n) {
      rec.trSum += tr;
      rec.seeded += 1;
      if (rec.seeded === n) rec.value = rec.trSum / n;
    } else {
      rec.value = ((rec.value ?? 0) * (n - 1) + tr) / n;
    }
    state.atr[n] = rec;
  }

  // Confirmed fractal swing points — strictly zero lookahead!
  // A pivot at index P with R right bars is ONLY knowable when bar P + R closes.
  let newSwingLowConfirmed = false;
  let newSwingHighConfirmed = false;
  if (cfg.swingPairs.length > 0) {
    const maxLen = Math.max(...cfg.swingPairs.map((p) => p.left + p.right + 1)) + 4;
    state.swingBuffer.push({ barIndex, time: bar.openTime, high: bar.high, low: bar.low });
    if (state.swingBuffer.length > maxLen) state.swingBuffer.shift();

    for (const pair of cfg.swingPairs) {
      const needed = pair.left + pair.right + 1;
      if (state.swingBuffer.length >= needed) {
        const pivotPos = state.swingBuffer.length - 1 - pair.right;
        const pivot = state.swingBuffer[pivotPos]!;
        let isLow = true;
        let isHigh = true;
        for (let i = pivotPos - pair.left; i <= pivotPos + pair.right; i++) {
          if (i === pivotPos) continue;
          const neighbor = state.swingBuffer[i]!;
          if (neighbor.low <= pivot.low) isLow = false;
          if (neighbor.high >= pivot.high) isHigh = false;
        }
        if (isLow) {
          state.lastConfirmedSwingLow = {
            barIndex: pivot.barIndex,
            confirmedAtBarIndex: barIndex,
            time: pivot.time,
            price: pivot.low,
          };
          newSwingLowConfirmed = true;
        }
        if (isHigh) {
          state.lastConfirmedSwingHigh = {
            barIndex: pivot.barIndex,
            confirmedAtBarIndex: barIndex,
            time: pivot.time,
            price: pivot.high,
          };
          newSwingHighConfirmed = true;
        }
      }
    }
  }

  state.prevClose = c;
  return { newSwingLowConfirmed, newSwingHighConfirmed };
}
