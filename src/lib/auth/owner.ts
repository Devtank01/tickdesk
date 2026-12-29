import { createSupabaseServerClient, getStorageMode, isSupabaseConfigured } from "@/lib/db/supabase-server";

export interface AuthenticatedOwner {
  ownerId: string;
  email: string;
  initials: string;
  isLocalDevAuth: boolean;
}

export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor(message = "Authentication required.") {
    super(message);
  }
}

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message = "Access denied: not the authorized TickDesk owner.") {
    super(message);
  }
}

export const LOCAL_DEV_OWNER: AuthenticatedOwner = {
  ownerId: "00000000-0000-0000-0000-000000000001",
  email: "local-owner@tickdesk.local",
  initials: "DT",
  isLocalDevAuth: true,
};

/**
 * Server-side owner check enforced on EVERY private API route and Server Action.
 * In Supabase mode: validates JWT session via Supabase Auth AND checks OWNER_USER_ID / OWNER_EMAIL.
 * Local dev auth is strictly forbidden on Vercel production (VERCEL=1).
 */
export async function requireOwner(): Promise<AuthenticatedOwner> {
  const mode = getStorageMode();
  if (mode === "local") {
    const isVercel = process.env.VERCEL === "1";
    const allowLocal =
      process.env.TICKDESK_ALLOW_LOCAL_AUTH === "true" ||
      process.env.NODE_ENV !== "production";
    if (!isVercel && allowLocal) {
      return LOCAL_DEV_OWNER;
    }
    throw new UnauthorizedError("Local auth disabled. Configure Supabase Auth.");
  }

  if (!isSupabaseConfigured()) {
    throw new UnauthorizedError("Supabase Auth is not configured.");
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    throw new UnauthorizedError("Please sign in to access TickDesk.");
  }

  const allowedId = process.env.OWNER_USER_ID?.trim();
  const allowedEmail = process.env.OWNER_EMAIL?.trim().toLowerCase();

  if (allowedId && user.id !== allowedId) {
    throw new ForbiddenError("Signed-in user does not match OWNER_USER_ID.");
  }
  if (allowedEmail && (user.email ?? "").toLowerCase() !== allowedEmail) {
    throw new ForbiddenError("Signed-in email does not match OWNER_EMAIL.");
  }
  if (!allowedId && !allowedEmail && process.env.VERCEL === "1") {
    throw new ForbiddenError(
      "OWNER_USER_ID or OWNER_EMAIL must be set in Vercel environment variables."
    );
  }

  const email = user.email ?? "owner@tickdesk.local";
  const initials = email.slice(0, 2).toUpperCase() || "TD";
  return {
    ownerId: user.id,
    email,
    initials,
    isLocalDevAuth: false,
  };
}

export async function getOptionalOwner(): Promise<AuthenticatedOwner | null> {
  try {
    return await requireOwner();
  } catch {
    return null;
  }
}
