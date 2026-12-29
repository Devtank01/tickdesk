import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/owner";
import { handleApiError } from "@/lib/api/http";
import {
  createSignedExportUrl,
  getRunDetail,
  putPrivateObject,
} from "@/lib/db/store";
import { getStorageMode } from "@/lib/db/supabase-server";
import { buildTradesCsv } from "@/lib/exports/csv";
import { buildExcelWorkbookBuffer } from "@/lib/exports/excel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const owner = await requireOwner();
    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const format = searchParams.get("format") ?? "xlsx";
    if (!["csv", "xlsx", "json"].includes(format)) {
      return NextResponse.json({ error: "Unsupported format. Use csv, xlsx, or json." }, { status: 400 });
    }

    const run = await getRunDetail(owner.ownerId, id);
    if (!run) return NextResponse.json({ error: "Run not found." }, { status: 404 });

    const prefix = `tickdesk_run_${String(run.runNumber).padStart(3, "0")}_${run.symbol}`;
    let buf: Buffer;
    let contentType: string;
    let fileName: string;

    if (format === "csv") {
      buf = Buffer.from(buildTradesCsv(run.trades), "utf8");
      contentType = "text/csv; charset=utf-8";
      fileName = `${prefix}.csv`;
    } else if (format === "xlsx") {
      buf = await buildExcelWorkbookBuffer(run);
      contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      fileName = `${prefix}.xlsx`;
    } else {
      const payload = {
        runId: run.id,
        runNumber: run.runNumber,
        isSynthetic: run.isSynthetic,
        isPartialData: run.isPartialData,
        engineVersion: run.engineVersion,
        inputHash: run.inputHash,
        startDateUtc: run.startDateUtc,
        endDateUtc: run.endDateUtc,
        assumptions: run.frozenAssumptions,
        rules: run.frozenRules,
        stats: run.summaryStats,
        coverage: run.coverage,
      };
      buf = Buffer.from(JSON.stringify(payload, null, 2), "utf8");
      contentType = "application/json; charset=utf-8";
      fileName = `${prefix}_rules.json`;
    }

    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const storagePath = `${owner.ownerId}/exports/${run.id}/${fileName}`;

    if (getStorageMode() === "supabase") {
      await putPrivateObject("exports", storagePath, buf, contentType);
      const signedUrl = await createSignedExportUrl(storagePath);
      if (signedUrl && searchParams.get("signed") === "1") {
        return NextResponse.json({ signedUrl, fileName, sha256 });
      }
    }

    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "X-Content-Type-Options": "nosniff",
        "X-Export-SHA256": sha256,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
