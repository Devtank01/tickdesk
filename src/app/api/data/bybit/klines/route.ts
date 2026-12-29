import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/owner";
import { handleApiError } from "@/lib/api/http";
import { BYBIT_LINEAR_SYMBOLS, fetchBybitKlines, fetchBybitTicker } from "@/lib/data/bybit";
import { TIMEFRAME_LIST } from "@/lib/domain/instruments";
import { parseDateUtcEndExclusive, parseDateUtcStart } from "@/lib/domain/time";
import type { SymbolCode, Timeframe } from "@/lib/domain/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requireOwner();
    const { searchParams } = new URL(req.url);
    const rawSym = (searchParams.get("symbol") ?? "XAUUSDT").toUpperCase() as SymbolCode;
    const rawTf = (searchParams.get("timeframe") ?? "5m") as Timeframe;
    if (!BYBIT_LINEAR_SYMBOLS.includes(rawSym)) {
      return NextResponse.json(
        { error: `Symbol "${rawSym}" is not a live Bybit linear symbol. Supported: ${BYBIT_LINEAR_SYMBOLS.join(", ")}.` },
        { status: 400 }
      );
    }
    if (!TIMEFRAME_LIST.includes(rawTf)) {
      return NextResponse.json({ error: `Unsupported timeframe "${rawTf}".` }, { status: 400 });
    }

    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const limitParam = Number(searchParams.get("limit") ?? "300");
    const maxBars = Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 50), 5000) : 300;

    let startMs: number | undefined;
    let endMs: number | undefined;
    if (startDate && endDate) {
      startMs = parseDateUtcStart(startDate);
      endMs = parseDateUtcEndExclusive(endDate);
    }

    const [klines, ticker] = await Promise.all([
      fetchBybitKlines({ symbol: rawSym, timeframe: rawTf, startMs, endMs, maxBars }),
      fetchBybitTicker(rawSym).catch(() => null),
    ]);

    return NextResponse.json({
      symbol: rawSym,
      timeframe: rawTf,
      category: "linear",
      sourceType: "bybit_live",
      dataMode: "approximate_candle",
      candles: klines.candles,
      sha256: klines.sha256,
      pagesFetched: klines.pagesFetched,
      truncated: klines.truncated,
      ticker,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
