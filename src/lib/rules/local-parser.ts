import type {
  ClarificationQuestion,
  ClauseMapping,
  RuleDiffItem,
} from "@/lib/domain/types";
import {
  RULE_SCHEMA_VERSION,
  buildRuleSummaryRows,
  summarizeRules,
  validateStrategyRules,
  type StrategyRuleSet,
} from "./schema";
import { diffRuleSets } from "./diff";

export interface ParseResult {
  ok: boolean;
  parserMode: "local" | "gemini";
  parserModel: string | null;
  rules: StrategyRuleSet | null;
  clauses: ClauseMapping[];
  clarifications: ClarificationQuestion[];
  diff: RuleDiffItem[];
  summaryRows: { label: string; value: string }[];
  summaryLines: string[];
  notes: string[];
  warnings: string[];
  error?: string;
}

const WORD_NUMS: Record<string, string> = {
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  ten: "10",
  twenty: "20",
};

function normalizeText(raw: string): string {
  return raw
    .replace(/[–—]/g, "-")
    .replace(/[’‘]/g, "'")
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|twenty)\b/gi, (m) => {
      return WORD_NUMS[m.toLowerCase()] ?? m;
    });
}

function splitClauses(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Deterministic offline English rule translator + ambiguity detector.
 * Used when GEMINI_API_KEY is not configured OR to deterministically apply
 * follow-up edits like "Change the target to 2R and keep everything else the same".
 * Never executes user code, eval, SQL, or shell commands.
 */
export function parseEnglishLocally(
  text: string,
  previousRules?: StrategyRuleSet | null,
  followUpInstruction?: string | null
): ParseResult {
  const input = (followUpInstruction?.trim() ? followUpInstruction : text).trim();
  if (!input) {
    return {
      ok: false,
      parserMode: "local",
      parserModel: null,
      rules: null,
      clauses: [],
      clarifications: [
        {
          id: "empty_text",
          field: "text",
          question: "Describe your trading setup in plain English or pick an example.",
          options: ["Load Sweep + FVG acceptance example", "Load EMA 9/21 example"],
          reason: "No strategy text was provided.",
        },
      ],
      diff: [],
      summaryRows: [],
      summaryLines: [],
      notes: [],
      warnings: [],
      error: "Please enter a strategy description.",
    };
  }

  // Handle targeted follow-up edit on top of previousRules!
  if (followUpInstruction?.trim() && previousRules) {
    return applyFollowUpLocally(previousRules, followUpInstruction);
  }

  const norm = normalizeText(input);
  const lower = norm.toLowerCase();
  const clauses: ClauseMapping[] = [];
  const clarifications: ClarificationQuestion[] = [];
  const notes: string[] = [
    "Parsed with the deterministic offline rule reader (no Gemini API key needed for supported patterns).",
  ];

  // Reject clearly unsupported concepts visibly — never silently drop them!
  const unsupportedMatches = lower.match(
    /\b(nq|mnq|nas100|us100|spx|es1!|trailing(?: stop)?|partial(?:s| exit| tp)?|break[ -]?even|martingale|grid|order block\w*|macd|vwap|news filter|volume profile|divergence|multi[ -]?timeframe|htf|ltf|pips?)\b/g
  );
  if (unsupportedMatches) {
    const unique = [...new Set(unsupportedMatches)];
    for (const u of unique) {
      clauses.push({
        clause: u,
        mappedTo: null,
        status: "unsupported",
        note: `"${u}" is not supported by the deterministic engine. Index CFDs are never aliased to CME NQ futures.`,
      });
    }
    clarifications.push({
      id: "unsupported_terms",
      field: "unsupported",
      question: `Unsupported rule concept(s) detected: ${unique.join(", ")}. Remove or replace them with a supported rule.`,
      options: [
        "Use XAUUSD, EURUSD, GBPUSD or XAGUSD",
        "Use fixed USD distances instead of pips",
        "Use single timeframe and full exit at TP/SL",
      ],
      reason: "TickDesk never silently ignores or simplifies a required clause.",
    });
  }

  // Symbol (Bybit live linear perpetuals + spot CSV compatibility)
  let symbol: StrategyRuleSet["symbol"] = "XAUUSDT";
  let symbolExplicit = false;
  if (/\bxauusdt\b/.test(lower)) {
    symbol = "XAUUSDT";
    symbolExplicit = true;
  } else if (/\bxauusd\b/.test(lower)) {
    symbol = "XAUUSD";
    symbolExplicit = true;
  } else if (/\bxautusdt\b|\bxaut\b/.test(lower)) {
    symbol = "XAUTUSDT";
    symbolExplicit = true;
  } else if (/\bpaxgusdt\b|\bpaxg\b/.test(lower)) {
    symbol = "PAXGUSDT";
    symbolExplicit = true;
  } else if (/\bxagusdt\b/.test(lower)) {
    symbol = "XAGUSDT";
    symbolExplicit = true;
  } else if (/\bxagusd\b|\bsilver\b/.test(lower)) {
    symbol = "XAGUSD";
    symbolExplicit = true;
  } else if (/\bbtcusdt\b|\bbitcoin\b|\bbtc\b/.test(lower)) {
    symbol = "BTCUSDT";
    symbolExplicit = true;
  } else if (/\bethusdt\b|\bethereum\b|\beth\b/.test(lower)) {
    symbol = "ETHUSDT";
    symbolExplicit = true;
  } else if (/\bgold\b/.test(lower)) {
    symbol = "XAUUSDT";
    symbolExplicit = true;
  } else if (/\beurusd\b|\beur\/usd\b/.test(lower)) {
    symbol = "EURUSD";
    symbolExplicit = true;
  } else if (/\bgbpusd\b|\bgbp\/usd\b/.test(lower)) {
    symbol = "GBPUSD";
    symbolExplicit = true;
  }
  clauses.push({
    clause: symbolExplicit ? `Market: ${symbol}` : "Market omitted",
    mappedTo: "symbol",
    status: symbolExplicit ? "mapped" : "unresolved",
    note: symbolExplicit ? `Using ${symbol}.` : "No instrument specified.",
  });

  // Timeframe
  let timeframe: StrategyRuleSet["timeframe"] = "5m";
  let tfExplicit = false;
  const tfMatch = /\b(1|5|15|30)[ -]*(?:m|min|minute)s?\b|\b(1|4)[ -]*(?:h|hr|hour)s?\b|\b(1d|daily)\b/.exec(lower);
  if (tfMatch) {
    tfExplicit = true;
    if (tfMatch[1]) timeframe = `${tfMatch[1]}m` as StrategyRuleSet["timeframe"];
    else if (tfMatch[2]) timeframe = `${tfMatch[2]}h` as StrategyRuleSet["timeframe"];
    else timeframe = "1D";
  } else {
    const shortTf = /\bm(1|5|15|30)\b|\bh(1|4)\b/.exec(lower);
    if (shortTf) {
      tfExplicit = true;
      timeframe = shortTf[1] ? (`${shortTf[1]}m` as StrategyRuleSet["timeframe"]) : (`${shortTf[2]}h` as StrategyRuleSet["timeframe"]);
    }
  }
  clauses.push({
    clause: tfExplicit ? `Timeframe: ${timeframe}` : "Timeframe omitted",
    mappedTo: "timeframe",
    status: tfExplicit ? "mapped" : "unresolved",
    note: tfExplicit ? `Completed ${timeframe} candles.` : "No candle timeframe specified.",
  });

  // Price basis
  let priceBasis: StrategyRuleSet["priceBasis"] = "bid";
  let basisExplicit = false;
  if (/\bbid[ -]*(?:candles?|bars?|chart|prices?)\b/.test(lower)) {
    priceBasis = "bid";
    basisExplicit = true;
  } else if (/\bask[ -]*(?:candles?|bars?|chart|prices?)\b/.test(lower)) {
    priceBasis = "ask";
    basisExplicit = true;
  } else if (/\bmid[ -]*(?:candles?|bars?|chart|prices?)\b/.test(lower)) {
    priceBasis = "mid";
    basisExplicit = true;
  }

  // Direction
  let direction: StrategyRuleSet["direction"] = "long";
  let directionExplicit = false;
  if (/\bboth directions?\b|\blong and short\b|\blongs? and shorts?\b|\breverse\b/.test(lower)) {
    direction = "both";
    directionExplicit = true;
  } else if (/\blongs? only\b|\bonly longs?\b|\btrade long\b|\bgo long\b|\bbuy\b/.test(lower)) {
    direction = "long";
    directionExplicit = true;
  } else if (/\bshorts? only\b|\bonly shorts?\b|\btrade short\b|\bgo short\b|\bsell\b/.test(lower)) {
    direction = "short";
    directionExplicit = true;
  }

  // Detect ambiguous terms explicitly (especially "Buy after a liquidity sweep at mid"!)
  const hasSweepWord = /\b(?:liquidity )?sweep(?:s|ed|ing)?\b|\bstop hunt\b|\bliquidity grab\b/.test(lower);
  const hasFvgWord = /\bfvgs?\b|\bfair[ -]?value[ -]?gaps?\b|\bthird candle low is above the first candle high\b/.test(lower);
  const hasAtMidAmbiguous = /\bat mid\b/.test(lower) && !hasFvgWord && !/\bmid[ -]*candles?\b/.test(lower);
  const hasAllLiquidity = /\ball liquidity\b/.test(lower);
  const hasStrongCandle = /\bstrong candle\b|\bstrong close\b|\bdisplacement candle\b/.test(lower);
  const hasEmaCross = /\bema\b/.test(lower) && /\bcross(?:es|ed|over|ing)?\b/.test(lower);
  const hasSmaCross = /\bsma\b/.test(lower) && /\bcross(?:es|ed|over|ing)?\b/.test(lower);
  const hasRsi = /\brsi\b/.test(lower);
  const hasBreakout = /\bbreakout\b|\bclose outside\b|\bbreaks? out\b/.test(lower);

  const lookbackMatch = /(?:previous|prior|last|past)\s+(\d+)\s+(?:completed\s+|closed\s+)?(?:bars?|candles?|highs?|lows?)/.exec(lower);
  const priorDaySweep = /\bprevious day\b|\bprior day\b|\bpdh\b|\bpdl\b/.test(lower);
  const swingSweep = /\bswing (?:low|high|point)\b/.test(lower);

  if (hasAtMidAmbiguous) {
    clarifications.push({
      id: "ambiguous_mid",
      field: "entry.orderType",
      question:
        "What does 'at mid' mean? TickDesk distinguishes a gap's 50% midpoint limit from bid/ask mid price (orders never fill at bid/ask mid).",
      options: [
        "50% midpoint limit inside a confirmed 3-candle FVG",
        "Market entry on next executable ask quote (long) / bid quote (short)",
      ],
      reason: "'at mid' is ambiguous between FVG 50% retracement and bid/ask midpoint.",
    });
    clauses.push({
      clause: "at mid",
      mappedTo: null,
      status: "unresolved",
      note: "Ambiguous: specify FVG 50% midpoint limit vs market on next ask/bid quote.",
    });
  }

  if (hasAllLiquidity) {
    clarifications.push({
      id: "ambiguous_all_liquidity",
      field: "sequence.0",
      question: "Which exact level counts as 'all liquidity'?",
      options: ["Prior 20 completed bars low/high", "Prior trading day high/low", "Confirmed swing (2L/2R)"],
      reason: "'all liquidity' is discretionary and cannot be backtested without an exact rule.",
    });
  }

  if (hasStrongCandle) {
    clarifications.push({
      id: "ambiguous_strong_candle",
      field: "sequence",
      question: "How should 'strong candle' be quantified?",
      options: ["Body >= 65% of candle range", "Range >= 1.5× ATR(14)", "Close beyond previous candle high/low"],
      reason: "Discretionary term requires a numeric threshold.",
    });
  }

  if (!tfExplicit) {
    clarifications.push({
      id: "missing_timeframe",
      field: "timeframe",
      question: "Which candle timeframe should signals run on?",
      options: ["1m", "5m", "15m", "30m", "1h", "4h", "1D"],
      reason: "Required to construct completed signal bars.",
    });
  }

  if (hasSweepWord && !lookbackMatch && !priorDaySweep && !swingSweep) {
    clarifications.push({
      id: "missing_sweep_reference",
      field: "sequence.0.lookbackBars",
      question: "Which level must be swept (and does it need to close back inside to reclaim)?",
      options: [
        "Lowest low of previous 20 completed bars with close back above",
        "Previous day low/high with close back inside",
        "Confirmed swing point (2 bars left / 2 bars right)",
      ],
      reason: "A liquidity sweep requires an exact reference range.",
    });
    clauses.push({
      clause: "liquidity sweep",
      mappedTo: null,
      status: "unresolved",
      note: "Missing lookback bars or level definition (e.g. previous 20 completed bars).",
    });
  }

  if (/\bmss\b|\bmarket structure shift\b/.test(lower) && !/\bno mss\b|\bwithout mss\b|\bmss off\b/.test(lower)) {
    if (!/opposite|pre-sweep|swing/.test(lower)) {
      clarifications.push({
        id: "ambiguous_mss",
        field: "requireMss",
        question: "How should MSS (Market Structure Shift) be defined?",
        options: [
          "Close beyond opposite pre-sweep range extreme",
          "Close beyond last confirmed swing (2L/2R)",
          "No MSS filter",
        ],
        reason: "MSS has multiple definitions across traders.",
      });
    }
  }

  // Stop detection
  const fixedStopMatch =
    /\bfixed stop(?: distance| loss)?(?: of| at| is)?\s*\$?\s*(\d+(?:\.\d+)?)\b/.exec(lower) ||
    /\bsl\s+\$?\s*(\d+(?:\.\d+)?)\b/.exec(lower);
  const sweepStopMatch = /\bstop(?: loss)?\s+(?:(\d+)\s+ticks?\s+)?(?:below|above|at)\s+(?:the\s+)?sweep\b/.exec(lower);
  const maxStopMatch =
    /\b(?:max(?:imum)?\s+(?:stop|sl)(?:\s+distance)?|entry-to-stop distance exceeds|stop exceeds|skip if(?: the)?(?: planned)?(?: entry-to-stop)? distance exceeds)\s*\$?\s*(\d+(?:\.\d+)?)\b/.exec(lower);

  if (!fixedStopMatch && !sweepStopMatch && !/\bstop\b|\bsl\b/.test(lower)) {
    clarifications.push({
      id: "missing_stop",
      field: "stop.mode",
      question: "Where should the stop loss be placed?",
      options: [
        "1 tick below sweep low (or above sweep high)",
        "Fixed $0.50 distance",
        "Fixed $2.00 distance",
        "1.5× ATR(14)",
      ],
      reason: "Every trade requires a deterministic stop loss for risk sizing.",
    });
  }

  // Target detection
  const rTargetMatch =
    /\btarget\s+(\d+(?:\.\d+)?)\s*r\b/.exec(lower) ||
    /\b(\d+(?:\.\d+)?)\s*r\s+target\b/.exec(lower) ||
    /\b1\s*:\s*(\d+(?:\.\d+)?)\b/.exec(lower);
  if (!rTargetMatch && !/\btake profit\b|\btp\b/.test(lower)) {
    clarifications.push({
      id: "missing_target",
      field: "target.rMultiple",
      question: "What profit target should close the trade?",
      options: ["1R from fill", "1.5R from fill", "2R from fill", "3R from fill"],
      reason: "No reward-to-risk target was found.",
    });
  }

  // Risk & balance
  const riskMatch = /\brisk(?:ing)?\s*\$?\s*(\d+(?:\.\d+)?)\b/.exec(lower);
  const balanceMatch = /(?:from|starting(?: balance)?(?: of| with)?|balance(?: of)?|account(?: of)?)\s*\$?\s*(\d+(?:\.\d+)?)\b/.exec(lower);
  const dailyMatch = /\bmax(?:imum)?\s+(\d+)\s+trades?\s*(?:per day|a day|daily)\b/.exec(lower);

  // Build sequence
  const sequence: StrategyRuleSet["sequence"] = [];
  let entryOrder: StrategyRuleSet["entry"] = {
    orderType: "market",
    fvgRetraceFraction: 0.5,
    limitOffsetPrice: 0,
    expiryBars: 3,
    invalidateOnSweepBreach: true,
  };
  let requireMss = false;
  if (/\bno mss\b|\bwithout mss\b|\bmss off\b/.test(lower)) {
    requireMss = false;
  } else if (/\brequire mss\b|\bwith mss\b/.test(lower)) {
    requireMss = true;
  }

  if (hasSweepWord) {
    const lookback = lookbackMatch ? Number(lookbackMatch[1]) : 20;
    const ref: "rolling_lookback" | "prior_day" | "confirmed_swing" = priorDaySweep
      ? "prior_day"
      : swingSweep
        ? "confirmed_swing"
        : "rolling_lookback";
    sequence.push({
      id: "step_sweep",
      label: "Sweep",
      maxBarsAfterPrev: null,
      condition: {
        type: "liquidity_sweep_reclaim",
        reference: ref,
        lookbackBars: lookback,
        direction: direction === "short" ? "bearish" : direction === "both" ? "both" : "bullish",
        swingLeftBars: 2,
        swingRightBars: 2,
        sessionWindow: "07:00-11:00",
        sessionTimezone: "Europe/London",
      },
    });
    if (lookbackMatch || priorDaySweep || swingSweep) {
      clauses.push({
        clause: `Sweep (${ref === "rolling_lookback" ? `prev ${lookback} bars` : ref}) with reclaim`,
        mappedTo: "sequence[0]",
        status: "mapped",
        note: "Requires wick beyond level and close back inside on the same completed bar.",
      });
    }
  }

  if (hasFvgWord) {
    const confirmMatch = /\bwithin(?: the next)?\s+(\d+)\s+(?:completed\s+|closed\s+)?(?:bars?|candles?)\b/.exec(lower);
    const maxBars = confirmMatch ? Number(confirmMatch[1]) : 5;
    const fvgDir = /\bbullish\b/.test(lower)
      ? "bullish"
      : /\bbearish\b/.test(lower)
        ? "bearish"
        : direction === "short"
          ? "bearish"
          : direction === "long"
            ? "bullish"
            : "both";
    const allThreeAfter = /\ball\s+3\s+(?:candles?|bars?)\s+must\s+follow\b|\bstrictly\s+after\b/.test(lower) || hasSweepWord;
    sequence.push({
      id: "step_fvg",
      label: "Gap",
      maxBarsAfterPrev: sequence.length > 0 ? maxBars : null,
      condition: {
        type: "fvg_three_candle",
        direction: fvgDir,
        minGapWidth: 0,
        allThreeBarsAfterPrev: allThreeAfter,
        requireMss,
      },
    });
    const isMidpoint =
      /\bhalfway\b|\b50\s*%\b|\bmidpoint\b|\bmiddle of the gap\b|\bbuy limit\b|\bsell limit\b/.test(lower);
    const expiryMatch = /\bcancel after\s+(\d+)\s+(?:more\s+)?(?:bars?|candles?)\b|\bexpire[sd]? (?:after|in)\s+(\d+)\s+(?:bars?|candles?)\b/.exec(lower);
    const expiryBars = expiryMatch ? Number(expiryMatch[1] ?? expiryMatch[2]) : 3;
    entryOrder = isMidpoint
      ? {
          orderType: "fvg_midpoint_limit",
          fvgRetraceFraction: 0.5,
          limitOffsetPrice: 0,
          expiryBars,
          invalidateOnSweepBreach: true,
        }
      : {
          orderType: "market",
          fvgRetraceFraction: 0.5,
          limitOffsetPrice: 0,
          expiryBars: 1,
          invalidateOnSweepBreach: false,
        };
    clauses.push({
      clause: `3-candle ${fvgDir} FVG${sequence.length > 1 ? ` within ${maxBars} bars` : ""}`,
      mappedTo: `sequence[${sequence.length - 1}]`,
      status: "mapped",
      note: allThreeAfter ? "All 3 candles strictly follow the sweep bar." : "Confirmed after candle 3 closes.",
    });
  } else if (hasEmaCross || hasSmaCross) {
    const nums = [...lower.matchAll(/\b(\d+)\s*(?:ema|sma)\b|\b(?:ema|sma)\s*(\d+)\b/g)].map((m) =>
      Number(m[1] ?? m[2])
    );
    const fast = nums[0] ?? 9;
    const slow = nums[1] ?? 21;
    const ordered = fast < slow ? [fast, slow] : [slow, fast];
    const kind = hasSmaCross ? "sma_cross" : "ema_cross";
    sequence.push({
      id: "step_ma",
      label: hasSmaCross ? "SMA Cross" : "EMA Cross",
      maxBarsAfterPrev: null,
      condition: {
        type: kind,
        fastPeriod: ordered[0]!,
        slowPeriod: ordered[1]!,
        direction: direction === "short" ? "bearish" : "bullish",
      },
    });
    clauses.push({
      clause: `${kind.toUpperCase()} ${ordered[0]}/${ordered[1]}`,
      mappedTo: "sequence[0]",
      status: "mapped",
      note: "Triggered on completed bar close; mirrors automatically when direction is both.",
    });
  } else if (hasRsi) {
    const pMatch = /\brsi\s*\(?(\d+)\)?/.exec(lower);
    const period = pMatch ? Number(pMatch[1]) : 14;
    const levels = /\babove\s+(\d+(?:\.\d+)?)\s+(?:or|and)\s+below\s+(\d+(?:\.\d+)?)\b/.exec(lower);
    const lowerLevel = levels ? Number(levels[1]) : 30;
    const upperLevel = levels ? Number(levels[2]) : 70;
    sequence.push({
      id: "step_rsi",
      label: "RSI",
      maxBarsAfterPrev: null,
      condition: {
        type: "rsi_cross",
        period,
        lower: lowerLevel,
        upper: upperLevel,
        mode: "recross_band",
      },
    });
    clauses.push({
      clause: `Wilder RSI(${period}) ${lowerLevel}/${upperLevel}`,
      mappedTo: "sequence[0]",
      status: "mapped",
      note: "Cross back above lower (long) or back below upper (short).",
    });
  } else if (hasBreakout) {
    const n = lookbackMatch ? Number(lookbackMatch[1]) : 20;
    sequence.push({
      id: "step_breakout",
      label: "Breakout",
      maxBarsAfterPrev: null,
      condition: {
        type: "range_breakout",
        lookbackBars: n,
        reference: "rolling_lookback",
        direction: direction === "both" ? "both" : direction === "long" ? "bullish" : "bearish",
      },
    });
    clauses.push({
      clause: `${n}-bar range breakout`,
      mappedTo: "sequence[0]",
      status: "mapped",
      note: "Close outside the previous completed N bars.",
    });
  } else if (sequence.length === 0) {
    clarifications.push({
      id: "missing_setup",
      field: "sequence",
      question: "What entry setup should trigger a trade?",
      options: [
        "Liquidity sweep + FVG",
        "EMA 9/21 crossover",
        "20-bar range breakout",
        "Wilder RSI 14 reversal",
      ],
      reason: "No supported entry condition was detected.",
    });
  }

  // Session parsing
  let session: StrategyRuleSet["session"] = {
    timezone: "UTC",
    window: "00:00-24:00",
    label: "All sessions",
  };
  const winMatch = /\b(\d{1,2}:\d{2})\s*(?:-|to|until)\s*(\d{1,2}:\d{2})\b/.exec(lower);
  if (winMatch) {
    const start = winMatch[1]!.padStart(5, "0");
    const end = winMatch[2]!.padStart(5, "0");
    const tz = /\bnew york\b|\bny\b/.test(lower)
      ? "America/New_York"
      : /\blondon\b/.test(lower)
        ? "Europe/London"
        : /\bist\b|\bkolkata\b|\bindia\b/.test(lower)
          ? "Asia/Kolkata"
          : "UTC";
    session = {
      timezone: tz,
      window: `${start}-${end}`,
      label: `${start}-${end} ${tz.split("/").pop()}`,
    };
  }

  // Trend EMA filter if explicitly mentioned alongside another setup
  const filters: StrategyRuleSet["filters"] = [];
  const trendMatch = /\btrend\s+(?:ema\s+)?(\d+)\b|\babove\s+(?:the\s+)?ema\s+(\d+)\b/.exec(lower);
  if (trendMatch) {
    const period = Number(trendMatch[1] ?? trendMatch[2]);
    filters.push({
      type: "ma_compare",
      kind: "ema",
      period,
      relation: "close_above",
    });
    clauses.push({
      clause: `Trend filter EMA ${period}`,
      mappedTo: "filters[0]",
      status: "mapped",
      note: "Long above EMA, short below EMA.",
    });
  }

  // Stop configuration
  let stop: StrategyRuleSet["stop"];
  if (fixedStopMatch) {
    stop = {
      mode: "fixed_distance",
      offsetPrice: 0,
      offsetTicks: 0,
      fixedDistancePrice: Number(fixedStopMatch[1]),
      atrPeriod: 14,
      atrMultiple: 1.5,
      maxDistancePrice: maxStopMatch ? Number(maxStopMatch[1]) : 0,
    };
    clauses.push({
      clause: `Fixed stop ${fixedStopMatch[1]}`,
      mappedTo: "stop",
      status: "mapped",
      note: "Fixed distance from entry price.",
    });
  } else {
    const ticks = sweepStopMatch?.[1] ? Number(sweepStopMatch[1]) : 1;
    stop = {
      mode: hasSweepWord ? "sweep_extreme" : "signal_extreme",
      offsetPrice: 0,
      offsetTicks: ticks,
      fixedDistancePrice: 0.5,
      atrPeriod: 14,
      atrMultiple: 1.5,
      maxDistancePrice: maxStopMatch ? Number(maxStopMatch[1]) : 0,
    };
    if (sweepStopMatch) {
      clauses.push({
        clause: `Stop ${ticks} tick${ticks === 1 ? "" : "s"} beyond sweep`,
        mappedTo: "stop",
        status: "mapped",
        note: "Anchored strictly to the sweep candle wick; never moved to satisfy cap.",
      });
    }
  }
  if (maxStopMatch) {
    clauses.push({
      clause: `Max stop distance $${maxStopMatch[1]}`,
      mappedTo: "stop.maxDistancePrice",
      status: "mapped",
      note: "Filter only: oversized setups are skipped and logged.",
    });
  }

  // Target
  const rMultiple = rTargetMatch ? Number(rTargetMatch[1]) : 1.0;
  if (rTargetMatch) {
    clauses.push({
      clause: `Target ${rMultiple}R`,
      mappedTo: "target",
      status: "mapped",
      note: "Measured from fill price relative to entry-to-stop distance.",
    });
  }

  // Risk & balance
  const riskPerTradeUsd = riskMatch ? Number(riskMatch[1]) : 1.0;
  const startingBalanceUsd = balanceMatch ? Number(balanceMatch[1]) : 100.0;
  const ignoreActive = !/allow overlapping|multiple positions/.test(lower);
  if (!riskMatch) notes.push("Default risk per trade: $1.00 USD.");
  if (!balanceMatch) notes.push("Default starting balance: $100.00 USD.");
  if (!basisExplicit) notes.push("Default signal price basis: bid candles (fills always use ask for buys / bid for sells).");
  if (!directionExplicit) notes.push("Default direction: long only.");

  // If there are ANY unresolved clarifications, return them WITHOUT unlocking execution!
  if (clarifications.length > 0 || sequence.length === 0) {
    return {
      ok: false,
      parserMode: "local",
      parserModel: null,
      rules: null,
      clauses,
      clarifications,
      diff: [],
      summaryRows: [],
      summaryLines: [],
      notes,
      warnings: [],
    };
  }

  const candidate: StrategyRuleSet = {
    schemaVersion: RULE_SCHEMA_VERSION,
    symbol,
    timeframe,
    priceBasis,
    direction,
    session,
    sequence,
    filters,
    invalidation: null,
    requireMss,
    entry: entryOrder,
    stop,
    target: {
      mode: "r_multiple",
      rMultiple,
      fixedDistancePrice: 1.0,
    },
    risk: {
      startingBalanceUsd,
      riskPerTradeUsd,
      maxOpenPositions: 1,
      ignoreSignalsWhileActive: ignoreActive,
      maxTradesPerDay: dailyMatch ? Number(dailyMatch[1]) : 0,
      theoreticalSizing: false,
      /** Default null uses instrument spec (e.g., 5% = 20:1); editable in Account & Risk -> Edit. */
      marginRateOverride: symbol.startsWith("XA") && startingBalanceUsd <= 250 ? 0.005 : null,
      accountCurrency: "USD",
      conversionRateToUsd: 1,
    },
    costs: {
      commissionPerUnitUsd: 0,
      slippagePrice: 0,
      dailyFinancingPerUnitUsd: 0,
      maxSpreadPrice: 0,
      candleModeSpreadPrice: 0.1,
      liquidateAtEnd: false,
    },
    unresolvedClauses: [],
  };

  // Check clause coverage summary for transparency
  if (clauses.length === 0) {
    for (const c of splitClauses(norm)) {
      clauses.push({
        clause: c.slice(0, 100),
        mappedTo: "rules",
        status: "mapped",
        note: "Mapped to rule set.",
      });
    }
  }

  const checked = validateStrategyRules(candidate);
  if (!checked.ok) {
    return {
      ok: false,
      parserMode: "local",
      parserModel: null,
      rules: null,
      clauses,
      clarifications: checked.issues.map((i, idx) => ({
        id: `val_${idx}`,
        field: i.path,
        question: i.message,
        options: [],
        reason: "Rule validation failed.",
      })),
      diff: [],
      summaryRows: [],
      summaryLines: [],
      notes,
      warnings: [],
      error: checked.issues.map((i) => i.message).join(" "),
    };
  }

  const diff = previousRules ? diffRuleSets(previousRules, checked.rules) : [];
  return {
    ok: true,
    parserMode: "local",
    parserModel: null,
    rules: checked.rules,
    clauses,
    clarifications: [],
    diff,
    summaryRows: buildRuleSummaryRows(checked.rules),
    summaryLines: summarizeRules(checked.rules).lines,
    notes,
    warnings: checked.warnings.map((w) => w.message),
  };
}

function applyFollowUpLocally(
  prev: StrategyRuleSet,
  instructionRaw: string
): ParseResult {
  const norm = normalizeText(instructionRaw);
  const lower = norm.toLowerCase();
  const next: StrategyRuleSet = structuredClone(prev);
  const changes: string[] = [];

  const targetR =
    /\b(?:target|tp|rr|reward(?: to risk)?)\s*(?:to|is|=|at)?\s*(\d+(?:\.\d+)?)\s*r\b/.exec(lower) ||
    /\b(\d+(?:\.\d+)?)\s*r\b/.exec(lower);
  if (targetR) {
    next.target.mode = "r_multiple";
    next.target.rMultiple = Number(targetR[1]);
    changes.push(`Target set to ${targetR[1]}R`);
  }

  const maxSl = /\b(?:max(?:imum)?\s+(?:stop|sl)(?:\s+distance)?|cap)\s*(?:to|is|=|at)?\s*\$?\s*(\d+(?:\.\d+)?)\b/.exec(lower);
  if (maxSl) {
    next.stop.maxDistancePrice = Number(maxSl[1]);
    changes.push(`Max stop cap set to $${maxSl[1]}`);
  }

  const riskMatch = /\brisk\s*(?:per trade)?\s*(?:to|is|=|at)?\s*\$?\s*(\d+(?:\.\d+)?)\b/.exec(lower);
  if (riskMatch) {
    next.risk.riskPerTradeUsd = Number(riskMatch[1]);
    changes.push(`Risk per trade set to $${riskMatch[1]}`);
  }

  const balMatch = /\b(?:starting )?balance\s*(?:to|is|=|at)?\s*\$?\s*(\d+(?:\.\d+)?)\b/.exec(lower);
  if (balMatch) {
    next.risk.startingBalanceUsd = Number(balMatch[1]);
    changes.push(`Starting balance set to $${balMatch[1]}`);
  }

  const expiryMatch = /\b(?:expiry|cancel after|expire after)\s*(?:to|is|=|at)?\s*(\d+)\s*(?:bars?|candles?)?\b/.exec(lower);
  if (expiryMatch) {
    next.entry.expiryBars = Number(expiryMatch[1]);
    changes.push(`Limit expiry set to ${expiryMatch[1]} bars`);
  }

  const dirMatch = /\b(long only|short only|both directions?)\b/.exec(lower);
  if (dirMatch) {
    next.direction = dirMatch[1]!.startsWith("long")
      ? "long"
      : dirMatch[1]!.startsWith("short")
        ? "short"
        : "both";
    changes.push(`Direction set to ${next.direction}`);
  }

  if (/\benable mss\b|\brequire mss\b|\bturn mss on\b/.test(lower)) {
    next.requireMss = true;
    changes.push("MSS filter enabled");
  } else if (/\bdisable mss\b|\bno mss\b|\bturn mss off\b/.test(lower)) {
    next.requireMss = false;
    changes.push("MSS filter disabled");
  }

  const tfMatch = /\b(1m|5m|15m|30m|1h|4h|1d)\b/i.exec(lower);
  if (tfMatch) {
    const val = tfMatch[1]!;
    next.timeframe = (val.toLowerCase() === "1d" ? "1D" : val.toLowerCase()) as StrategyRuleSet["timeframe"];
    changes.push(`Timeframe set to ${next.timeframe}`);
  }

  const commMatch = /\bcommission\s*(?:to|is|=|at)?\s*\$?\s*(\d+(?:\.\d+)?)\b/.exec(lower);
  if (commMatch) {
    next.costs.commissionPerUnitUsd = Number(commMatch[1]);
    changes.push(`Commission set to $${commMatch[1]}/unit`);
  }

  const slipMatch = /\bslippage\s*(?:to|is|=|at)?\s*\$?\s*(\d+(?:\.\d+)?)\b/.exec(lower);
  if (slipMatch) {
    next.costs.slippagePrice = Number(slipMatch[1]);
    changes.push(`Slippage set to ${slipMatch[1]}`);
  }

  if (changes.length === 0) {
    return {
      ok: false,
      parserMode: "local",
      parserModel: null,
      rules: null,
      clauses: [{ clause: instructionRaw, mappedTo: null, status: "unresolved", note: "Could not map follow-up instruction offline." }],
      clarifications: [
        {
          id: "followup_unclear",
          field: "followUp",
          question:
            "Try a specific change such as 'Change the target to 2R and keep everything else the same', 'Set max stop to $0.75', 'Set expiry to 5 bars', or edit the fields manually.",
          options: ["Change the target to 2R", "Change risk to $2", "Set expiry to 5 bars"],
          reason: "Offline follow-up parser only applies explicit rule updates.",
        },
      ],
      diff: [],
      summaryRows: [],
      summaryLines: [],
      notes: ["Configure GEMINI_API_KEY for free-form natural language follow-ups."],
      warnings: [],
    };
  }

  const checked = validateStrategyRules(next);
  if (!checked.ok) {
    return {
      ok: false,
      parserMode: "local",
      parserModel: null,
      rules: null,
      clauses: [],
      clarifications: checked.issues.map((i, idx) => ({
        id: `fv_${idx}`,
        field: i.path,
        question: i.message,
        options: [],
        reason: "Updated rule failed validation.",
      })),
      diff: [],
      summaryRows: [],
      summaryLines: [],
      notes: [],
      warnings: [],
      error: checked.issues.map((i) => i.message).join(" "),
    };
  }

  const diff = diffRuleSets(prev, checked.rules);
  return {
    ok: true,
    parserMode: "local",
    parserModel: null,
    rules: checked.rules,
    clauses: changes.map((c) => ({
      clause: instructionRaw,
      mappedTo: "follow_up",
      status: "mapped",
      note: c,
    })),
    clarifications: [],
    diff,
    summaryRows: buildRuleSummaryRows(checked.rules),
    summaryLines: summarizeRules(checked.rules).lines,
    notes: [`Follow-up applied: ${changes.join("; ")}. All other rules kept unchanged.`],
    warnings: checked.warnings.map((w) => w.message),
  };
}
