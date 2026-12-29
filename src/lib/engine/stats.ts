import { D, Decimal, toExactString } from "@/lib/domain/decimal";
import { classifySessionLabel, getLocalParts } from "@/lib/domain/time";
import type {
  BacktestBreakdowns,
  BacktestStats,
  BreakdownBucket,
  DisplayTimezone,
  MonthlyHeatmapCell,
  SkippedSignal,
  TradeRecord,
} from "@/lib/domain/types";

export interface ComputeStatsInput {
  startingBalanceUsd: number;
  endingBalanceUsd: Decimal;
  openPnlUsd: Decimal;
  maxDrawdownEquityUsd: Decimal;
  maxDrawdownEquityPct: Decimal;
  maxDrawdownClosedUsd: Decimal;
  maxDrawdownClosedPct: Decimal;
  trades: TradeRecord[];
  skipped: SkippedSignal[];
  rangeStartMs: number | null;
  rangeEndMs: number | null;
  displayTimezone: DisplayTimezone;
}

export function computeBacktestStats(input: ComputeStatsInput): {
  stats: BacktestStats;
  breakdowns: BacktestBreakdowns;
} {
  const startBal = D(input.startingBalanceUsd);
  const closed = input.trades.filter((t) => t.status === "closed");
  const open = input.trades.filter((t) => t.status === "open");

  let grossProfit = D(0);
  let grossLossMag = D(0);
  let totalCommission = D(0);
  let totalSlippage = D(0);
  let totalFinancing = D(0);
  let netRealizedPnl = D(0);
  let sumWins = D(0);
  let sumLossesMag = D(0);
  let sumR = D(0);
  let rCount = 0;
  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let longCount = 0;
  let shortCount = 0;
  let best: Decimal | null = null;
  let worst: Decimal | null = null;
  let curWinStreak = 0;
  let curLossStreak = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let totalHoldingSeconds = 0;
  let immediateStops = 0;
  let overRiskLosses = 0;
  let sameBarAmbiguities = 0;
  let spreadSum = D(0);

  for (const t of input.trades) {
    totalCommission = totalCommission.add(t.commissionUsd);
    totalSlippage = totalSlippage.add(t.slippageUsd);
    totalFinancing = totalFinancing.add(t.financingUsd);
    spreadSum = spreadSum.add(t.entrySpread);
    if (t.sameBarAmbiguity) sameBarAmbiguities++;
  }

  for (const t of closed) {
    const net = D(t.netPnlUsd);
    const plannedRisk = D(t.plannedRiskUsd);
    netRealizedPnl = netRealizedPnl.add(net);
    if (t.side === "long") longCount++;
    else shortCount++;
    totalHoldingSeconds += t.holdingSeconds;

    if (best === null || net.gt(best)) best = net;
    if (worst === null || net.lt(worst)) worst = net;

    if (t.entryUtc === t.exitUtc && t.exitReason === "Stop loss") {
      immediateStops++;
    }
    if (net.lt(plannedRisk.neg().sub("1e-8"))) {
      overRiskLosses++;
    }
    if (t.realizedR !== null) {
      sumR = sumR.add(t.realizedR);
      rCount++;
    }

    // Outcome classified strictly AFTER costs
    if (net.gt("1e-9")) {
      wins++;
      grossProfit = grossProfit.add(net);
      sumWins = sumWins.add(net);
      curWinStreak++;
      curLossStreak = 0;
      if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
    } else if (net.lt("-1e-9")) {
      losses++;
      const mag = net.abs();
      grossLossMag = grossLossMag.add(mag);
      sumLossesMag = sumLossesMag.add(mag);
      curLossStreak++;
      curWinStreak = 0;
      if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
    } else {
      breakevens++;
      curWinStreak = 0;
      curLossStreak = 0;
    }
  }

  const totalCosts = totalCommission.add(totalSlippage).add(totalFinancing);
  const endingBalance = input.endingBalanceUsd;
  const endingEquity = endingBalance.add(input.openPnlUsd);
  const returnPct = startBal.gt(0)
    ? endingBalance.sub(startBal).div(startBal).mul(100)
    : D(0);

  // Explicit reconciliation check: starting + netRealized - endingBalance should be 0
  const reconDiff = startBal.add(netRealizedPnl).sub(endingBalance);

  const n = closed.length;
  const winRatePct = n > 0 ? D(wins).mul(100).div(n) : null;
  const profitFactor =
    grossLossMag.gt(0) ? grossProfit.div(grossLossMag) : null;
  const expectancy = n > 0 ? netRealizedPnl.div(n) : null;
  const avgWin = wins > 0 ? sumWins.div(wins) : null;
  const avgLoss = losses > 0 ? sumLossesMag.div(losses).neg() : null;
  const avgR = rCount > 0 ? sumR.div(rCount) : null;
  const avgHolding = n > 0 ? totalHoldingSeconds / n : null;
  const totalRangeSec =
    input.rangeStartMs !== null && input.rangeEndMs !== null && input.rangeEndMs > input.rangeStartMs
      ? (input.rangeEndMs - input.rangeStartMs) / 1000
      : 0;
  const exposurePct =
    totalRangeSec > 0 ? Decimal.min(D(100), D(totalHoldingSeconds).div(totalRangeSec).mul(100)) : D(0);

  const stats: BacktestStats = {
    startingBalance: toExactString(startBal, 6),
    endingBalance: toExactString(endingBalance, 6),
    endingEquity: toExactString(endingEquity, 6),
    grossProfit: toExactString(grossProfit, 6),
    grossLoss: toExactString(grossLossMag, 6),
    totalCommission: toExactString(totalCommission, 6),
    totalSlippage: toExactString(totalSlippage, 6),
    totalFinancing: toExactString(totalFinancing, 6),
    totalCosts: toExactString(totalCosts, 6),
    netRealizedPnl: toExactString(netRealizedPnl, 6),
    openPnl: toExactString(input.openPnlUsd, 6),
    returnPct: toExactString(returnPct, 4),
    closedTrades: n,
    openTrades: open.length,
    wins,
    losses,
    breakevens,
    longCount,
    shortCount,
    winRatePct: winRatePct ? toExactString(winRatePct, 4) : null,
    winRateNote:
      n === 0
        ? "Undefined — no closed trades."
        : "100 × wins / all closed trades (including breakevens).",
    avgWinUsd: avgWin ? toExactString(avgWin, 6) : null,
    avgLossUsd: avgLoss ? toExactString(avgLoss, 6) : null,
    bestTradeUsd: best ? toExactString(best, 6) : null,
    worstTradeUsd: worst ? toExactString(worst, 6) : null,
    avgRealizedR: avgR ? toExactString(avgR, 4) : null,
    expectancyUsd: expectancy ? toExactString(expectancy, 6) : null,
    profitFactor: profitFactor ? toExactString(profitFactor, 4) : null,
    profitFactorNote:
      n === 0
        ? "Undefined — no closed trades."
        : grossLossMag.eq(0)
          ? "N/A — zero losing trades in sample."
          : "Sum of positive net trades ÷ absolute sum of negative net trades.",
    maxConsecutiveWins: maxWinStreak,
    maxConsecutiveLosses: maxLossStreak,
    avgHoldingSeconds: avgHolding !== null ? Math.round(avgHolding) : null,
    exposurePct: toExactString(exposurePct, 2),
    maxDrawdownEquityUsd: toExactString(input.maxDrawdownEquityUsd, 6),
    maxDrawdownEquityPct: toExactString(input.maxDrawdownEquityPct, 4),
    maxDrawdownClosedUsd: toExactString(input.maxDrawdownClosedUsd, 6),
    maxDrawdownClosedPct: toExactString(input.maxDrawdownClosedPct, 4),
    immediateStops,
    overRiskLosses,
    sameBarAmbiguities,
    meanEntrySpread: input.trades.length > 0 ? toExactString(spreadSum.div(input.trades.length), 6) : null,
    skippedSignalsCount: input.skipped.length,
    reconciliationDiffUsd: toExactString(reconDiff, 8),
  };

  // Breakdowns
  const makeBuckets = (
    keyFn: (t: TradeRecord) => { key: string; label: string }
  ): BreakdownBucket[] => {
    const map = new Map<
      string,
      { label: string; trades: number; wins: number; losses: number; be: number; net: Decimal; pos: Decimal; neg: Decimal; rSum: Decimal; rN: number }
    >();
    for (const t of closed) {
      const { key, label } = keyFn(t);
      const b = map.get(key) ?? {
        label,
        trades: 0,
        wins: 0,
        losses: 0,
        be: 0,
        net: D(0),
        pos: D(0),
        neg: D(0),
        rSum: D(0),
        rN: 0,
      };
      const net = D(t.netPnlUsd);
      b.trades++;
      b.net = b.net.add(net);
      if (net.gt("1e-9")) {
        b.wins++;
        b.pos = b.pos.add(net);
      } else if (net.lt("-1e-9")) {
        b.losses++;
        b.neg = b.neg.add(net.abs());
      } else b.be++;
      if (t.realizedR !== null) {
        b.rSum = b.rSum.add(t.realizedR);
        b.rN++;
      }
      map.set(key, b);
    }
    return [...map.entries()].map(([key, b]) => ({
      key,
      label: b.label,
      trades: b.trades,
      wins: b.wins,
      losses: b.losses,
      breakevens: b.be,
      winRatePct: b.trades > 0 ? Number(D(b.wins).mul(100).div(b.trades).toFixed(2)) : null,
      netPnl: Number(b.net.toFixed(4)),
      avgR: b.rN > 0 ? Number(b.rSum.div(b.rN).toFixed(3)) : null,
      profitFactor: b.neg.gt(0) ? Number(b.pos.div(b.neg).toFixed(3)) : null,
    }));
  };

  const monthMap = new Map<string, MonthlyHeatmapCell>();
  let runningMonthStart = startBal;
  for (const t of closed) {
    const ms = Date.parse(t.exitUtc ?? t.entryUtc);
    const p = getLocalParts(ms, "UTC");
    const key = `${p.year}-${String(p.month).padStart(2, "0")}`;
    const existing = monthMap.get(key) ?? {
      year: p.year,
      month: p.month,
      label: key,
      trades: 0,
      wins: 0,
      losses: 0,
      netPnl: 0,
      closingBalance: Number(t.runningBalanceUsd),
      returnPct: 0,
    };
    const net = D(t.netPnlUsd);
    existing.trades++;
    if (net.gt("1e-9")) existing.wins++;
    else if (net.lt("-1e-9")) existing.losses++;
    existing.netPnl = Number(D(existing.netPnl).add(net).toFixed(4));
    existing.closingBalance = Number(D(t.runningBalanceUsd).toFixed(4));
    monthMap.set(key, existing);
  }
  const byMonth = [...monthMap.values()]
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((m) => {
      const ret = runningMonthStart.gt(0)
        ? D(m.netPnl).div(runningMonthStart).mul(100)
        : D(0);
      runningMonthStart = D(m.closingBalance);
      return { ...m, returnPct: Number(ret.toFixed(2)) };
    });

  const dayOrder = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const byDayOfWeek = makeBuckets((t) => {
    const w = getLocalParts(Date.parse(t.entryUtc), input.displayTimezone).weekday;
    return { key: w, label: w };
  }).sort((a, b) => dayOrder.indexOf(a.key) - dayOrder.indexOf(b.key));

  const byHour = makeBuckets((t) => {
    const h = getLocalParts(Date.parse(t.entryUtc), input.displayTimezone).hour;
    const label = `${String(h).padStart(2, "0")}:00`;
    return { key: label, label };
  }).sort((a, b) => a.key.localeCompare(b.key));

  const bySession = makeBuckets((t) => {
    const s = classifySessionLabel(Date.parse(t.entryUtc));
    return { key: s, label: s };
  });

  const byDirection = makeBuckets((t) => ({
    key: t.side,
    label: t.side === "long" ? "Long" : "Short",
  }));

  const skipMap = new Map<string, { count: number; sample?: SkippedSignal }>();
  for (const s of input.skipped) {
    const cur = skipMap.get(s.category) ?? { count: 0, sample: s };
    cur.count++;
    skipMap.set(s.category, cur);
  }
  const skippedByCategory = [...skipMap.entries()]
    .map(([category, info]) => ({ category, count: info.count, sample: info.sample }))
    .sort((a, b) => b.count - a.count);

  return {
    stats,
    breakdowns: {
      byMonth,
      byDayOfWeek,
      byHour,
      bySession,
      byDirection,
      skippedByCategory,
    },
  };
}
