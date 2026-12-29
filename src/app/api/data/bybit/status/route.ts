import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/owner";
import { handleApiError } from "@/lib/api/http";
import { BYBIT_LINEAR_SYMBOLS, fetchBybitTicker, getBybitConfig } from "@/lib/data/bybit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireOwner();
    const cfg = getBybitConfig();
    const tickers = await Promise.all(
      BYBIT_LINEAR_SYMBOLS.map((s) => fetchBybitTicker(s).catch(() => null))
    );
    return NextResponse.json({
      config: cfg,
      connected: tickers.some(Boolean),
      tickers: tickers.filter(Boolean),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
