import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/owner";
import { handleApiError } from "@/lib/api/http";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { isGeminiConfigured, parseEnglishWithGemini } from "@/lib/ai/gemini";
import { parseEnglishLocally } from "@/lib/rules/local-parser";
import { StrategyRuleSetSchema } from "@/lib/rules/schema";
import { saveStrategyVersion } from "@/lib/db/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RequestSchema = z.object({
  text: z.string().min(1).max(16000),
  followUpInstruction: z.string().max(2000).nullable().optional(),
  previousRules: StrategyRuleSetSchema.nullable().optional(),
  strategyId: z.string().uuid().nullable().optional(),
  parentVersionId: z.string().uuid().nullable().optional(),
  strategyName: z.string().max(140).optional(),
  mode: z.enum(["auto", "gemini", "local"]).default("auto"),
  saveVersion: z.boolean().default(true),
});

export async function POST(req: Request) {
  try {
    const owner = await requireOwner();
    await checkRateLimit({
      ownerId: owner.ownerId,
      action: "analyze",
      limitPerHour: Number(process.env.TICKDESK_MAX_ANALYZE_PER_HOUR ?? "60") || 60,
    });

    const body = RequestSchema.parse(await req.json());
    const useGemini =
      body.mode === "gemini" || (body.mode === "auto" && isGeminiConfigured());

    let result;
    if (useGemini) {
      if (!isGeminiConfigured()) {
        return NextResponse.json(
          {
            error:
              "GEMINI_API_KEY is not configured. Add it in .env.local or Vercel Settings, or switch to Local reader / manual rule editing.",
            geminiMissing: true,
          },
          { status: 400 }
        );
      }
      result = await parseEnglishWithGemini({
        text: body.text,
        previousRules: body.previousRules ?? null,
        followUpInstruction: body.followUpInstruction ?? null,
      });
    } else {
      result = parseEnglishLocally(
        body.text,
        body.previousRules ?? null,
        body.followUpInstruction ?? null
      );
    }

    let saved: { strategyId: string; versionId: string; versionNumber: number } | null = null;
    if (body.saveVersion && result.ok && result.rules) {
      const name =
        body.strategyName?.trim() ||
        `${result.rules.symbol} ${result.rules.timeframe} Strategy`;
      const persisted = await saveStrategyVersion({
        ownerId: owner.ownerId,
        strategyId: body.strategyId ?? null,
        name,
        originalText: body.text,
        followUpInstruction: body.followUpInstruction ?? null,
        parentVersionId: body.parentVersionId ?? null,
        parserMode: result.parserMode,
        parserModel: result.parserModel,
        rules: result.rules,
        clauses: result.clauses,
        clarifications: result.clarifications,
        diff: result.diff,
        summaryLines: result.summaryLines,
        confirmed: false,
      });
      saved = {
        strategyId: persisted.strategy.id,
        versionId: persisted.version.id,
        versionNumber: persisted.version.versionNumber,
      };
    }

    return NextResponse.json({
      ...result,
      geminiConfigured: isGeminiConfigured(),
      saved,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
