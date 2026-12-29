import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/owner";
import { handleApiError } from "@/lib/api/http";
import { getStorageMode, isSupabaseConfigured } from "@/lib/db/supabase-server";
import { getGeminiModel, isGeminiConfigured } from "@/lib/ai/gemini";
import { getBybitConfig } from "@/lib/data/bybit";
import { INSTRUMENTS } from "@/lib/domain/instruments";
import { ENGINE_VERSION } from "@/lib/engine/backtest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const owner = await requireOwner();
    const bybit = getBybitConfig();
    return NextResponse.json({
      owner: {
        email: owner.email,
        initials: owner.initials,
        isLocalDevAuth: owner.isLocalDevAuth,
      },
      environment: {
        storageMode: getStorageMode(),
        supabaseConfigured: isSupabaseConfigured(),
        geminiConfigured: isGeminiConfigured(),
        geminiModel: getGeminiModel(),
        publicSignupDisabled: process.env.ALLOW_PUBLIC_SIGNUP !== "true",
        engineVersion: ENGINE_VERSION,
        maxConcurrentRuns: Number(process.env.TICKDESK_MAX_CONCURRENT_RUNS ?? "3") || 3,
        maxTicksPerChunk: Number(process.env.TICKDESK_MAX_TICKS_PER_CHUNK ?? "50000") || 50000,
        maxRunsPerHour: Number(process.env.TICKDESK_MAX_RUNS_PER_HOUR ?? "30") || 30,
        bybit,
      },
      instruments: Object.values(INSTRUMENTS),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
