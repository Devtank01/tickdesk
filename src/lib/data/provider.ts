import type {
  Candle,
  CoverageReport,
  DataMode,
  DataSourceType,
  SymbolCode,
  Tick,
} from "@/lib/domain/types";

export interface CostEstimate {
  provider: DataSourceType;
  symbol: SymbolCode;
  startDate: string;
  endDate: string;
  estimatedFiles: number;
  estimatedBytes: number;
  estimatedRequestCostUsd: number;
  estimatedTransferCostUsd: number;
  estimatedTotalUsd: number;
  withinSpendingCap: boolean;
  withinDateCap: boolean;
  maxEstimatedUsd: number;
  maxDays: number;
  warnings: string[];
}

export interface DataChunkDescriptor {
  chunkIndex: number;
  chunkKey: string;
  startUtcMs: number;
  endUtcMs: number;
}

export interface FetchedChunkResult {
  descriptor: DataChunkDescriptor;
  ticks: Tick[];
  candles?: Candle[];
  rejectedRows: number;
  duplicateTimestampCount: number;
  outOfOrderCount: number;
  impossibleQuoteCount: number;
  scaleErrorCount: number;
  sha256: string;
  missingFile?: boolean;
  warnings: string[];
}

export interface MarketDataProvider {
  readonly sourceType: DataSourceType;
  readonly dataMode: DataMode;
  listSymbols(): Promise<SymbolCode[]>;
  estimateCost(params: {
    symbol: SymbolCode;
    startDate: string;
    endDate: string;
  }): Promise<CostEstimate>;
  planChunks(params: {
    symbol: SymbolCode;
    startDate: string;
    endDate: string;
  }): DataChunkDescriptor[];
  fetchChunk(params: {
    symbol: SymbolCode;
    descriptor: DataChunkDescriptor;
    seqStart: number;
    optInChargeableAccess?: boolean;
  }): Promise<FetchedChunkResult>;
  validateCoverage(params: {
    symbol: SymbolCode;
    startDate: string;
    endDate: string;
    ticks: Tick[];
    rejectedRows: number;
    duplicateTimestampCount: number;
    outOfOrderCount: number;
    impossibleQuoteCount: number;
    scaleErrorCount: number;
  }): CoverageReport;
}
