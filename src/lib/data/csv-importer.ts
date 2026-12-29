import crypto from "node:crypto";
import type { Candle, SymbolCode, Tick, Timeframe } from "@/lib/domain/types";
import { getInstrument, TIMEFRAME_MS } from "@/lib/domain/instruments";
import { getLocalParts, isValidTimeZone } from "@/lib/domain/time";

export type CsvDelimiter = "," | ";" | "\t";

export interface CsvColumnMapping {
  timestamp: number;
  bid?: number;
  ask?: number;
  bidVol?: number;
  askVol?: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
}

export interface CsvPreview {
  delimiter: CsvDelimiter;
  headers: string[];
  sampleRows: string[][];
  detectedMode: "tick" | "approximate_candle" | "unknown";
  suggestedMapping: Partial<CsvColumnMapping>;
  totalPreviewLines: number;
}

export function detectDelimiter(headerLine: string): CsvDelimiter {
  const candidates: CsvDelimiter[] = [",", ";", "\t"];
  let best: CsvDelimiter = ",";
  let bestCount = -1;
  for (const c of candidates) {
    const count = headerLine.split(c).length - 1;
    if (count > bestCount) {
      bestCount = count;
      best = c;
    }
  }
  return best;
}

export function splitCsvLine(line: string, delimiter: CsvDelimiter): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function normHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function previewCsvText(text: string): CsvPreview {
  const clean = text.replace(/^\uFEFF/, "");
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const headerLine = lines[0] ?? "";
  const delimiter = detectDelimiter(headerLine);
  const headers = headerLine ? splitCsvLine(headerLine, delimiter) : [];
  const sampleRows = lines.slice(1, 6).map((l) => splitCsvLine(l, delimiter));

  const map: Partial<CsvColumnMapping> = {};
  const findIdx = (names: string[]): number | undefined => {
    for (let i = 0; i < headers.length; i++) {
      const k = normHeader(headers[i] ?? "");
      if (names.includes(k)) return i;
    }
    return undefined;
  };

  map.timestamp = findIdx([
    "utctime",
    "gmttime",
    "timestamp",
    "timestampms",
    "timestamputc",
    "time",
    "datetime",
    "date",
    "localtime",
  ]);
  map.bid = findIdx(["bid", "bidprice"]);
  map.ask = findIdx(["ask", "askprice"]);
  map.bidVol = findIdx(["bidvolume", "bidvol", "volume"]);
  map.askVol = findIdx(["askvolume", "askvol"]);
  map.open = findIdx(["open", "bidopen"]);
  map.high = findIdx(["high", "bidhigh"]);
  map.low = findIdx(["low", "bidlow"]);
  map.close = findIdx(["close", "bidclose"]);
  map.volume = findIdx(["volume", "vol"]);

  const detectedMode: CsvPreview["detectedMode"] =
    map.bid !== undefined && map.ask !== undefined
      ? "tick"
      : map.open !== undefined &&
          map.high !== undefined &&
          map.low !== undefined &&
          map.close !== undefined
        ? "approximate_candle"
        : "unknown";

  return {
    delimiter,
    headers,
    sampleRows,
    detectedMode,
    suggestedMapping: map,
    totalPreviewLines: lines.length,
  };
}

/**
 * Parses timestamps in UTC or confirmed IANA timezone:
 * - Epoch seconds (10 digits) or milliseconds (13 digits)
 * - Dukascopy format: `DD.MM.YYYY HH:MM:SS.mmm` or `YYYY.MM.DD HH:MM:SS.mmm`
 * - ISO-8601 (with or without explicit offset)
 */
export function parseCsvTimestamp(raw: string, confirmedTimezone = "UTC"): number {
  const s = raw.trim().replace(/ GMT$/i, "").replace(/ UTC$/i, "").trim();
  if (/^\d{10}$/.test(s)) return Number(s) * 1000;
  if (/^\d{13}$/.test(s)) return Number(s);

  // If explicit timezone offset (Z or ±HH:MM) is embedded, trust it directly.
  if (/(?:Z|[+-]\d{2}:\d{2})$/i.test(s)) {
    const ms = Date.parse(s);
    if (Number.isFinite(ms)) return ms;
  }

  // Normalize Dukascopy dot-separated date formats
  let isoCandidate = s;
  const dmy = /^(\d{2})[./-](\d{2})[./-](\d{4})[ T](.+)$/.exec(s);
  if (dmy) {
    isoCandidate = `${dmy[3]}-${dmy[2]}-${dmy[1]}T${dmy[4]}`;
  } else {
    const ymdDot = /^(\d{4})\.(\d{2})\.(\d{2})[ T](.+)$/.exec(s);
    if (ymdDot) {
      isoCandidate = `${ymdDot[1]}-${ymdDot[2]}-${ymdDot[3]}T${ymdDot[4]}`;
    } else if (/^\d{4}-\d{2}-\d{2} \d/.test(s)) {
      isoCandidate = s.replace(" ", "T");
    }
  }

  if (confirmedTimezone === "UTC" || !isValidTimeZone(confirmedTimezone)) {
    const ms = Date.parse(isoCandidate.endsWith("Z") ? isoCandidate : `${isoCandidate}Z`);
    if (Number.isFinite(ms)) return ms;
    throw new Error(`Unparseable timestamp "${raw}".`);
  }

  // Resolve wall-clock timestamp inside an IANA timezone (DST-aware)
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(isoCandidate);
  if (!parts) throw new Error(`Unparseable timestamp "${raw}".`);
  const y = Number(parts[1]);
  const mo = Number(parts[2]);
  const d = Number(parts[3]);
  const h = Number(parts[4]);
  const mi = Number(parts[5]);
  const se = Number(parts[6]);
  const msFrac = parts[7] ? Number(parts[7].padEnd(3, "0")) : 0;

  const guessUtc = Date.UTC(y, mo - 1, d, h, mi, se, msFrac);
  const local = getLocalParts(guessUtc, confirmedTimezone);
  const localAsUtc = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second,
    msFrac
  );
  const offset = localAsUtc - guessUtc;
  return guessUtc - offset;
}

function parseLocaleFloat(raw: string): number {
  const cleaned = raw.trim().replace(/\s/g, "").replace(",", ".");
  const n = Number(cleaned);
  if (!Number.isFinite(n)) throw new Error(`Invalid numeric value "${raw}".`);
  return n;
}

export interface ParsedTickCsv {
  ticks: Tick[];
  sha256: string;
  rejectedRows: number;
  duplicateTimestampCount: number;
  outOfOrderCount: number;
  impossibleQuoteCount: number;
  scaleErrorCount: number;
  firstTickUtc: string | null;
  lastTickUtc: string | null;
  errors: string[];
}

export function parseTickCsv(params: {
  content: string;
  symbol: SymbolCode;
  delimiter?: CsvDelimiter;
  mapping?: CsvColumnMapping;
  timezone?: string;
  hasHeader?: boolean;
  seqStart?: number;
  maxErrors?: number;
}): ParsedTickCsv {
  const spec = getInstrument(params.symbol);
  const tz = params.timezone ?? "UTC";
  if (!isValidTimeZone(tz)) {
    throw new Error(`Invalid timezone "${tz}".`);
  }
  const clean = params.content.replace(/^\uFEFF/, "");
  const sha256 = crypto.createHash("sha256").update(clean, "utf8").digest("hex");
  const lines = clean.split(/\r?\n/);
  const hasHeader = params.hasHeader ?? true;
  const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstNonEmptyIdx === -1) {
    throw new Error("CSV file is empty.");
  }
  const delimiter = params.delimiter ?? detectDelimiter(lines[firstNonEmptyIdx]!);
  const mapping = params.mapping ?? (() => {
    const prev = previewCsvText(clean);
    if (
      prev.suggestedMapping.timestamp === undefined ||
      prev.suggestedMapping.bid === undefined ||
      prev.suggestedMapping.ask === undefined
    ) {
      throw new Error(
        "CSV must include UTC timestamp, Bid, and Ask columns. Use header mapping to select them."
      );
    }
    return prev.suggestedMapping as CsvColumnMapping;
  })();

  if (mapping.bid === undefined || mapping.ask === undefined) {
    throw new Error("Tick CSV requires both Bid and Ask column mappings.");
  }

  const ticks: Tick[] = [];
  const errors: string[] = [];
  const maxErrors = params.maxErrors ?? 25;
  let seq = params.seqStart ?? 0;
  let lastTs = -1;
  let rejectedRows = 0;
  let duplicateTimestampCount = 0;
  let outOfOrderCount = 0;
  let impossibleQuoteCount = 0;
  let scaleErrorCount = 0;

  const startIdx = hasHeader ? firstNonEmptyIdx + 1 : firstNonEmptyIdx;
  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    const cols = splitCsvLine(line, delimiter);
    try {
      const tsRaw = cols[mapping.timestamp];
      const bidRaw = cols[mapping.bid];
      const askRaw = cols[mapping.ask];
      if (!tsRaw || !bidRaw || !askRaw) {
        rejectedRows++;
        if (errors.length < maxErrors) errors.push(`Row ${i + 1}: missing required column value.`);
        continue;
      }
      const ts = parseCsvTimestamp(tsRaw, tz);
      const bid = parseLocaleFloat(bidRaw);
      const ask = parseLocaleFloat(askRaw);
      const bidVol =
        mapping.bidVol !== undefined && cols[mapping.bidVol]
          ? parseLocaleFloat(cols[mapping.bidVol]!)
          : 0;
      const askVol =
        mapping.askVol !== undefined && cols[mapping.askVol]
          ? parseLocaleFloat(cols[mapping.askVol]!)
          : 0;

      if (bid <= 0 || ask <= 0 || bid > ask) {
        impossibleQuoteCount++;
        rejectedRows++;
        if (errors.length < maxErrors) {
          errors.push(`Row ${i + 1}: impossible quote bid=${bid} ask=${ask}.`);
        }
        continue;
      }
      if (bid < spec.sanityMin || ask > spec.sanityMax) {
        scaleErrorCount++;
        rejectedRows++;
        if (errors.length < maxErrors) {
          errors.push(
            `Row ${i + 1}: price ${bid} outside expected ${spec.symbol} range [${spec.sanityMin}, ${spec.sanityMax}].`
          );
        }
        continue;
      }
      if (lastTs >= 0) {
        if (ts < lastTs) {
          outOfOrderCount++;
          rejectedRows++;
          if (errors.length < maxErrors) {
            errors.push(`Row ${i + 1}: out-of-order timestamp (${new Date(ts).toISOString()} < previous).`);
          }
          continue;
        }
        if (ts === lastTs) {
          duplicateTimestampCount++;
        }
      }
      ticks.push({ ts, seq: seq++, bid, ask, bidVol, askVol });
      lastTs = ts;
    } catch (e) {
      rejectedRows++;
      if (errors.length < maxErrors) {
        errors.push(`Row ${i + 1}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  return {
    ticks,
    sha256,
    rejectedRows,
    duplicateTimestampCount,
    outOfOrderCount,
    impossibleQuoteCount,
    scaleErrorCount,
    firstTickUtc: ticks[0] ? new Date(ticks[0].ts).toISOString() : null,
    lastTickUtc: ticks.at(-1) ? new Date(ticks.at(-1)!.ts).toISOString() : null,
    errors,
  };
}

/**
 * Parses OHLC candle CSV strictly for clearly labelled `approximate_candle` mode.
 * Never reverse-engineers or fabricates a tick sequence from OHLC!
 */
export function parseCandleCsv(params: {
  content: string;
  symbol: SymbolCode;
  timeframe: Timeframe;
  delimiter?: CsvDelimiter;
  mapping?: CsvColumnMapping;
  timezone?: string;
  hasHeader?: boolean;
}): {
  candles: Candle[];
  sha256: string;
  rejectedRows: number;
  errors: string[];
} {
  const spec = getInstrument(params.symbol);
  const tz = params.timezone ?? "UTC";
  const width = TIMEFRAME_MS[params.timeframe];
  const clean = params.content.replace(/^\uFEFF/, "");
  const sha256 = crypto.createHash("sha256").update(clean, "utf8").digest("hex");
  const lines = clean.split(/\r?\n/);
  const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstNonEmptyIdx === -1) throw new Error("Candle CSV is empty.");
  const delimiter = params.delimiter ?? detectDelimiter(lines[firstNonEmptyIdx]!);
  const mapping = params.mapping ?? (() => {
    const prev = previewCsvText(clean);
    if (
      prev.suggestedMapping.timestamp === undefined ||
      prev.suggestedMapping.open === undefined ||
      prev.suggestedMapping.high === undefined ||
      prev.suggestedMapping.low === undefined ||
      prev.suggestedMapping.close === undefined
    ) {
      throw new Error("Candle CSV requires Timestamp, Open, High, Low, Close columns.");
    }
    return prev.suggestedMapping as CsvColumnMapping;
  })();

  const candles: Candle[] = [];
  const errors: string[] = [];
  let rejectedRows = 0;
  let lastTs = -1;
  const startIdx = (params.hasHeader ?? true) ? firstNonEmptyIdx + 1 : firstNonEmptyIdx;

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    const cols = splitCsvLine(line, delimiter);
    try {
      const openTime = parseCsvTimestamp(cols[mapping.timestamp]!, tz);
      const open = parseLocaleFloat(cols[mapping.open!]!);
      const high = parseLocaleFloat(cols[mapping.high!]!);
      const low = parseLocaleFloat(cols[mapping.low!]!);
      const close = parseLocaleFloat(cols[mapping.close!]!);
      const volume =
        mapping.volume !== undefined && cols[mapping.volume]
          ? parseLocaleFloat(cols[mapping.volume]!)
          : 0;
      if (high < Math.max(open, close) || low > Math.min(open, close) || low <= 0) {
        rejectedRows++;
        continue;
      }
      if (low < spec.sanityMin || high > spec.sanityMax) {
        rejectedRows++;
        continue;
      }
      if (openTime <= lastTs) {
        rejectedRows++;
        continue;
      }
      candles.push({
        openTime,
        closeTime: openTime + width,
        open,
        high,
        low,
        close,
        volume,
        tickCount: 0,
        isComplete: true,
      });
      lastTs = openTime;
    } catch (e) {
      rejectedRows++;
      if (errors.length < 25) {
        errors.push(`Row ${i + 1}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  return { candles, sha256, rejectedRows, errors };
}
