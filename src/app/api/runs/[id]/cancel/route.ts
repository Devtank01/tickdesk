import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/owner";
import { handleApiError } from "@/lib/api/http";
import { updateRunProgress } from "@/lib/db/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const owner = await requireOwner();
    const { id } = await context.params;
    await updateRunProgress(owner.ownerId, id, {
      cancelRequested: true,
      progressMessage: "Cancellation requested — stopping after current chunk",
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
