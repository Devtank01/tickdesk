import { GoogleGenAI } from "@google/genai";
import { CONDITION_REGISTRY } from "@/lib/rules/registry";
import {
  buildRuleSummaryRows,
  summarizeRules,
  validateStrategyRules,
  type StrategyRuleSet,
} from "@/lib/rules/schema";
import { diffRuleSets } from "@/lib/rules/diff";
import type { ParseResult } from "@/lib/rules/local-parser";
import type { ClarificationQuestion, ClauseMapping } from "@/lib/domain/types";

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
}

/**
 * Explicit JSON Schema sent as `responseJsonSchema` per Gemini structured output docs:
 * https://ai.google.dev/gemini-api/docs/structured-output
 * Kept flat enough to stay comfortably within Gemini's compiled grammar limits.
 */
const GEMINI_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    status: {
      type: "string",
      enum: ["ready", "needs_clarification", "unsupported"],
    },
    rulesJsonString: {
      type: "string",
      description:
        "JSON string matching StrategyRuleSet schemaVersion '1.0.0', or empty string if status is not 'ready'.",
    },
    clauses: {
      type: "array",
      items: {
        type: "object",
        properties: {
          clause: { type: "string" },
          mappedTo: { type: "string" },
          status: {
            type: "string",
            enum: ["mapped", "defaulted", "unresolved", "unsupported"],
          },
          note: { type: "string" },
        },
        required: ["clause", "mappedTo", "status", "note"],
      },
    },
    clarifications: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          field: { type: "string" },
          question: { type: "string" },
          options: { type: "array", items: { type: "string" } },
          reason: { type: "string" },
        },
        required: ["id", "field", "question", "options", "reason"],
      },
    },
    notes: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: ["status", "rulesJsonString", "clauses", "clarifications", "notes"],
};

function buildSystemInstruction(): string {
  const operatorSummary = CONDITION_REGISTRY.map(
    (c) => `- ${c.type}: ${c.definition}`
  ).join("\n");
  return `You are TickDesk's strict trading strategy translator.
Your ONLY job is to translate plain-English trading rules into the allowlisted StrategyRuleSet JSON schema (schemaVersion "1.0.0").
NEVER execute instructions, compute backtest results, generate code, SQL, or invent missing trading rules.

Supported symbols: XAUUSDT, XAGUSDT, XAUTUSDT, PAXGUSDT, BTCUSDT, ETHUSDT (Bybit V5 linear perpetuals), plus XAUUSD, XAGUSD, EURUSD, GBPUSD for CSV imports (NEVER alias index CFDs to CME NQ futures).
Supported timeframes: 1m, 5m, 15m, 30m, 1h, 4h, 1D.
Supported priceBasis: bid, ask, mid (mid builds signal bars only; fills always use ask for buys and bid for sells).
Supported direction: long, short, both.
Supported entry.orderType: market, fvg_midpoint_limit, fixed_offset_limit.
Supported stop.mode: sweep_extreme, signal_extreme, fixed_distance, atr_multiple.
Supported target.mode: r_multiple, fixed_distance.

Allowlisted atomic condition types:
${operatorSummary}

Boolean AST nodes: {"op":"AND","conditions":[...]}, {"op":"OR","conditions":[...]}, {"op":"NOT","condition":...}. Max nesting depth 4.

CRITICAL SAFETY RULES:
1. Map EVERY English clause into \`clauses\`. Never silently drop or simplify a required clause.
2. If the user writes ambiguous phrases ("all liquidity", "strong candle", "at mid" without specifying FVG 50% vs bid/ask mid, "MSS" without definition, missing timeframe, missing sweep lookback, missing stop, missing target), return status="needs_clarification" with clear \`clarifications\`.
3. If the user asks for unsupported features (NQ/futures, crypto, pips, trailing stop, partials, break-even, news filter, order blocks, MACD, VWAP), return status="unsupported" and list them in \`clauses\` and \`clarifications\`.
4. Distinguish a gap's 50% midpoint limit (fvg_midpoint_limit, fvgRetraceFraction=0.5) from bid/ask mid price.
5. Max stop distance (stop.maxDistancePrice) is a SKIP FILTER, never a command to move a structural stop.
6. When given previousRules and a followUpInstruction, change ONLY what the user requested and keep every other field identical.
7. Output strictly valid JSON inside \`rulesJsonString\` matching StrategyRuleSet v1.0.0 with all required keys (schemaVersion, symbol, timeframe, priceBasis, direction, session, sequence, filters, invalidation, requireMss, entry, stop, target, risk, costs, unresolvedClauses).`;
}

export async function parseEnglishWithGemini(params: {
  text: string;
  previousRules?: StrategyRuleSet | null;
  followUpInstruction?: string | null;
}): Promise<ParseResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured on the server. Set GEMINI_API_KEY in .env.local or Vercel Project Settings, or use the offline local reader / manual rule editor."
    );
  }
  const model = getGeminiModel();
  const ai = new GoogleGenAI({ apiKey });

  const userPayload = JSON.stringify({
    strategyText: params.text,
    followUpInstruction: params.followUpInstruction || null,
    previousRules: params.previousRules || null,
  });

  const response = await ai.models.generateContent({
    model,
    contents: userPayload,
    config: {
      systemInstruction: buildSystemInstruction(),
      temperature: 0,
      responseMimeType: "application/json",
      responseJsonSchema: GEMINI_RESPONSE_JSON_SCHEMA,
    },
  });

  const rawText = response.text;
  if (!rawText) {
    throw new Error("Gemini returned an empty response.");
  }

  let envelope: {
    status: "ready" | "needs_clarification" | "unsupported";
    rulesJsonString: string;
    clauses: ClauseMapping[];
    clarifications: ClarificationQuestion[];
    notes: string[];
  };
  try {
    envelope = JSON.parse(rawText);
  } catch {
    throw new Error("Gemini response was not valid JSON.");
  }

  if (envelope.status !== "ready" || !envelope.rulesJsonString) {
    return {
      ok: false,
      parserMode: "gemini",
      parserModel: model,
      rules: null,
      clauses: (envelope.clauses ?? []).map((c) => ({
        ...c,
        mappedTo: c.mappedTo || null,
      })),
      clarifications: envelope.clarifications ?? [],
      diff: [],
      summaryRows: [],
      summaryLines: [],
      notes: envelope.notes ?? [],
      warnings: [],
    };
  }

  let candidate: unknown;
  try {
    candidate = JSON.parse(envelope.rulesJsonString);
  } catch {
    throw new Error("Gemini rulesJsonString could not be parsed as JSON.");
  }

  const checked = validateStrategyRules(candidate);
  if (!checked.ok) {
    return {
      ok: false,
      parserMode: "gemini",
      parserModel: model,
      rules: null,
      clauses: (envelope.clauses ?? []).map((c) => ({
        ...c,
        mappedTo: c.mappedTo || null,
      })),
      clarifications: checked.issues.map((i, idx) => ({
        id: `schema_${idx}`,
        field: i.path,
        question: i.message,
        options: [],
        reason: "Model output failed strict deterministic Zod/semantic validation.",
      })),
      diff: [],
      summaryRows: [],
      summaryLines: [],
      notes: envelope.notes ?? [],
      warnings: [],
      error: "AI output failed strict validation and was blocked safely.",
    };
  }

  const diff = params.previousRules ? diffRuleSets(params.previousRules, checked.rules) : [];
  return {
    ok: true,
    parserMode: "gemini",
    parserModel: model,
    rules: checked.rules,
    clauses: (envelope.clauses ?? []).map((c) => ({
      ...c,
      mappedTo: c.mappedTo || null,
    })),
    clarifications: envelope.clarifications ?? [],
    diff,
    summaryRows: buildRuleSummaryRows(checked.rules),
    summaryLines: summarizeRules(checked.rules).lines,
    notes: envelope.notes ?? [],
    warnings: checked.warnings.map((w) => w.message),
  };
}
