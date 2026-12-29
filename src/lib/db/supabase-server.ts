import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() &&
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  );
}

/**
 * Resolves active persistence mode.
 * Production on Vercel MUST use Supabase Postgres + Storage + Auth.
 * Local file storage is strictly disallowed when VERCEL=1.
 */
export function getStorageMode(): "supabase" | "local" {
  const isVercel = process.env.VERCEL === "1";
  const explicit = process.env.TICKDESK_STORAGE_MODE?.trim().toLowerCase();
  if (isVercel) {
    if (!isSupabaseConfigured()) {
      throw new Error(
        "Supabase credentials are required in Vercel production (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY)."
      );
    }
    return "supabase";
  }
  if (explicit === "local") return "local";
  if (isSupabaseConfigured()) return "supabase";
  return "local";
}

export function getBuckets() {
  return {
    raw: process.env.SUPABASE_RAW_BUCKET?.trim() || "tickdesk-raw",
    chunks: process.env.SUPABASE_CHUNKS_BUCKET?.trim() || "tickdesk-chunks",
    exports: process.env.SUPABASE_EXPORTS_BUCKET?.trim() || "tickdesk-exports",
  };
}

/** Server-side service role client (NEVER import in client components!). */
export function createSupabaseAdmin(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) {
    throw new Error("Supabase admin credentials missing on server.");
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Cookie-aware Supabase SSR client for owner session verification. */
export async function createSupabaseServerClient(): Promise<SupabaseClient> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) {
    throw new Error("Supabase public URL / anon key missing.");
  }
  const cookieStore = await cookies();
  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Component read-only context safely ignored.
        }
      },
    },
  });
}
