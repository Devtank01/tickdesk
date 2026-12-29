-- ============================================================================
-- TickDesk Private Strategy Tester — Supabase Postgres Migration 0001
-- Run this in Supabase Dashboard -> SQL Editor (or via `supabase db push`).
-- All tables enforce Row Level Security (RLS) scoped strictly to owner_id.
-- Public registration MUST remain disabled in Supabase Auth settings.
-- ============================================================================

create extension if not exists pgcrypto;

-- Helper: updated_at trigger
create or replace function public.tickdesk_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. Owner profile / app settings
create table if not exists public.tickdesk_profiles (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_initials text not null default 'TD' check (char_length(display_initials) between 1 and 3),
  default_timezone text not null default 'Asia/Kolkata',
  default_symbol text not null default 'XAUUSD',
  aws_opt_in_acknowledged boolean not null default false,
  aws_max_estimated_usd numeric(10, 4) not null default 1.0000 check (aws_max_estimated_usd >= 0),
  aws_max_days integer not null default 200 check (aws_max_days between 1 and 3660),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_tickdesk_profiles_updated on public.tickdesk_profiles;
create trigger trg_tickdesk_profiles_updated
  before update on public.tickdesk_profiles
  for each row execute function public.tickdesk_set_updated_at();

-- 2. Strategies (container metadata)
create table if not exists public.tickdesk_strategies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 140),
  symbol text not null,
  timeframe text not null check (timeframe in ('1m','5m','15m','30m','1h','4h','1D')),
  latest_version integer not null default 0,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tickdesk_strategies_owner on public.tickdesk_strategies(owner_id, updated_at desc);

drop trigger if exists trg_tickdesk_strategies_updated on public.tickdesk_strategies;
create trigger trg_tickdesk_strategies_updated
  before update on public.tickdesk_strategies
  for each row execute function public.tickdesk_set_updated_at();

-- 3. Immutable strategy versions (every analyze / follow-up edit creates a new row)
create table if not exists public.tickdesk_strategy_versions (
  id uuid primary key default gen_random_uuid(),
  strategy_id uuid not null references public.tickdesk_strategies(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  version_number integer not null check (version_number >= 1),
  parent_version_id uuid references public.tickdesk_strategy_versions(id) on delete set null,
  schema_version text not null default '1.0.0',
  original_text text not null,
  follow_up_instruction text,
  parser_mode text not null check (parser_mode in ('gemini','local','manual')),
  parser_model text,
  rules_json jsonb not null,
  clauses_json jsonb not null default '[]'::jsonb,
  clarifications_json jsonb not null default '[]'::jsonb,
  diff_json jsonb not null default '[]'::jsonb,
  summary_lines_json jsonb not null default '[]'::jsonb,
  confirmed boolean not null default false,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (strategy_id, version_number)
);

create index if not exists idx_tickdesk_versions_strategy on public.tickdesk_strategy_versions(strategy_id, version_number desc);
create index if not exists idx_tickdesk_versions_owner on public.tickdesk_strategy_versions(owner_id);

-- 4. Market datasets (provenance for S3 chunks, user CSV imports, and demo fixture)
create table if not exists public.tickdesk_datasets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 180),
  symbol text not null,
  source_type text not null check (source_type in ('bybit_live','csv_ticks','csv_candles','synthetic_demo')),
  data_mode text not null check (data_mode in ('tick','approximate_candle')),
  storage_path text,
  sha256 text not null,
  file_size_bytes bigint not null default 0,
  file_name text,
  timezone_confirmed text not null default 'UTC',
  delimiter text,
  price_scale integer not null default 1000,
  first_tick_utc timestamptz,
  last_tick_utc timestamptz,
  tick_count bigint not null default 0,
  rejected_rows bigint not null default 0,
  duplicate_timestamp_count bigint not null default 0,
  coverage_status text not null check (coverage_status in ('complete','partial','unknown')) default 'unknown',
  coverage_report_json jsonb not null default '{}'::jsonb,
  retention_policy text not null default 'owner_private_deletable',
  metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_tickdesk_datasets_owner on public.tickdesk_datasets(owner_id, symbol, created_at desc);

-- 5. Validated tick chunks (reusable across strategies when permitted)
create table if not exists public.tickdesk_data_chunks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  dataset_id uuid not null references public.tickdesk_datasets(id) on delete cascade,
  symbol text not null,
  chunk_key text not null,
  chunk_index integer not null,
  start_utc timestamptz not null,
  end_utc timestamptz not null,
  tick_count integer not null default 0,
  sha256 text not null,
  storage_path text,
  created_at timestamptz not null default now(),
  unique (dataset_id, chunk_key)
);

create index if not exists idx_tickdesk_chunks_dataset on public.tickdesk_data_chunks(dataset_id, chunk_index asc);

-- 6. Backtest runs (frozen snapshot of rules, dates, hashes, engine version)
create table if not exists public.tickdesk_runs (
  id uuid primary key default gen_random_uuid(),
  run_number bigint generated by default as identity,
  owner_id uuid not null references auth.users(id) on delete cascade,
  strategy_id uuid references public.tickdesk_strategies(id) on delete set null,
  strategy_version_id uuid references public.tickdesk_strategy_versions(id) on delete set null,
  dataset_id uuid references public.tickdesk_datasets(id) on delete set null,
  workflow_run_id text,
  status text not null check (status in ('queued','running','completed','cancelled','failed')) default 'queued',
  cancel_requested boolean not null default false,
  is_synthetic boolean not null default false,
  is_partial_data boolean not null default false,
  allow_partial_run boolean not null default false,
  data_mode text not null check (data_mode in ('tick','approximate_candle')),
  symbol text not null,
  timeframe text not null,
  start_date_utc date not null,
  end_date_utc date not null,
  warmup_bars integer not null default 0,
  engine_version text not null,
  input_hash text not null,
  frozen_rules_json jsonb not null,
  frozen_assumptions_json jsonb not null,
  progress_pct numeric(5, 2) not null default 0,
  progress_message text not null default 'Queued',
  chunks_total integer not null default 0,
  chunks_completed integer not null default 0,
  last_checkpoint_chunk integer not null default -1,
  checkpoint_storage_path text,
  summary_stats_json jsonb,
  breakdowns_json jsonb,
  coverage_json jsonb,
  equity_series_json jsonb,
  candles_storage_path text,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tickdesk_runs_owner on public.tickdesk_runs(owner_id, created_at desc);
create index if not exists idx_tickdesk_runs_status on public.tickdesk_runs(owner_id, status);

drop trigger if exists trg_tickdesk_runs_updated on public.tickdesk_runs;
create trigger trg_tickdesk_runs_updated
  before update on public.tickdesk_runs
  for each row execute function public.tickdesk_set_updated_at();

-- 7. Trades (idempotent per (run_id, trade_seq) so chunk retry never duplicates!)
create table if not exists public.tickdesk_trades (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.tickdesk_runs(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  trade_seq integer not null check (trade_seq >= 1),
  chunk_index integer not null,
  side text not null check (side in ('long','short')),
  status text not null check (status in ('closed','open')) default 'closed',
  signal_utc timestamptz not null,
  entry_utc timestamptz not null,
  exit_utc timestamptz,
  entry_price text not null,
  stop_loss text not null,
  take_profit text not null,
  exit_price text,
  size_units text not null,
  planned_risk_usd text not null,
  realized_risk_usd text not null,
  gross_pnl_usd text not null,
  commission_usd text not null,
  slippage_usd text not null,
  financing_usd text not null default '0',
  net_pnl_usd text not null,
  realized_r text,
  running_balance_usd text not null,
  mfe_usd text not null default '0',
  mae_usd text not null default '0',
  holding_seconds bigint not null default 0,
  entry_reason text not null,
  exit_reason text,
  entry_spread text not null default '0',
  evidence_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (run_id, trade_seq)
);

create index if not exists idx_tickdesk_trades_run on public.tickdesk_trades(run_id, trade_seq asc);

-- 8. Skipped signals & diagnostics
create table if not exists public.tickdesk_run_events (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.tickdesk_runs(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  event_seq integer not null,
  level text not null check (level in ('info','warning','skip','error','checkpoint')),
  category text not null,
  message text not null,
  event_utc timestamptz,
  details_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (run_id, event_seq)
);

create index if not exists idx_tickdesk_run_events_run on public.tickdesk_run_events(run_id, event_seq asc);

-- 9. Export records (short-lived signed downloads)
create table if not exists public.tickdesk_exports (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.tickdesk_runs(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  format text not null check (format in ('csv','xlsx','json')),
  storage_path text not null,
  file_name text not null,
  file_size_bytes bigint not null default 0,
  sha256 text not null,
  created_at timestamptz not null default now()
);

-- 10. Rate limit buckets (owner-scoped atomic sliding window)
create table if not exists public.tickdesk_rate_limits (
  bucket_key text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  window_start timestamptz not null,
  request_count integer not null default 1,
  updated_at timestamptz not null default now()
);

-- 11. Instrument metadata & verification audit
create table if not exists public.tickdesk_instruments (
  symbol text primary key,
  display_name text not null,
  asset_class text not null,
  price_scale integer not null,
  tick_size text not null,
  contract_size text not null,
  lot_step text not null,
  min_volume text not null,
  base_currency text not null,
  quote_currency text not null,
  default_margin_rate text not null default '0.05',
  verified boolean not null default false,
  verified_at timestamptz,
  verification_note text not null default 'Unverified — run verify-dukascopy against an independent export.',
  metadata_json jsonb not null default '{}'::jsonb
);

insert into public.tickdesk_instruments (
  symbol, display_name, asset_class, price_scale, tick_size, contract_size, lot_step, min_volume, base_currency, quote_currency, default_margin_rate, verified, verification_note
) values
  ('XAUUSD', 'Gold / US Dollar', 'metal', 1000, '0.01', '1', '0.01', '0.01', 'XAU', 'USD', '0.05', false, 'Dukascopy raw BI5 scale 1000 pending independent export verification on your AWS account.'),
  ('XAGUSD', 'Silver / US Dollar', 'metal', 1000, '0.001', '1', '0.01', '0.01', 'XAG', 'USD', '0.05', false, 'Dukascopy raw BI5 scale 1000 pending verification.'),
  ('EURUSD', 'Euro / US Dollar', 'fx', 100000, '0.00001', '100000', '0.01', '0.01', 'EUR', 'USD', '0.0333', false, 'Dukascopy raw BI5 scale 100000 pending verification.'),
  ('GBPUSD', 'British Pound / US Dollar', 'fx', 100000, '0.00001', '100000', '0.01', '0.01', 'GBP', 'USD', '0.0333', false, 'Dukascopy raw BI5 scale 100000 pending verification.')
on conflict (symbol) do nothing;

-- ============================================================================
-- Enable Row Level Security (RLS) on every user-data table
-- ============================================================================
alter table public.tickdesk_profiles enable row level security;
alter table public.tickdesk_strategies enable row level security;
alter table public.tickdesk_strategy_versions enable row level security;
alter table public.tickdesk_datasets enable row level security;
alter table public.tickdesk_data_chunks enable row level security;
alter table public.tickdesk_runs enable row level security;
alter table public.tickdesk_trades enable row level security;
alter table public.tickdesk_run_events enable row level security;
alter table public.tickdesk_exports enable row level security;
alter table public.tickdesk_rate_limits enable row level security;
alter table public.tickdesk_instruments enable row level security;

-- Owner-only policies
create policy tickdesk_profiles_owner on public.tickdesk_profiles
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy tickdesk_strategies_owner on public.tickdesk_strategies
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy tickdesk_versions_owner on public.tickdesk_strategy_versions
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy tickdesk_datasets_owner on public.tickdesk_datasets
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy tickdesk_chunks_owner on public.tickdesk_data_chunks
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy tickdesk_runs_owner on public.tickdesk_runs
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy tickdesk_trades_owner on public.tickdesk_trades
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy tickdesk_events_owner on public.tickdesk_run_events
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy tickdesk_exports_owner on public.tickdesk_exports
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create policy tickdesk_rate_limits_owner on public.tickdesk_rate_limits
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

-- Authenticated users can read instrument metadata; mutations require service role
create policy tickdesk_instruments_read on public.tickdesk_instruments
  for select using (auth.role() = 'authenticated');

-- ============================================================================
-- Private Supabase Storage Buckets & Owner Policies
-- ============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('tickdesk-raw', 'tickdesk-raw', false, 104857600, array['text/csv','application/octet-stream','application/gzip','text/plain']),
  ('tickdesk-chunks', 'tickdesk-chunks', false, 52428800, array['application/octet-stream','application/json']),
  ('tickdesk-exports', 'tickdesk-exports', false, 52428800, array['text/csv','application/json','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public = false;

-- Storage objects must be stored under `<owner_id>/...`
drop policy if exists tickdesk_raw_owner_policy on storage.objects;
create policy tickdesk_raw_owner_policy on storage.objects
  for all
  using (bucket_id = 'tickdesk-raw' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'tickdesk-raw' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists tickdesk_chunks_owner_policy on storage.objects;
create policy tickdesk_chunks_owner_policy on storage.objects
  for all
  using (bucket_id = 'tickdesk-chunks' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'tickdesk-chunks' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists tickdesk_exports_owner_policy on storage.objects;
create policy tickdesk_exports_owner_policy on storage.objects
  for all
  using (bucket_id = 'tickdesk-exports' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'tickdesk-exports' and (storage.foldername(name))[1] = auth.uid()::text);
