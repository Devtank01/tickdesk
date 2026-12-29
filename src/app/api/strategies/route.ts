import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/owner";
import { handleApiError } from "@/lib/api/http";
import { listStrategies, saveStrategyVersion } from "@/lib/db/store";
import { buildRuleSummaryRows, summarizeRules, validateStrategyRules } from "@/lib/rules/schema";
import { diffRuleSets } from "@/lib/rules/diff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const owner = await requireOwner();
    const strategies = await listStrategies(owner.ownerId);
    return NextResponse.json({ strategies });
  } catch (err) {
    return handleApiError(err);
  }
}

const SaveSchema = z.object({
  strategyId: z.string().uuid().nullable().optional(),
  parentVersionId: z.string().uuid().nullable().optional(),
  name: z.string().min(1).max(140),
  originalText: z.string().max(16000).default(""),
  rules: z.unknown(),
  previousRules: z.unknown().nullable().optional(),
  confirmed: z.boolean().default(true),
});

export async function POST(req: Request) {
  try {
    const owner = await requireOwner();
    const body = SaveSchema.parse(await req.json());
    const checked = validateStrategyRules(body.rules);
    if (!checked.ok) {
      return NextResponse.json(
        { error: "Rule validation failed.", issues: checked.issues },
        { status: 400 }
      );
    }

    let diff: ReturnType<typeof diffRuleSets> = [];
    if (body.previousRules) {
      const prevChecked = validateStrategyRules(body.previousRules);
      if (prevChecked.ok) diff = diffRuleSets(prevChecked.rules, checked.rules);
    }

    const summary = summarizeRules(checked.rules);
    const saved = await saveStrategyVersion({
      ownerId: owner.ownerId,
      strategyId: body.strategyId ?? null,
      parentVersionId: body.parentVersionId ?? null,
      name: body.name,
      originalText: body.originalText,
      parserMode: "manual",
      parserModel: null,
      rules: checked.rules,
      clauses: [],
      clarifications: [],
      diff,
      summaryLines: summary.lines,
      confirmed: body.confirmed,
    });

    return NextResponse.json({
      ...saved,
      summaryRows: buildRuleSummaryRows(checked.rules),
      summaryLines: summary.lines,
      warnings: checked.warnings.map((w) => w.message),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
