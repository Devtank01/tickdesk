import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/owner";
import { handleApiError } from "@/lib/api/http";
import { listRuns } from "@/lib/db/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const owner = await requireOwner();
    const runs = await listRuns(owner.ownerId);
    return NextResponse.json({ runs });
  } catch (err) {
    return handleApiError(err);
  }
}
