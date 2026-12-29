import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createSupabaseAdmin, getBuckets, getStorageMode } from "@/lib/db/supabase-server";
import type {
  BacktestBreakdowns,
  BacktestStats,
  Candle,
  CoverageReport,
  DataMode,
  DataSourceType,
  DatasetSummary,
  EngineAssumptions,
  EquityPoint,
  RunDetail,
  RunEventLog,
  RunStatus,
  RunSummary,
  SkippedSignal,
  StrategySummary,
  StrategyVersionSummary,
  SymbolCode,
  Tick,
  Timeframe,
  TradeRecord,
} from "@/lib/domain/types";
import type { StrategyRuleSet } from "@/lib/rules/schema";
import type { EngineCheckpoint } from "@/lib/engine/backtest";

/**
 * Dual-mode repository:
 *   - `supabase` (REQUIRED on Vercel production): Postgres + RLS + private Storage buckets.
 *   - `local` (strictly local dev/testing when VERCEL !== "1"): JSON/binary files under `.tickdesk-local/`.
 * No production Vercel route ever touches local disk!
 */
/**
 * Store local dev data outside OneDrive (`os.tmpdir()`) to avoid Windows OneDrive
 * file-sync `EPERM` locks during rapid checkpoint renames.
 */
const LOCAL_ROOT =
  process.env.TICKDESK_LOCAL_DIR?.trim() ||
  path.join(os.tmpdir(), "tickdesk-local");

// Serialize concurrent local state writes to prevent race conditions on Windows.
let localWriteChain: Promise<void> = Promise.resolve();

interface LocalState {
  runNumberSeq: number;
  strategies: StrategySummary[];
  versions: StrategyVersionSummary[];
  datasets: DatasetSummary[];
  runs: RunSummary[];
  trades: Record<string, TradeRecord[]>;
  events: Record<string, RunEventLog[]>;
  skipped: Record<string, SkippedSignal[]>;
}

async function ensureLocalDir(sub = ""): Promise<string> {
  const dir = sub ? path.join(LOCAL_ROOT, sub) : LOCAL_ROOT;
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

async function readLocalState(): Promise<LocalState> {
  const dir = await ensureLocalDir();
  const file = path.join(dir, "state.json");
  try {
    const raw = await fs.readFile(file, "utf8");
    return JSON.parse(raw) as LocalState;
  } catch {
    return {
      runNumberSeq: 0,
      strategies: [],
      versions: [],
      datasets: [],
      runs: [],
      trades: {},
      events: {},
      skipped: {},
    };
  }
}

async function writeLocalState(state: LocalState): Promise<void> {
  const payload = JSON.stringify(state, null, 2);
  const task = localWriteChain.then(async () => {
    const dir = await ensureLocalDir();
    const file = path.join(dir, "state.json");
    const tmp = `${file}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    await fs.writeFile(tmp, payload, "utf8");
    let renamed = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await fs.rename(tmp, file);
        renamed = true;
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
      }
    }
    if (!renamed) {
      await fs.writeFile(file, payload, "utf8");
      await fs.rm(tmp, { force: true }).catch(() => {});
    }
  });
  localWriteChain = task.catch(() => {});
  await task;
}

// ============================================================================
// Blob Storage Helpers (chunks, raw files, candles, checkpoints, exports)
// ============================================================================
export async function putPrivateObject(
  bucketKey: "raw" | "chunks" | "exports",
  objectPath: string,
  data: Buffer | Uint8Array | string,
  contentType: string
): Promise<void> {
  const buf = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
  if (getStorageMode() === "local") {
    const safeRel = objectPath.replace(/\.\./g, "_");
    const full = path.join(await ensureLocalDir(bucketKey), safeRel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, buf);
    return;
  }
  const buckets = getBuckets();
  const admin = createSupabaseAdmin();
  const { error } = await admin.storage
    .from(buckets[bucketKey])
    .upload(objectPath, buf, { contentType, upsert: true });
  if (error) throw new Error(`Storage upload failed (${bucketKey}/${objectPath}): ${error.message}`);
}

export async function getPrivateObject(
  bucketKey: "raw" | "chunks" | "exports",
  objectPath: string
): Promise<Buffer> {
  if (getStorageMode() === "local") {
    const safeRel = objectPath.replace(/\.\./g, "_");
    const full = path.join(LOCAL_ROOT, bucketKey, safeRel);
    return await fs.readFile(full);
  }
  const buckets = getBuckets();
  const admin = createSupabaseAdmin();
  const { data, error } = await admin.storage.from(buckets[bucketKey]).download(objectPath);
  if (error || !data) {
    throw new Error(`Storage download failed (${bucketKey}/${objectPath}): ${error?.message ?? "not found"}`);
  }
  return Buffer.from(await data.arrayBuffer());
}

export async function deletePrivateObject(
  bucketKey: "raw" | "chunks" | "exports",
  objectPath: string
): Promise<void> {
  if (getStorageMode() === "local") {
    const safeRel = objectPath.replace(/\.\./g, "_");
    const full = path.join(LOCAL_ROOT, bucketKey, safeRel);
    await fs.rm(full, { force: true });
    return;
  }
  const buckets = getBuckets();
  const admin = createSupabaseAdmin();
  await admin.storage.from(buckets[bucketKey]).remove([objectPath]);
}

export async function createSignedExportUrl(objectPath: string): Promise<string | null> {
  if (getStorageMode() === "local") {
    return null; // Local dev serves authenticated direct download response
  }
  const ttl = Number(process.env.TICKDESK_SIGNED_URL_TTL_SECONDS ?? "300") || 300;
  const buckets = getBuckets();
  const admin = createSupabaseAdmin();
  const { data, error } = await admin.storage
    .from(buckets.exports)
    .createSignedUrl(objectPath, ttl);
  if (error || !data) return null;
  return data.signedUrl;
}

// ============================================================================
// Strategies & Immutable Versions
// ============================================================================
export async function listStrategies(ownerId: string): Promise<StrategySummary[]> {
  if (getStorageMode() === "local") {
    const s = await readLocalState();
    return s.strategies
      .filter((st) => !st.isArchived)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((st) => ({
        ...st,
        versions: s.versions
          .filter((v) => v.strategyId === st.id)
          .sort((a, b) => b.versionNumber - a.versionNumber),
      }));
  }
  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from("tickdesk_strategies")
    .select("*, tickdesk_strategy_versions(*)")
    .eq("owner_id", ownerId)
    .eq("is_archived", false)
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    symbol: row.symbol,
    timeframe: row.timeframe,
    latestVersion: row.latest_version,
    isArchived: row.is_archived,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    versions: ((row.tickdesk_strategy_versions ?? []) as Record<string, unknown>[])
      .map(mapDbVersion)
      .sort((a, b) => b.versionNumber - a.versionNumber),
  }));
}

function mapDbVersion(v: Record<string, unknown>): StrategyVersionSummary {
  return {
    id: String(v.id),
    strategyId: String(v.strategy_id),
    versionNumber: Number(v.version_number),
    parentVersionId: v.parent_version_id ? String(v.parent_version_id) : null,
    schemaVersion: String(v.schema_version),
    originalText: String(v.original_text),
    followUpInstruction: v.follow_up_instruction ? String(v.follow_up_instruction) : null,
    parserMode: v.parser_mode as StrategyVersionSummary["parserMode"],
    parserModel: v.parser_model ? String(v.parser_model) : null,
    rules: v.rules_json as StrategyRuleSet,
    clauses: (v.clauses_json ?? []) as StrategyVersionSummary["clauses"],
    clarifications: (v.clarifications_json ?? []) as StrategyVersionSummary["clarifications"],
    diff: (v.diff_json ?? []) as StrategyVersionSummary["diff"],
    summaryLines: (v.summary_lines_json ?? []) as string[],
    confirmed: Boolean(v.confirmed),
    confirmedAt: v.confirmed_at ? String(v.confirmed_at) : null,
    createdAt: String(v.created_at),
  };
}

export async function saveStrategyVersion(params: {
  ownerId: string;
  strategyId?: string | null;
  name: string;
  originalText: string;
  followUpInstruction?: string | null;
  parentVersionId?: string | null;
  parserMode: StrategyVersionSummary["parserMode"];
  parserModel: string | null;
  rules: StrategyRuleSet;
  clauses: StrategyVersionSummary["clauses"];
  clarifications: StrategyVersionSummary["clarifications"];
  diff: StrategyVersionSummary["diff"];
  summaryLines: string[];
  confirmed?: boolean;
}): Promise<{ strategy: StrategySummary; version: StrategyVersionSummary }> {
  const now = new Date().toISOString();
  if (getStorageMode() === "local") {
    const state = await readLocalState();
    let strategy = params.strategyId
      ? state.strategies.find((s) => s.id === params.strategyId)
      : undefined;
    if (!strategy) {
      strategy = {
        id: crypto.randomUUID(),
        name: params.name.slice(0, 140),
        symbol: params.rules.symbol,
        timeframe: params.rules.timeframe,
        latestVersion: 0,
        isArchived: false,
        createdAt: now,
        updatedAt: now,
      };
      state.strategies.push(strategy);
    }
    strategy.latestVersion += 1;
    strategy.symbol = params.rules.symbol;
    strategy.timeframe = params.rules.timeframe;
    strategy.updatedAt = now;
    const version: StrategyVersionSummary = {
      id: crypto.randomUUID(),
      strategyId: strategy.id,
      versionNumber: strategy.latestVersion,
      parentVersionId: params.parentVersionId ?? null,
      schemaVersion: params.rules.schemaVersion,
      originalText: params.originalText,
      followUpInstruction: params.followUpInstruction ?? null,
      parserMode: params.parserMode,
      parserModel: params.parserModel,
      rules: params.rules,
      clauses: params.clauses,
      clarifications: params.clarifications,
      diff: params.diff,
      summaryLines: params.summaryLines,
      confirmed: Boolean(params.confirmed),
      confirmedAt: params.confirmed ? now : null,
      createdAt: now,
    };
    state.versions.push(version);
    await writeLocalState(state);
    return { strategy, version };
  }

  const admin = createSupabaseAdmin();
  let strategyId = params.strategyId ?? null;
  let nextVersion = 1;
  if (strategyId) {
    const { data: st } = await admin
      .from("tickdesk_strategies")
      .select("id, latest_version")
      .eq("id", strategyId)
      .eq("owner_id", params.ownerId)
      .single();
    if (st) nextVersion = Number(st.latest_version) + 1;
    else strategyId = null;
  }
  if (!strategyId) {
    const { data: created, error } = await admin
      .from("tickdesk_strategies")
      .insert({
        owner_id: params.ownerId,
        name: params.name.slice(0, 140),
        symbol: params.rules.symbol,
        timeframe: params.rules.timeframe,
        latest_version: 1,
      })
      .select()
      .single();
    if (error || !created) throw new Error(error?.message ?? "Failed to create strategy.");
    strategyId = created.id;
  } else {
    await admin
      .from("tickdesk_strategies")
      .update({
        symbol: params.rules.symbol,
        timeframe: params.rules.timeframe,
        latest_version: nextVersion,
      })
      .eq("id", strategyId)
      .eq("owner_id", params.ownerId);
  }

  const { data: vRow, error: vErr } = await admin
    .from("tickdesk_strategy_versions")
    .insert({
      strategy_id: strategyId,
      owner_id: params.ownerId,
      version_number: nextVersion,
      parent_version_id: params.parentVersionId ?? null,
      schema_version: params.rules.schemaVersion,
      original_text: params.originalText,
      follow_up_instruction: params.followUpInstruction ?? null,
      parser_mode: params.parserMode,
      parser_model: params.parserModel,
      rules_json: params.rules,
      clauses_json: params.clauses,
      clarifications_json: params.clarifications,
      diff_json: params.diff,
      summary_lines_json: params.summaryLines,
      confirmed: Boolean(params.confirmed),
      confirmed_at: params.confirmed ? now : null,
    })
    .select()
    .single();
  if (vErr || !vRow) throw new Error(vErr?.message ?? "Failed to save strategy version.");

  return {
    strategy: {
      id: strategyId!,
      name: params.name,
      symbol: params.rules.symbol,
      timeframe: params.rules.timeframe,
      latestVersion: nextVersion,
      isArchived: false,
      createdAt: now,
      updatedAt: now,
    },
    version: mapDbVersion(vRow as Record<string, unknown>),
  };
}

export async function deleteStrategy(ownerId: string, strategyId: string): Promise<void> {
  if (getStorageMode() === "local") {
    const state = await readLocalState();
    state.strategies = state.strategies.filter((s) => s.id !== strategyId);
    state.versions = state.versions.filter((v) => v.strategyId !== strategyId);
    await writeLocalState(state);
    return;
  }
  const admin = createSupabaseAdmin();
  await admin.from("tickdesk_strategies").delete().eq("id", strategyId).eq("owner_id", ownerId);
}

// ============================================================================
// Datasets (CSV Imports, S3 cached provenance, Synthetic demo)
// ============================================================================
export async function listDatasets(ownerId: string): Promise<DatasetSummary[]> {
  if (getStorageMode() === "local") {
    const state = await readLocalState();
    return [...state.datasets].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from("tickdesk_datasets")
    .select("*")
    .eq("owner_id", ownerId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapDbDataset);
}

function mapDbDataset(d: Record<string, unknown>): DatasetSummary {
  return {
    id: String(d.id),
    label: String(d.label),
    symbol: d.symbol as SymbolCode,
    sourceType: d.source_type as DataSourceType,
    dataMode: d.data_mode as DataMode,
    fileName: d.file_name ? String(d.file_name) : null,
    fileSizeBytes: Number(d.file_size_bytes ?? 0),
    sha256: String(d.sha256),
    timezoneConfirmed: String(d.timezone_confirmed),
    priceScale: Number(d.price_scale ?? 1000),
    firstTickUtc: d.first_tick_utc ? String(d.first_tick_utc) : null,
    lastTickUtc: d.last_tick_utc ? String(d.last_tick_utc) : null,
    tickCount: Number(d.tick_count ?? 0),
    rejectedRows: Number(d.rejected_rows ?? 0),
    duplicateTimestampCount: Number(d.duplicate_timestamp_count ?? 0),
    coverageStatus: d.coverage_status as DatasetSummary["coverageStatus"],
    coverageReport: (d.coverage_report_json ?? {}) as CoverageReport,
    createdAt: String(d.created_at),
  };
}

export async function createDatasetWithData(params: {
  ownerId: string;
  label: string;
  symbol: SymbolCode;
  sourceType: DataSourceType;
  dataMode: DataMode;
  fileName: string | null;
  fileSizeBytes: number;
  sha256: string;
  timezoneConfirmed: string;
  priceScale: number;
  coverageReport: CoverageReport;
  ticks?: Tick[];
  candles?: Candle[];
}): Promise<DatasetSummary> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const storagePath = `${params.ownerId}/datasets/${id}.json`;

  const payload = JSON.stringify({
    dataMode: params.dataMode,
    ticks: params.ticks ?? [],
    candles: params.candles ?? [],
  });
  await putPrivateObject("chunks", storagePath, payload, "application/json");

  const summary: DatasetSummary = {
    id,
    label: params.label,
    symbol: params.symbol,
    sourceType: params.sourceType,
    dataMode: params.dataMode,
    fileName: params.fileName,
    fileSizeBytes: params.fileSizeBytes,
    sha256: params.sha256,
    timezoneConfirmed: params.timezoneConfirmed,
    priceScale: params.priceScale,
    firstTickUtc: params.coverageReport.firstTickUtc,
    lastTickUtc: params.coverageReport.lastTickUtc,
    tickCount: params.coverageReport.tickCount,
    rejectedRows: params.coverageReport.rejectedRows,
    duplicateTimestampCount: params.coverageReport.duplicateTimestampCount,
    coverageStatus: params.coverageReport.status,
    coverageReport: params.coverageReport,
    createdAt: now,
  };

  if (getStorageMode() === "local") {
    const state = await readLocalState();
    state.datasets.push(summary);
    await writeLocalState(state);
    return summary;
  }

  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from("tickdesk_datasets")
    .insert({
      id,
      owner_id: params.ownerId,
      label: params.label,
      symbol: params.symbol,
      source_type: params.sourceType,
      data_mode: params.dataMode,
      storage_path: storagePath,
      sha256: params.sha256,
      file_size_bytes: params.fileSizeBytes,
      file_name: params.fileName,
      timezone_confirmed: params.timezoneConfirmed,
      price_scale: params.priceScale,
      first_tick_utc: params.coverageReport.firstTickUtc,
      last_tick_utc: params.coverageReport.lastTickUtc,
      tick_count: params.coverageReport.tickCount,
      rejected_rows: params.coverageReport.rejectedRows,
      duplicate_timestamp_count: params.coverageReport.duplicateTimestampCount,
      coverage_status: params.coverageReport.status,
      coverage_report_json: params.coverageReport,
    })
    .select()
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to save dataset metadata.");
  return mapDbDataset(data as Record<string, unknown>);
}

export async function getDatasetById(
  ownerId: string,
  datasetId: string
): Promise<DatasetSummary | null> {
  if (getStorageMode() === "local") {
    const state = await readLocalState();
    return state.datasets.find((d) => d.id === datasetId) ?? null;
  }
  const admin = createSupabaseAdmin();
  const { data } = await admin
    .from("tickdesk_datasets")
    .select("*")
    .eq("id", datasetId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  return data ? mapDbDataset(data as Record<string, unknown>) : null;
}

export async function loadDatasetPayload(
  ownerId: string,
  datasetId: string
): Promise<{ dataMode: DataMode; ticks: Tick[]; candles: Candle[] }> {
  const storagePath = `${ownerId}/datasets/${datasetId}.json`;
  const buf = await getPrivateObject("chunks", storagePath);
  return JSON.parse(buf.toString("utf8")) as {
    dataMode: DataMode;
    ticks: Tick[];
    candles: Candle[];
  };
}

export async function deleteDataset(ownerId: string, datasetId: string): Promise<void> {
  const storagePath = `${ownerId}/datasets/${datasetId}.json`;
  await deletePrivateObject("chunks", storagePath);
  if (getStorageMode() === "local") {
    const state = await readLocalState();
    state.datasets = state.datasets.filter((d) => d.id !== datasetId);
    await writeLocalState(state);
    return;
  }
  const admin = createSupabaseAdmin();
  await admin.from("tickdesk_datasets").delete().eq("id", datasetId).eq("owner_id", ownerId);
}

// ============================================================================
// Runs, Checkpoints, Trades, Events, Skipped
// ============================================================================
export async function countActiveRuns(ownerId: string): Promise<number> {
  if (getStorageMode() === "local") {
    const state = await readLocalState();
    return state.runs.filter((r) => r.status === "queued" || r.status === "running").length;
  }
  const admin = createSupabaseAdmin();
  const { count } = await admin
    .from("tickdesk_runs")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .in("status", ["queued", "running"]);
  return count ?? 0;
}

export async function createRunRecord(params: {
  ownerId: string;
  strategyId: string | null;
  strategyVersionId: string | null;
  datasetId: string | null;
  isSynthetic: boolean;
  allowPartialRun: boolean;
  dataMode: DataMode;
  symbol: SymbolCode;
  timeframe: Timeframe;
  startDateUtc: string;
  endDateUtc: string;
  warmupBars: number;
  engineVersion: string;
  inputHash: string;
  frozenRules: StrategyRuleSet;
  frozenAssumptions: EngineAssumptions;
  chunksTotal: number;
}): Promise<RunSummary> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  if (getStorageMode() === "local") {
    const state = await readLocalState();
    state.runNumberSeq += 1;
    const run: RunSummary = {
      id,
      runNumber: state.runNumberSeq,
      strategyId: params.strategyId,
      strategyVersionId: params.strategyVersionId,
      datasetId: params.datasetId,
      workflowRunId: null,
      status: "queued",
      cancelRequested: false,
      isSynthetic: params.isSynthetic,
      isPartialData: false,
      allowPartialRun: params.allowPartialRun,
      dataMode: params.dataMode,
      symbol: params.symbol,
      timeframe: params.timeframe,
      startDateUtc: params.startDateUtc,
      endDateUtc: params.endDateUtc,
      warmupBars: params.warmupBars,
      engineVersion: params.engineVersion,
      inputHash: params.inputHash,
      frozenRules: params.frozenRules,
      frozenAssumptions: params.frozenAssumptions,
      progressPct: 0,
      progressMessage: "Queued for replay",
      chunksTotal: params.chunksTotal,
      chunksCompleted: 0,
      summaryStats: null,
      breakdowns: null,
      coverage: null,
      equitySeries: [],
      errorMessage: null,
      startedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    state.runs.push(run);
    state.trades[id] = [];
    state.events[id] = [];
    state.skipped[id] = [];
    await writeLocalState(state);
    return run;
  }

  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from("tickdesk_runs")
    .insert({
      id,
      owner_id: params.ownerId,
      strategy_id: params.strategyId,
      strategy_version_id: params.strategyVersionId,
      dataset_id: params.datasetId,
      status: "queued",
      is_synthetic: params.isSynthetic,
      allow_partial_run: params.allowPartialRun,
      data_mode: params.dataMode,
      symbol: params.symbol,
      timeframe: params.timeframe,
      start_date_utc: params.startDateUtc,
      end_date_utc: params.endDateUtc,
      warmup_bars: params.warmupBars,
      engine_version: params.engineVersion,
      input_hash: params.inputHash,
      frozen_rules_json: params.frozenRules,
      frozen_assumptions_json: params.frozenAssumptions,
      chunks_total: params.chunksTotal,
      progress_message: "Queued for replay",
    })
    .select()
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to create run record.");
  return mapDbRun(data as Record<string, unknown>);
}

function mapDbRun(r: Record<string, unknown>): RunSummary {
  return {
    id: String(r.id),
    runNumber: Number(r.run_number),
    strategyId: r.strategy_id ? String(r.strategy_id) : null,
    strategyVersionId: r.strategy_version_id ? String(r.strategy_version_id) : null,
    datasetId: r.dataset_id ? String(r.dataset_id) : null,
    workflowRunId: r.workflow_run_id ? String(r.workflow_run_id) : null,
    status: r.status as RunStatus,
    cancelRequested: Boolean(r.cancel_requested),
    isSynthetic: Boolean(r.is_synthetic),
    isPartialData: Boolean(r.is_partial_data),
    allowPartialRun: Boolean(r.allow_partial_run),
    dataMode: r.data_mode as DataMode,
    symbol: r.symbol as SymbolCode,
    timeframe: r.timeframe as Timeframe,
    startDateUtc: String(r.start_date_utc),
    endDateUtc: String(r.end_date_utc),
    warmupBars: Number(r.warmup_bars ?? 0),
    engineVersion: String(r.engine_version),
    inputHash: String(r.input_hash),
    frozenRules: r.frozen_rules_json as StrategyRuleSet,
    frozenAssumptions: r.frozen_assumptions_json as EngineAssumptions,
    progressPct: Number(r.progress_pct ?? 0),
    progressMessage: String(r.progress_message ?? ""),
    chunksTotal: Number(r.chunks_total ?? 0),
    chunksCompleted: Number(r.chunks_completed ?? 0),
    summaryStats: (r.summary_stats_json ?? null) as BacktestStats | null,
    breakdowns: (r.breakdowns_json ?? null) as BacktestBreakdowns | null,
    coverage: (r.coverage_json ?? null) as CoverageReport | null,
    equitySeries: (r.equity_series_json ?? []) as EquityPoint[],
    errorMessage: r.error_message ? String(r.error_message) : null,
    startedAt: r.started_at ? String(r.started_at) : null,
    completedAt: r.completed_at ? String(r.completed_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export async function updateRunProgress(
  ownerId: string,
  runId: string,
  patch: Partial<{
    workflowRunId: string;
    status: RunStatus;
    cancelRequested: boolean;
    isPartialData: boolean;
    progressPct: number;
    progressMessage: string;
    chunksTotal: number;
    chunksCompleted: number;
    lastCheckpointChunk: number;
    checkpointStoragePath: string;
    candlesStoragePath: string;
    summaryStats: BacktestStats;
    breakdowns: BacktestBreakdowns;
    coverage: CoverageReport;
    equitySeries: EquityPoint[];
    errorMessage: string | null;
    startedAt: string;
    completedAt: string;
  }>
): Promise<void> {
  const now = new Date().toISOString();
  if (getStorageMode() === "local") {
    const state = await readLocalState();
    const run = state.runs.find((r) => r.id === runId);
    if (!run) return;
    if (patch.workflowRunId !== undefined) run.workflowRunId = patch.workflowRunId;
    if (patch.status !== undefined) run.status = patch.status;
    if (patch.cancelRequested !== undefined) run.cancelRequested = patch.cancelRequested;
    if (patch.isPartialData !== undefined) run.isPartialData = patch.isPartialData;
    if (patch.progressPct !== undefined) run.progressPct = patch.progressPct;
    if (patch.progressMessage !== undefined) run.progressMessage = patch.progressMessage;
    if (patch.chunksTotal !== undefined) run.chunksTotal = patch.chunksTotal;
    if (patch.chunksCompleted !== undefined) run.chunksCompleted = patch.chunksCompleted;
    if (patch.summaryStats !== undefined) run.summaryStats = patch.summaryStats;
    if (patch.breakdowns !== undefined) run.breakdowns = patch.breakdowns;
    if (patch.coverage !== undefined) run.coverage = patch.coverage;
    if (patch.equitySeries !== undefined) run.equitySeries = patch.equitySeries;
    if (patch.errorMessage !== undefined) run.errorMessage = patch.errorMessage;
    if (patch.startedAt !== undefined) run.startedAt = patch.startedAt;
    if (patch.completedAt !== undefined) run.completedAt = patch.completedAt;
    run.updatedAt = now;
    await writeLocalState(state);
    return;
  }

  const dbPatch: Record<string, unknown> = {};
  if (patch.workflowRunId !== undefined) dbPatch.workflow_run_id = patch.workflowRunId;
  if (patch.status !== undefined) dbPatch.status = patch.status;
  if (patch.cancelRequested !== undefined) dbPatch.cancel_requested = patch.cancelRequested;
  if (patch.isPartialData !== undefined) dbPatch.is_partial_data = patch.isPartialData;
  if (patch.progressPct !== undefined) dbPatch.progress_pct = patch.progressPct;
  if (patch.progressMessage !== undefined) dbPatch.progress_message = patch.progressMessage;
  if (patch.chunksTotal !== undefined) dbPatch.chunks_total = patch.chunksTotal;
  if (patch.chunksCompleted !== undefined) dbPatch.chunks_completed = patch.chunksCompleted;
  if (patch.lastCheckpointChunk !== undefined) dbPatch.last_checkpoint_chunk = patch.lastCheckpointChunk;
  if (patch.checkpointStoragePath !== undefined) dbPatch.checkpoint_storage_path = patch.checkpointStoragePath;
  if (patch.candlesStoragePath !== undefined) dbPatch.candles_storage_path = patch.candlesStoragePath;
  if (patch.summaryStats !== undefined) dbPatch.summary_stats_json = patch.summaryStats;
  if (patch.breakdowns !== undefined) dbPatch.breakdowns_json = patch.breakdowns;
  if (patch.coverage !== undefined) dbPatch.coverage_json = patch.coverage;
  if (patch.equitySeries !== undefined) dbPatch.equity_series_json = patch.equitySeries;
  if (patch.errorMessage !== undefined) dbPatch.error_message = patch.errorMessage;
  if (patch.startedAt !== undefined) dbPatch.started_at = patch.startedAt;
  if (patch.completedAt !== undefined) dbPatch.completed_at = patch.completedAt;

  const admin = createSupabaseAdmin();
  await admin.from("tickdesk_runs").update(dbPatch).eq("id", runId).eq("owner_id", ownerId);
}

export async function isRunCancelled(ownerId: string, runId: string): Promise<boolean> {
  if (getStorageMode() === "local") {
    const state = await readLocalState();
    return Boolean(state.runs.find((r) => r.id === runId)?.cancelRequested);
  }
  const admin = createSupabaseAdmin();
  const { data } = await admin
    .from("tickdesk_runs")
    .select("cancel_requested")
    .eq("id", runId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  return Boolean(data?.cancel_requested);
}

export async function saveRunArtifacts(params: {
  ownerId: string;
  runId: string;
  trades: TradeRecord[];
  events: RunEventLog[];
  skipped: SkippedSignal[];
  candles: Candle[];
  checkpoint?: EngineCheckpoint;
}): Promise<void> {
  const candlesPath = `${params.ownerId}/runs/${params.runId}/candles.json`;
  await putPrivateObject("chunks", candlesPath, JSON.stringify(params.candles), "application/json");
  if (params.checkpoint) {
    const cpPath = `${params.ownerId}/runs/${params.runId}/checkpoint.json`;
    await putPrivateObject("chunks", cpPath, JSON.stringify(params.checkpoint), "application/json");
  }

  if (getStorageMode() === "local") {
    const state = await readLocalState();
    state.trades[params.runId] = params.trades;
    state.events[params.runId] = params.events;
    state.skipped[params.runId] = params.skipped;
    await writeLocalState(state);
    return;
  }

  const admin = createSupabaseAdmin();
  // Idempotent upsert keyed on (run_id, trade_seq) — retrying never duplicates trades!
  if (params.trades.length > 0) {
    const rows = params.trades.map((t) => ({
      run_id: params.runId,
      owner_id: params.ownerId,
      trade_seq: t.tradeSeq,
      chunk_index: t.chunkIndex,
      side: t.side,
      status: t.status,
      signal_utc: t.signalUtc,
      entry_utc: t.entryUtc,
      exit_utc: t.exitUtc,
      entry_price: t.entryPrice,
      stop_loss: t.stopLoss,
      take_profit: t.takeProfit,
      exit_price: t.exitPrice,
      size_units: t.sizeUnits,
      planned_risk_usd: t.plannedRiskUsd,
      realized_risk_usd: t.realizedRiskUsd,
      gross_pnl_usd: t.grossPnlUsd,
      commission_usd: t.commissionUsd,
      slippage_usd: t.slippageUsd,
      financing_usd: t.financingUsd,
      net_pnl_usd: t.netPnlUsd,
      realized_r: t.realizedR,
      running_balance_usd: t.runningBalanceUsd,
      mfe_usd: t.mfeUsd,
      mae_usd: t.maeUsd,
      holding_seconds: t.holdingSeconds,
      entry_reason: t.entryReason,
      exit_reason: t.exitReason,
      entry_spread: t.entrySpread,
      evidence_json: {
        evidence: t.evidence,
        overlay: t.overlay,
        volumeUnit: t.volumeUnit,
        sameBarAmbiguity: t.sameBarAmbiguity,
        riskTargetRatioLabel: t.riskTargetRatioLabel,
      },
    }));
    await admin.from("tickdesk_trades").upsert(rows, { onConflict: "run_id,trade_seq" });
  }

  if (params.events.length > 0) {
    const eventRows = params.events.slice(-500).map((e) => ({
      run_id: params.runId,
      owner_id: params.ownerId,
      event_seq: e.eventSeq,
      level: e.level,
      category: e.category,
      message: e.message,
      event_utc: e.eventUtc,
      details_json: e.details ?? {},
    }));
    await admin.from("tickdesk_run_events").upsert(eventRows, { onConflict: "run_id,event_seq" });
  }
  await updateRunProgress(params.ownerId, params.runId, { candlesStoragePath: candlesPath });
}

export async function listRuns(ownerId: string): Promise<RunSummary[]> {
  if (getStorageMode() === "local") {
    const state = await readLocalState();
    return [...state.runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from("tickdesk_runs")
    .select("*")
    .eq("owner_id", ownerId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapDbRun);
}

export async function getRunDetail(
  ownerId: string,
  runId: string
): Promise<RunDetail | null> {
  if (getStorageMode() === "local") {
    const state = await readLocalState();
    const run = state.runs.find((r) => r.id === runId);
    if (!run) return null;
    let candles: Candle[] = [];
    try {
      const buf = await getPrivateObject("chunks", `${ownerId}/runs/${runId}/candles.json`);
      candles = JSON.parse(buf.toString("utf8")) as Candle[];
    } catch {
      candles = [];
    }
    const ds = run.datasetId ? state.datasets.find((d) => d.id === run.datasetId) : null;
    const st = run.strategyId ? state.strategies.find((s) => s.id === run.strategyId) : null;
    const ver = run.strategyVersionId ? state.versions.find((v) => v.id === run.strategyVersionId) : null;
    return {
      ...run,
      trades: state.trades[runId] ?? [],
      events: state.events[runId] ?? [],
      skipped: state.skipped[runId] ?? [],
      candles,
      datasetLabel: ds?.label ?? (run.isSynthetic ? "Synthetic UI Reference Fixture" : null),
      sourceType: run.frozenAssumptions.sourceType,
      strategyName: st?.name ?? null,
      strategyVersionNumber: ver?.versionNumber ?? null,
      originalText: ver?.originalText ?? null,
    };
  }

  const admin = createSupabaseAdmin();
  const { data: runRow } = await admin
    .from("tickdesk_runs")
    .select("*")
    .eq("id", runId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (!runRow) return null;
  const run = mapDbRun(runRow as Record<string, unknown>);

  const [{ data: tradeRows }, { data: eventRows }] = await Promise.all([
    admin.from("tickdesk_trades").select("*").eq("run_id", runId).eq("owner_id", ownerId).order("trade_seq", { ascending: true }),
    admin.from("tickdesk_run_events").select("*").eq("run_id", runId).eq("owner_id", ownerId).order("event_seq", { ascending: true }),
  ]);

  let candles: Candle[] = [];
  try {
    const buf = await getPrivateObject("chunks", `${ownerId}/runs/${runId}/candles.json`);
    candles = JSON.parse(buf.toString("utf8")) as Candle[];
  } catch {
    candles = [];
  }

  const trades: TradeRecord[] = (tradeRows ?? []).map((t) => {
    const meta = (t.evidence_json ?? {}) as Record<string, unknown>;
    return {
      tradeSeq: Number(t.trade_seq),
      chunkIndex: Number(t.chunk_index),
      side: t.side as TradeRecord["side"],
      status: t.status as TradeRecord["status"],
      signalUtc: String(t.signal_utc),
      entryUtc: String(t.entry_utc),
      exitUtc: t.exit_utc ? String(t.exit_utc) : null,
      entryPrice: String(t.entry_price),
      stopLoss: String(t.stop_loss),
      takeProfit: String(t.take_profit),
      exitPrice: t.exit_price ? String(t.exit_price) : null,
      sizeUnits: String(t.size_units),
      volumeUnit: String(meta.volumeUnit ?? "oz"),
      plannedRiskUsd: String(t.planned_risk_usd),
      realizedRiskUsd: String(t.realized_risk_usd),
      grossPnlUsd: String(t.gross_pnl_usd),
      commissionUsd: String(t.commission_usd),
      slippageUsd: String(t.slippage_usd),
      financingUsd: String(t.financing_usd),
      netPnlUsd: String(t.net_pnl_usd),
      realizedR: t.realized_r ? String(t.realized_r) : null,
      runningBalanceUsd: String(t.running_balance_usd),
      mfeUsd: String(t.mfe_usd),
      maeUsd: String(t.mae_usd),
      holdingSeconds: Number(t.holding_seconds),
      entrySpread: String(t.entry_spread),
      entryReason: String(t.entry_reason),
      exitReason: t.exit_reason ? String(t.exit_reason) : null,
      sameBarAmbiguity: Boolean(meta.sameBarAmbiguity),
      riskTargetRatioLabel: String(meta.riskTargetRatioLabel ?? "1 : 1"),
      evidence: (meta.evidence ?? []) as TradeRecord["evidence"],
      overlay: (meta.overlay ?? {}) as TradeRecord["overlay"],
    };
  });

  const events: RunEventLog[] = (eventRows ?? []).map((e) => ({
    eventSeq: Number(e.event_seq),
    level: e.level as RunEventLog["level"],
    category: String(e.category),
    message: String(e.message),
    eventUtc: e.event_utc ? String(e.event_utc) : null,
    details: (e.details_json ?? {}) as Record<string, unknown>,
  }));

  const skipped: SkippedSignal[] = events
    .filter((e) => e.level === "skip")
    .map((e, idx) => ({
      seq: idx + 1,
      timestampUtc: e.eventUtc ?? "",
      category: e.category as SkippedSignal["category"],
      message: e.message,
      details: (e.details ?? {}) as SkippedSignal["details"],
    }));

  const ds = run.datasetId ? await getDatasetById(ownerId, run.datasetId) : null;
  let strategyName: string | null = null;
  let strategyVersionNumber: number | null = null;
  let originalText: string | null = null;
  if (run.strategyVersionId) {
    const { data: vr } = await admin
      .from("tickdesk_strategy_versions")
      .select("version_number, original_text, tickdesk_strategies(name)")
      .eq("id", run.strategyVersionId)
      .maybeSingle();
    if (vr) {
      strategyVersionNumber = Number(vr.version_number);
      originalText = String(vr.original_text);
      const stRel = vr.tickdesk_strategies as { name?: string } | { name?: string }[] | null;
      strategyName = Array.isArray(stRel) ? (stRel[0]?.name ?? null) : (stRel?.name ?? null);
    }
  }

  return {
    ...run,
    trades,
    events,
    skipped,
    candles,
    datasetLabel: ds?.label ?? (run.isSynthetic ? "Synthetic UI Reference Fixture" : null),
    sourceType: run.frozenAssumptions.sourceType,
    strategyName,
    strategyVersionNumber,
    originalText,
  };
}
