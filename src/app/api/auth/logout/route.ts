import { NextResponse } from "next/server";
import { createSupabaseServerClient, getStorageMode } from "@/lib/db/supabase-server";

export const runtime = "nodejs";

export async function POST() {
  if (getStorageMode() === "supabase") {
    try {
      const sb = await createSupabaseServerClient();
      await sb.auth.signOut();
    } catch {
      // ignore if session already gone
    }
  }
  return NextResponse.json({ ok: true });
}
