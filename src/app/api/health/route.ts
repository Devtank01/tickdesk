import { NextResponse } from "next/server";
import { getStorageMode, isSupabaseConfigured } from "@/lib/db/supabase-server";
import { getGeminiModel, isGeminiConfigured } from "@/lib/ai/gemini";
import { getBybitConfig } from "@/lib/data/bybit";
import { ENGINE_VERSION } from "@/lib/engine/backtest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  let storageMode: "supabase" | "local" | "unconfigured" = "unconfigured";
  try {
    storageMode = getStorageMode();
  } catch {
    storageMode = "unconfigured";
  }
  const bybit = getBybitConfig();
  return NextResponse.json({
    ok: true,
    engineVersion: ENGINE_VERSION,
    storageMode,
    supabaseConfigured: isSupabaseConfigured(),
    geminiConfigured: isGeminiConfigured(),
    geminiModel: getGeminiModel(),
    bybitBaseUrl: bybit.baseUrl,
    bybitHasApiKey: bybit.hasApiKey,
    bybitSymbols: bybit.symbols,
    publicSignupDisabled: process.env.ALLOW_PUBLIC_SIGNUP !== "true",
    isVercel: process.env.VERCEL === "1",
  });
}
