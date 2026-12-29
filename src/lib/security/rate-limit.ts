import { createSupabaseAdmin, getStorageMode } from "@/lib/db/supabase-server";

export class RateLimitError extends Error {
  readonly status = 429;
  constructor(message: string) {
    super(message);
  }
}

const localBuckets = new Map<string, { windowStart: number; count: number }>();

/**
 * Owner-scoped sliding-window rate limiter protecting costly Gemini/AWS/backtest actions.
 * Backed by Postgres `tickdesk_rate_limits` in Supabase mode, in-memory in local dev mode.
 */
export async function checkRateLimit(params: {
  ownerId: string;
  action: "analyze" | "run_start" | "upload" | "s3_check";
  limitPerHour: number;
}): Promise<void> {
  const now = Date.now();
  const windowMs = 3_600_000;
  const hourBucket = Math.floor(now / windowMs) * windowMs;
  const key = `${params.ownerId}:${params.action}:${hourBucket}`;

  if (getStorageMode() === "local") {
    const existing = localBuckets.get(key);
    if (!existing) {
      localBuckets.set(key, { windowStart: hourBucket, count: 1 });
      return;
    }
    if (existing.count >= params.limitPerHour) {
      throw new RateLimitError(
        `Rate limit reached for ${params.action}: max ${params.limitPerHour}/hour.`
      );
    }
    existing.count += 1;
    return;
  }

  const admin = createSupabaseAdmin();
  const { data } = await admin
    .from("tickdesk_rate_limits")
    .select("request_count")
    .eq("bucket_key", key)
    .maybeSingle();

  const curCount = Number(data?.request_count ?? 0);
  if (curCount >= params.limitPerHour) {
    throw new RateLimitError(
      `Rate limit reached for ${params.action}: max ${params.limitPerHour}/hour.`
    );
  }

  await admin.from("tickdesk_rate_limits").upsert(
    {
      bucket_key: key,
      owner_id: params.ownerId,
      action: params.action,
      window_start: new Date(hourBucket).toISOString(),
      request_count: curCount + 1,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "bucket_key" }
  );
}
