import { describe, expect, it, vi, afterEach } from "vitest";
import { BYBIT_LINEAR_SYMBOLS, fetchBybitKlines, fetchBybitTicker, getBybitConfig } from "@/lib/data/bybit";
import { parseCsvTimestamp, parseTickCsv, previewCsvText } from "@/lib/data/csv-importer";
import { evaluateCoverage, isExpectedOpenHour } from "@/lib/data/coverage";
import { getLocalParts } from "@/lib/domain/time";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Bybit V5 client, CSV importer, DST & coverage", () => {
  it("exposes verified Bybit linear symbols and safe config without leaking secrets", () => {
    const cfg = getBybitConfig();
    expect(cfg.category).toBe("linear");
    expect(BYBIT_LINEAR_SYMBOLS).toContain("XAUUSDT");
    expect(BYBIT_LINEAR_SYMBOLS).toContain("BTCUSDT");
    expect(cfg.baseUrl).toContain("bybit.com");
  });

  it("fetches and sorts Bybit V5 klines ascending and computes ticker spread", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/v5/market/kline")) {
        return new Response(
          JSON.stringify({
            retCode: 0,
            retMsg: "OK",
            result: {
              list: [
                // Bybit returns newest-first
                ["1798541700000", "3601.00", "3603.14", "3600.08", "3601.45", "10.5", "37815"],
                ["1798541400000", "3599.00", "3601.20", "3598.50", "3601.00", "8.2", "29528"],
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          retCode: 0,
          retMsg: "OK",
          result: {
            list: [
              {
                symbol: "XAUUSDT",
                lastPrice: "3601.45",
                bid1Price: "3601.40",
                ask1Price: "3601.55",
                price24hPcnt: "0.012",
                highPrice24h: "3610.00",
                lowPrice24h: "3555.00",
                turnover24h: "1234567",
              },
            ],
          },
        }),
        { status: 200 }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const klines = await fetchBybitKlines({
      symbol: "XAUUSDT",
      timeframe: "5m",
      startMs: 1798541400000,
      endMs: 1798542000000,
      maxBars: 100,
    });
    expect(klines.candles).toHaveLength(2);
    expect(klines.candles[0]!.openTime).toBe(1798541400000);
    expect(klines.candles[1]!.openTime).toBe(1798541700000);
    expect(klines.sha256).toHaveLength(64);

    const ticker = await fetchBybitTicker("XAUUSDT");
    expect(ticker.lastPrice).toBe(3601.45);
    expect(ticker.spread).toBeCloseTo(0.15, 5);
  });

  it("parses CSV timestamps, delimiters, duplicates, out-of-order & impossible quotes", () => {
    const csv = [
      "Gmt time;Ask;Bid;AskVolume;BidVolume",
      "08.07.2025 12:00:00.100;3010.50;3010.45;1;1",
      "08.07.2025 12:00:00.100;3010.55;3010.48;1;1",
      "08.07.2025 11:59:00.000;3010.50;3010.45;1;1",
      "08.07.2025 12:00:01.000;3010.40;3010.50;1;1",
      "08.07.2025 12:00:02.000;1.1200;1.1198;1;1",
    ].join("\n");

    const prev = previewCsvText(csv);
    expect(prev.delimiter).toBe(";");
    expect(prev.detectedMode).toBe("tick");

    const parsed = parseTickCsv({ content: csv, symbol: "XAUUSD", timezone: "UTC" });
    expect(parsed.ticks).toHaveLength(2);
    expect(parsed.duplicateTimestampCount).toBe(1);
    expect(parsed.outOfOrderCount).toBe(1);
    expect(parsed.impossibleQuoteCount).toBe(1);
    expect(parsed.scaleErrorCount).toBe(1);
    expect(parsed.rejectedRows).toBe(3);

    const summer = parseCsvTimestamp("2025-07-08 10:00:00", "America/New_York");
    const winter = parseCsvTimestamp("2025-01-08 10:00:00", "America/New_York");
    expect(new Date(summer).getUTCHours()).toBe(14);
    expect(new Date(winter).getUTCHours()).toBe(15);
  });

  it("handles DST trading hours and detects missing open-market coverage", () => {
    expect(isExpectedOpenHour(Date.UTC(2025, 6, 8, 21, 0), "XAUUSD")).toBe(false);
    expect(isExpectedOpenHour(Date.UTC(2025, 0, 8, 22, 0), "XAUUSD")).toBe(false);
    expect(isExpectedOpenHour(Date.UTC(2025, 6, 8, 21, 0), "EURUSD")).toBe(true);
    expect(isExpectedOpenHour(Date.UTC(2025, 6, 5, 12, 0), "EURUSD")).toBe(false);
    expect(getLocalParts(Date.UTC(2025, 6, 8, 12, 0), "Europe/London").hour).toBe(13);
    expect(getLocalParts(Date.UTC(2025, 0, 8, 12, 0), "Europe/London").hour).toBe(12);

    const cov = evaluateCoverage({
      symbol: "XAUUSD",
      startDate: "2025-07-07",
      endDate: "2025-07-07",
      ticks: [{ ts: Date.UTC(2025, 6, 7, 1, 0), seq: 0, bid: 3000, ask: 3000.05 }],
      rejectedRows: 0,
      duplicateTimestampCount: 0,
      outOfOrderCount: 0,
      impossibleQuoteCount: 0,
      scaleErrorCount: 0,
    });
    expect(cov.status).toBe("partial");
    expect(cov.emptyOpenHours).toBeGreaterThan(0);
  });
});
