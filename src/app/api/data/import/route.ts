import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/owner";
import { handleApiError } from "@/lib/api/http";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getInstrument } from "@/lib/domain/instruments";
import { SymbolSchema, TimeframeSchema } from "@/lib/rules/schema";
import {
  parseCandleCsv,
  parseTickCsv,
  previewCsvText,
  type CsvDelimiter,
} from "@/lib/data/csv-importer";
import { evaluateCoverage } from "@/lib/data/coverage";
import { createDatasetWithData } from "@/lib/db/store";
import { generateSyntheticSweepDemoTicks } from "@/lib/fixtures/synthetic";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PreviewSchema = z.object({
  action: z.literal("preview"),
  contentSample: z.string().min(1).max(200_000),
});

const ImportCsvSchema = z.object({
  action: z.literal("import"),
  label: z.string().min(1).max(180),
  fileName: z.string().min(1).max(240),
  symbol: SymbolSchema,
  mode: z.enum(["tick", "approximate_candle"]).default("tick"),
  timeframe: TimeframeSchema.optional(),
  delimiter: z.enum([",", ";", "\t"]).optional(),
  timezone: z.string().default("UTC"),
  hasHeader: z.boolean().default(true),
  mapping: z
    .object({
      timestamp: z.number().int().min(0),
      bid: z.number().int().min(0).optional(),
      ask: z.number().int().min(0).optional(),
      bidVol: z.number().int().min(0).optional(),
      askVol: z.number().int().min(0).optional(),
      open: z.number().int().min(0).optional(),
      high: z.number().int().min(0).optional(),
      low: z.number().int().min(0).optional(),
      close: z.number().int().min(0).optional(),
      volume: z.number().int().min(0).optional(),
    })
    .optional(),
  content: z.string().min(1),
});

const SeedDemoSchema = z.object({
  action: z.literal("seed_demo"),
});

export async function POST(req: Request) {
  try {
    const owner = await requireOwner();
    await checkRateLimit({
      ownerId: owner.ownerId,
      action: "upload",
      limitPerHour: 40,
    });

    const maxBytes = Number(process.env.TICKDESK_MAX_UPLOAD_BYTES ?? "104857600") || 104_857_600;
    const rawBody = await req.json();

    if (rawBody?.action === "preview") {
      const p = PreviewSchema.parse(rawBody);
      return NextResponse.json({ preview: previewCsvText(p.contentSample) });
    }

    if (rawBody?.action === "seed_demo") {
      SeedDemoSchema.parse(rawBody);
      const ticks = generateSyntheticSweepDemoTicks();
      const sha256 = crypto
        .createHash("sha256")
        .update(`synthetic-demo-v1-${ticks.length}`)
        .digest("hex");
      const coverage = evaluateCoverage({
        symbol: "XAUUSD",
        startDate: "2026-03-02",
        endDate: "2026-03-11",
        ticks,
        rejectedRows: 0,
        duplicateTimestampCount: 0,
        outOfOrderCount: 0,
        impossibleQuoteCount: 0,
        scaleErrorCount: 0,
      });
      coverage.warnings = [
        "SIMULATED EXAMPLE / SYNTHETIC DATA — illustrative quotes only. No Dukascopy performance is shown.",
      ];
      const dataset = await createDatasetWithData({
        ownerId: owner.ownerId,
        label: "UI Reference Demo · XAUUSD (SYNTHETIC)",
        symbol: "XAUUSD",
        sourceType: "synthetic_demo",
        dataMode: "tick",
        fileName: "synthetic_demo_fixture.internal",
        fileSizeBytes: ticks.length * 48,
        sha256,
        timezoneConfirmed: "UTC",
        priceScale: 1000,
        coverageReport: coverage,
        ticks,
      });
      return NextResponse.json({ dataset });
    }

    const body = ImportCsvSchema.parse(rawBody);
    const bytes = Buffer.byteLength(body.content, "utf8");
    if (bytes > maxBytes) {
      return NextResponse.json(
        { error: `Upload exceeds ${Math.round(maxBytes / 1024 / 1024)} MB cap.` },
        { status: 413 }
      );
    }
    const spec = getInstrument(body.symbol);

    if (body.mode === "approximate_candle") {
      const parsed = parseCandleCsv({
        content: body.content,
        symbol: body.symbol,
        timeframe: body.timeframe ?? "5m",
        delimiter: body.delimiter as CsvDelimiter | undefined,
        mapping: body.mapping,
        timezone: body.timezone,
        hasHeader: body.hasHeader,
      });
      if (parsed.candles.length === 0) {
        return NextResponse.json(
          { error: "No valid OHLC rows parsed.", details: parsed.errors },
          { status: 400 }
        );
      }
      const coverage = {
        status: "unknown" as const,
        method: "unknown" as const,
        expectedOpenHours: 0,
        observedHours: parsed.candles.length,
        emptyOpenHours: 0,
        firstTickUtc: new Date(parsed.candles[0]!.openTime).toISOString(),
        lastTickUtc: new Date(parsed.candles.at(-1)!.closeTime).toISOString(),
        tickCount: parsed.candles.length,
        rejectedRows: parsed.rejectedRows,
        duplicateTimestampCount: 0,
        outOfOrderCount: 0,
        impossibleQuoteCount: 0,
        scaleErrorCount: 0,
        maxGapSeconds: 0,
        gaps: [],
        warnings: [
          "Approximate candle CSV mode: ticks are never fabricated from OHLC. Same-bar ambiguities use conservative stop-first policy.",
        ],
        notes: parsed.errors,
      };
      const dataset = await createDatasetWithData({
        ownerId: owner.ownerId,
        label: `${body.label} (Candle Approx.)`,
        symbol: body.symbol,
        sourceType: "csv_candles",
        dataMode: "approximate_candle",
        fileName: body.fileName,
        fileSizeBytes: bytes,
        sha256: parsed.sha256,
        timezoneConfirmed: body.timezone,
        priceScale: spec.dukascopyBi5Scale,
        coverageReport: coverage,
        candles: parsed.candles,
      });
      return NextResponse.json({ dataset, errors: parsed.errors });
    }

    const parsed = parseTickCsv({
      content: body.content,
      symbol: body.symbol,
      delimiter: body.delimiter as CsvDelimiter | undefined,
      mapping: body.mapping,
      timezone: body.timezone,
      hasHeader: body.hasHeader,
    });
    if (parsed.ticks.length === 0) {
      return NextResponse.json(
        { error: "No valid tick quotes found in CSV.", details: parsed.errors },
        { status: 400 }
      );
    }

    const startDate = parsed.firstTickUtc!.slice(0, 10);
    const endDate = parsed.lastTickUtc!.slice(0, 10);
    const coverage = evaluateCoverage({
      symbol: body.symbol,
      startDate,
      endDate,
      ticks: parsed.ticks,
      rejectedRows: parsed.rejectedRows,
      duplicateTimestampCount: parsed.duplicateTimestampCount,
      outOfOrderCount: parsed.outOfOrderCount,
      impossibleQuoteCount: parsed.impossibleQuoteCount,
      scaleErrorCount: parsed.scaleErrorCount,
    });

    const dataset = await createDatasetWithData({
      ownerId: owner.ownerId,
      label: body.label,
      symbol: body.symbol,
      sourceType: "csv_ticks",
      dataMode: "tick",
      fileName: body.fileName,
      fileSizeBytes: bytes,
      sha256: parsed.sha256,
      timezoneConfirmed: body.timezone,
      priceScale: spec.dukascopyBi5Scale,
      coverageReport: coverage,
      ticks: parsed.ticks,
    });

    return NextResponse.json({ dataset, errors: parsed.errors });
  } catch (err) {
    return handleApiError(err);
  }
}
