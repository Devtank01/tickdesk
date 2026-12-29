import Decimal from "decimal.js";

// Configure high-precision decimal arithmetic for money, risk, and price math.
Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -18,
  toExpPos: 30,
});

export { Decimal };

export type NumericInput = string | number | Decimal;

export function D(v: NumericInput): Decimal {
  return new Decimal(v);
}

export function roundDownToStep(value: Decimal, step: Decimal): Decimal {
  if (step.lte(0)) return value;
  const steps = value.div(step).toDecimalPlaces(0, Decimal.ROUND_FLOOR);
  return steps.mul(step);
}

export function roundUpToTick(value: Decimal, tickSize: Decimal): Decimal {
  if (tickSize.lte(0)) return value;
  return value.div(tickSize).ceil().mul(tickSize);
}

export function roundDownToTick(value: Decimal, tickSize: Decimal): Decimal {
  if (tickSize.lte(0)) return value;
  return value.div(tickSize).floor().mul(tickSize);
}

export function roundNearestTick(value: Decimal, tickSize: Decimal): Decimal {
  if (tickSize.lte(0)) return value;
  return value.div(tickSize).round().mul(tickSize);
}

/** Exact string representation with trailing insignificant zeros stripped safely. */
export function toExactString(v: Decimal, maxDecimals = 8): string {
  if (!v.isFinite()) return "0";
  const fixed = v.toFixed(maxDecimals);
  if (!fixed.includes(".")) return fixed;
  const trimmed = fixed.replace(/\.?0+$/, "");
  return trimmed === "-0" ? "0" : trimmed;
}

export function formatMoney(
  v: NumericInput | null | undefined,
  opts?: { signed?: boolean; decimals?: number }
): string {
  if (v === null || v === undefined || v === "") return "—";
  const d = new Decimal(v);
  if (!d.isFinite()) return "—";
  const decimals = opts?.decimals ?? 2;
  const abs = d.abs();
  const formatted = Number(abs.toFixed(decimals)).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (d.lt(0)) return `−$${formatted}`;
  if (opts?.signed && d.gt(0)) return `+$${formatted}`;
  return `$${formatted}`;
}

export function formatPrice(
  v: NumericInput | null | undefined,
  decimals = 2
): string {
  if (v === null || v === undefined || v === "") return "—";
  const d = new Decimal(v);
  if (!d.isFinite()) return "—";
  return Number(d.toFixed(decimals)).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) {
    return "—";
  }
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}

export function formatR(
  v: NumericInput | null | undefined,
  decimals = 2
): string {
  if (v === null || v === undefined || v === "") return "—";
  const d = new Decimal(v);
  if (!d.isFinite()) return "—";
  const text = d.abs().toFixed(decimals);
  if (d.lt(0)) return `−${text}R`;
  if (d.gt(0)) return `+${text}R`;
  return `${text}R`;
}

export function formatPercent(
  v: NumericInput | null | undefined,
  opts?: { signed?: boolean; decimals?: number }
): string {
  if (v === null || v === undefined || v === "") return "N/A";
  const d = new Decimal(v);
  if (!d.isFinite()) return "N/A";
  const decimals = opts?.decimals ?? 2;
  const text = d.abs().toFixed(decimals);
  if (d.lt(0)) return `−${text}%`;
  if (opts?.signed && d.gt(0)) return `+${text}%`;
  return `${text}%`;
}
