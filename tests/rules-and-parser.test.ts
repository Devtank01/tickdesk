import { describe, expect, it } from "vitest";
import { ACCEPTANCE_CASE_ENGLISH, ACCEPTANCE_CASE_RULES } from "@/lib/rules/examples";
import { parseEnglishLocally } from "@/lib/rules/local-parser";
import { validateStrategyRules } from "@/lib/rules/schema";

describe("Rule schema & English parser", () => {
  it("parses the exact verbatim acceptance case accurately", () => {
    const res = parseEnglishLocally(ACCEPTANCE_CASE_ENGLISH);
    expect(res.ok).toBe(true);
    expect(res.clarifications).toHaveLength(0);
    expect(res.rules).not.toBeNull();
    const r = res.rules!;
    expect(r.symbol).toBe("XAUUSD");
    expect(r.timeframe).toBe("5m");
    expect(r.priceBasis).toBe("bid");
    expect(r.direction).toBe("long");
    expect(r.requireMss).toBe(false);
    expect(r.sequence).toHaveLength(2);
    expect(r.sequence[0]!.condition).toMatchObject({
      type: "liquidity_sweep_reclaim",
      lookbackBars: 20,
      direction: "bullish",
    });
    expect(r.sequence[1]!.maxBarsAfterPrev).toBe(5);
    expect(r.sequence[1]!.condition).toMatchObject({
      type: "fvg_three_candle",
      direction: "bullish",
      allThreeBarsAfterPrev: true,
    });
    expect(r.entry.orderType).toBe("fvg_midpoint_limit");
    expect(r.entry.fvgRetraceFraction).toBe(0.5);
    expect(r.entry.expiryBars).toBe(3);
    expect(r.stop.mode).toBe("sweep_extreme");
    expect(r.stop.offsetTicks).toBe(1);
    expect(r.stop.maxDistancePrice).toBe(0.5);
    expect(r.target.mode).toBe("r_multiple");
    expect(r.target.rMultiple).toBe(1);
    expect(r.risk.riskPerTradeUsd).toBe(1);
    expect(r.risk.startingBalanceUsd).toBe(100);
    expect(r.risk.ignoreSignalsWhileActive).toBe(true);
  });

  it("blocks ambiguous prompt 'Buy after a liquidity sweep at mid' and asks questions", () => {
    const res = parseEnglishLocally("Buy after a liquidity sweep at mid");
    expect(res.ok).toBe(false);
    expect(res.rules).toBeNull();
    expect(res.clarifications.length).toBeGreaterThanOrEqual(3);
    const ids = res.clarifications.map((c) => c.id);
    expect(ids).toContain("ambiguous_mid");
    expect(ids).toContain("missing_sweep_reference");
    expect(ids).toContain("missing_timeframe");
  });

  it("applies follow-up edit 'Change the target to 2R' with exact diff", () => {
    const res = parseEnglishLocally(
      ACCEPTANCE_CASE_ENGLISH,
      ACCEPTANCE_CASE_RULES,
      "Change the target to 2R and keep everything else the same"
    );
    expect(res.ok).toBe(true);
    expect(res.rules?.target.rMultiple).toBe(2);
    expect(res.rules?.stop.maxDistancePrice).toBe(0.5);
    expect(res.rules?.entry.expiryBars).toBe(3);
    expect(res.diff).toHaveLength(1);
    expect(res.diff[0]).toMatchObject({
      path: "target.rMultiple",
      before: "1",
      after: "2",
    });
  });

  it("rejects unsupported concepts visibly without silently dropping them", () => {
    for (const phrase of [
      "Trade NQ 5m with liquidity sweep and trailing stop",
      "XAUUSD 5m RSI 14 with partial exits and break-even",
      "EURUSD 5m MACD crossover stop 10 pips",
    ]) {
      const res = parseEnglishLocally(phrase);
      expect(res.ok).toBe(false);
      expect(res.rules).toBeNull();
      expect(res.clauses.some((c) => c.status === "unsupported")).toBe(true);
    }
  });

  it("validates semantic constraints (EMA order, sweep stop requirement, risk <= balance)", () => {
    const badStop = structuredClone(ACCEPTANCE_CASE_RULES);
    badStop.sequence = [
      {
        id: "s0",
        label: "EMA",
        maxBarsAfterPrev: null,
        condition: { type: "ema_cross", fastPeriod: 21, slowPeriod: 9, direction: "bullish" },
      },
    ];
    const check = validateStrategyRules(badStop);
    expect(check.ok).toBe(false);
    if (!check.ok) {
      const msgs = check.issues.map((i) => i.message).join(" ");
      expect(msgs).toMatch(/Fast period/i);
      expect(msgs).toMatch(/Sweep extreme stop/i);
      expect(msgs).toMatch(/FVG midpoint limit/i);
    }
  });
});
