import crypto from "node:crypto";
import type { Candle, SymbolCode, Timeframe } from "@/lib/domain/types";
import { TIMEFRAME_MS } from "@/lib/domain/instruments";

export const BYBIT_DEFAULT_BASE_URL = "https://api.bybit.com";

export const BYBIT_LINEAR_SYMBOLS: SymbolCode[] = [
  "XAUUSDT",
  "XAGUSDT",
  "XAUTUSDT",
  "PAXGUSDT",
  "BTCUSDT",
  "ETHUSDT",
];

const BYBIT_INTERVAL_MAP: Record<Timeframe, string> = {
  "1m": "1",
  "5m": "5",
  "15m": "15",
  "30m": "30",
  "1h": "60",
  "4h": "240",
  "1D": "D",
};

export interface BybitConfigStatus {
  baseUrl: string;
  hasApiKey: boolean;
  hasApiSecret: boolean;
  category: "linear";
  symbols: SymbolCode[];
  note: string;
}

export function getBybitConfig(): BybitConfigStatus {
  const baseUrl = (process.env.BYBIT_BASE_URL?.trim() || BYBIT_DEFAULT_BASE_URL).replace(/\/+$/, "");
  const hasApiKey = Boolean(process.env.BYBIT_API_KEY?.trim());
  const hasApiSecret = Boolean(process.env.BYBIT_API_SECRET?.trim());
  return {
    baseUrl,
    hasApiKey,
    hasApiSecret,
    category: "linear",
    symbols: BYBIT_LINEAR_SYMBOLS,
    note:
      hasApiKey && hasApiSecret
        ? "BYBIT_API_KEY configured server-side (read-only market data; TickDesk never places orders)."
        : "Using Bybit V5 public market endpoints (works without a key). Add BYBIT_API_KEY & BYBIT_API_SECRET in .env.local for authenticated requests.",
  };
}

/**
 * Generates official Bybit V5 HMAC-SHA256 headers ONLY when both key & secret are configured.
 * Strictly read-only market data endpoints — no trading endpoints exist in TickDesk.
 */
function buildBybitHeaders(queryString: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "TickDesk/1.0",
  };
  const apiKey = process.env.BYBIT_API_KEY?.trim();
  const apiSecret = process.env.BYBIT_API_SECRET?.trim();
  if (apiKey && apiSecret) {
    const timestamp = String(Date.now());
    const recvWindow = "5000";
    const payload = `${timestamp}${apiKey}${recvWindow}${queryString}`;
    const signature = crypto
      .createHmac("sha256", apiSecret)
      .update(payload)
      .digest("hex");
    headers["X-BAPI-API-KEY"] = apiKey;
    headers["X-BAPI-TIMESTAMP"] = timestamp;
    headers["X-BAPI-RECV-WINDOW"] = recvWindow;
    headers["X-BAPI-SIGN"] = signature;
  }
  return headers;
}

async function bybitGet<T>(path: string, params: Record<string, string | number | undefined>): Promise<T> {
  const cfg = getBybitConfig();
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") search.set(k, String(v));
  }
  const qs = search.toString();
  const url = `${cfg.baseUrl}${path}${qs ? `?${qs}` : ""}`;

  const res = await fetch(url, {
    method: "GET",
    headers: buildBybitHeaders(qs),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    throw new Error(`Bybit HTTP ${res.status} calling ${path}`);
  }
  const json = (await res.json()) as { retCode: number; retMsg: string; result: T };
  if (json.retCode !== 0) {
    throw new Error(`Bybit API error (${json.retCode}): ${json.retMsg}`);
  }
  return json.result;
}

export interface BybitTicker {
  symbol: SymbolCode;
  lastPrice: number;
  bid1Price: number;
  ask1Price: number;
  spread: number;
  price24hPcnt: number;
  highPrice24h: number;
  lowPrice24h: number;
  turnover24h: number;
  timestampMs: number;
}

export async function fetchBybitTicker(symbol: SymbolCode): Promise<BybitTicker> {
  const result = await bybitGet<{
    list?: Array<{
      symbol: string;
      lastPrice: string;
      bid1Price: string;
      ask1Price: string;
      price24hPcnt: string;
      highPrice24h: string;
      lowPrice24h: string;
      turnover24h: string;
    }>;
  }>("/v5/market/tickers", { category: "linear", symbol });
  const item = result.list?.[0];
  if (!item) {
    throw new Error(`Bybit ticker not found for linear symbol ${symbol}.`);
  }
  const lastPrice = Number(item.lastPrice);
  const bid1Price = Number(item.bid1Price || item.lastPrice);
  const ask1Price = Number(item.ask1Price || item.lastPrice);
  return {
    symbol,
    lastPrice,
    bid1Price,
    ask1Price,
    spread: Math.max(0, Number((ask1Price - bid1Price).toFixed(6))),
    price24hPcnt: Number(item.price24hPcnt || 0) * 100,
    highPrice24h: Number(item.highPrice24h || lastPrice),
    lowPrice24h: Number(item.lowPrice24h || lastPrice),
    turnover24h: Number(item.turnover24h || 0),
    timestampMs: Date.now(),
  };
}

export async function fetchBybitInstrumentInfo(symbol: SymbolCode): Promise<{
  symbol: SymbolCode;
  status: string;
  tickSize: string;
  qtyStep: string;
  minOrderQty: string;
  baseCoin: string;
  quoteCoin: string;
}> {
  const result = await bybitGet<{
    list?: Array<{
      symbol: string;
      status: string;
      baseCoin: string;
      quoteCoin: string;
      priceFilter?: { tickSize?: string };
      lotSizeFilter?: { qtyStep?: string; minOrderQty?: string };
    }>;
  }>("/v5/market/instruments-info", { category: "linear", symbol });
  const item = result.list?.[0];
  if (!item) throw new Error(`Instrument ${symbol} not available on Bybit linear.`);
  return {
    symbol,
    status: item.status,
    tickSize: item.priceFilter?.tickSize ?? "0.01",
    qtyStep: item.lotSizeFilter?.qtyStep ?? "0.001",
    minOrderQty: item.lotSizeFilter?.minOrderQty ?? "0.001",
    baseCoin: item.baseCoin,
    quoteCoin: item.quoteCoin,
  };
}

/**
 * Fetches real Bybit V5 OHLCV klines paginated cleanly backwards from `endMs` down to `startMs`.
 * Returns chronological ascending `Candle[]` deduplicated by `openTime`.
 * Note: Bybit V5 `/v5/market/kline` caps each call at 1,000 bars and returns newest-first.
 */
export async function fetchBybitKlines(params: {
  symbol: SymbolCode;
  timeframe: Timeframe;
  startMs?: number;
  endMs?: number;
  maxBars?: number;
}): Promise<{
  candles: Candle[];
  sha256: string;
  pagesFetched: number;
  truncated: boolean;
}> {
  const interval = BYBIT_INTERVAL_MAP[params.timeframe];
  const widthMs = TIMEFRAME_MS[params.timeframe];
  const maxBars = Math.min(Math.max(params.maxBars ?? 25_000, 10), 120_000);
  const nowMs = Date.now();
  const targetEndMs = params.endMs ? Math.min(params.endMs, nowMs) : nowMs;
  const targetStartMs = params.startMs ?? targetEndMs - widthMs * Math.min(maxBars, 500);

  if (targetEndMs <= targetStartMs) {
    return { candles: [], sha256: crypto.createHash("sha256").update("[]").digest("hex"), pagesFetched: 0, truncated: false };
  }

  const byOpen = new Map<number, Candle>();
  let cursorEnd = targetEndMs;
  let pagesFetched = 0;
  let truncated = false;
  const maxPages = Math.ceil(maxBars / 1000) + 1;

  while (pagesFetched < maxPages && cursorEnd > targetStartMs && byOpen.size < maxBars) {
    const remaining = maxBars - byOpen.size;
    const limit = Math.min(1000, Math.max(remaining, 1));
    const result = await bybitGet<{ list?: string[][] }>("/v5/market/kline", {
      category: "linear",
      symbol: params.symbol,
      interval,
      start: targetStartMs,
      end: cursorEnd,
      limit,
    });
    pagesFetched += 1;
    const rows = result.list ?? [];
    if (rows.length === 0) break;

    let oldestTs = cursorEnd;
    for (const row of rows) {
      // Bybit row: [startTime, open, high, low, close, volume, turnover]
      const openTime = Number(row[0]);
      const open = Number(row[1]);
      const high = Number(row[2]);
      const low = Number(row[3]);
      const close = Number(row[4]);
      const volume = Number(row[5] ?? 0);
      if (!Number.isFinite(openTime) || !Number.isFinite(open) || !Number.isFinite(close) || low <= 0) {
        continue;
      }
      if (openTime < oldestTs) oldestTs = openTime;
      if (openTime < targetStartMs || openTime > targetEndMs) continue;
      byOpen.set(openTime, {
        openTime,
        closeTime: openTime + widthMs,
        open,
        high,
        low,
        close,
        volume,
        tickCount: 0,
        isComplete: openTime + widthMs <= nowMs,
      });
    }

    if (rows.length < limit) break;
    if (oldestTs >= cursorEnd) break;
    cursorEnd = oldestTs - 1;
  }

  if (byOpen.size >= maxBars && cursorEnd > targetStartMs) {
    truncated = true;
  }

  const candles = [...byOpen.values()].sort((a, b) => a.openTime - b.openTime);
  const sha256 = crypto
    .createHash("sha256")
    .update(JSON.stringify(candles.map((c) => [c.openTime, c.open, c.high, c.low, c.close])))
    .digest("hex");

  return { candles, sha256, pagesFetched, truncated };
}
