# TickDesk — Private Quantitative Strategy Tester

TickDesk is a private web application for testing trading strategies written in **plain English** against real **Dukascopy bid/ask tick quotes**. It runs entirely on **Next.js App Router**, **React**, **strict TypeScript**, **Tailwind CSS**, **Apache ECharts**, **Gemini structured output**, **Supabase** (Auth + Postgres + private Storage), and **Vercel Workflows**.

> **Important honesty note:** TickDesk does **not** place live orders, connect to a broker, fabricate trading results, or silently substitute synthetic data for missing market history. Any synthetic fixture is isolated solely for automated tests and explicitly labelled **`SIMULATED EXAMPLE / SYNTHETIC DATA`**.

---

## What is included

| Layer | Implementation |
| --- | --- |
| **Workspace UI** | Compact 56px header, slim toolbar (symbol, `1m/5m/15m/30m/1h/4h/1D`, dates, overlays, `Asia/Kolkata` default TZ), Apache ECharts candlestick chart, resizable **Strategy Studio** / **Trade review** right rail (340–440px), resizable bottom results panel (`Overview`, `Trades`, `Breakdowns`, `Data quality`, `Run log`), mobile right-side drawer |
| **Pages** | `/` (Workspace), `/runs/[id]` (shareable private run URL), `/strategies` (library, immutable versions, diffs, condition registry), `/runs` (history & side-by-side comparison), `/data` (CSV importer + AWS S3 cost estimator), `/settings` (security/integration status), `/login` |
| **Rule Schema & Parser** | Versioned Zod schema (`1.0.0`), allowlisted deterministic condition registry (`liquidity_sweep_reclaim`, `fvg_three_candle`, `mss_confirm`, `confirmed_swing`, `ema_cross`, `sma_cross`, `ma_compare`, `rsi_cross`, `rsi_threshold`, `atr_filter`, `range_breakout`, `prior_day_level`, `session_level`, `ohlc_compare`), nested `AND/OR/NOT`, **Gemini structured output** (`responseJsonSchema`) with offline deterministic fallback, ambiguity detector, highlighted version diffs |
| **Dukascopy Data** | **Path A:** Official AWS S3 Requester Pays (`cfg-public-proper-wallaby`, `eu-west-1`, daily BI5 `{SYMBOL}/{YYYY}/{MM_0}/{DD}_ticks.bi5`, pure-JS raw LZMA, 20-byte big-endian, ask-then-bid, per-instrument scaling, spending/date caps + opt-in). **Path B:** Multi-file drag-and-drop Tick CSV & Candle CSV (approximate mode) importer with delimiter/timezone confirmation & SHA-256 provenance |
| **Backtest Engine** | Pure TypeScript, zero lookahead, `decimal.js` fixed-precision money math, bid/ask quote-side fills (never fills at mid), per-quote open-equity drawdown BEFORE chart downsampling, max-stop filter (never moves structural stops!), lot-step round-down, margin checks, chunked JSON-serializable checkpoints with idempotent retries |
| **Durability** | Vercel Workflows (`"use workflow"` + `"use step"`), returns `runId` immediately, bounded chunks (`TICKDESK_MAX_TICKS_PER_CHUNK`), cancellation, persisted progress |
| **Exports** | Full-precision CSV & real 7-sheet Excel workbook (`exceljs`: Summary, Trades, Equity, Breakdowns, Rules, Data quality, Skipped signals), OWASP spreadsheet formula-injection protection, short-lived signed Supabase Storage URLs |
| **Security** | Supabase Auth private owner sign-in (public signup disabled), Postgres RLS owner-only policies (`supabase/migrations/0001_tickdesk_schema.sql`), private Storage buckets, server-side `requireOwner()` on every API route, owner-scoped rate limiting |

---

## Services & potential costs

| Service | Free Tier / Cost Warning | Required? |
| --- | --- | --- |
| **Vercel** | **Hobby** (free) supports 300s max function duration with Fluid Compute. **Pro** (\$20/mo+) enables 800s max duration (up to 1,800s beta) and higher Workflow data allowances. Check current limits at [Vercel Workflows docs](https://vercel.com/docs/workflows) and [Vercel Functions limits](https://vercel.com/docs/functions/limitations). | Yes (to deploy) |
| **Supabase** | **Free** tier covers private single-owner Postgres, Auth, and Storage (within free limits). Upgrade to Pro if storing large multi-year tick archives. | Yes (in production) |
| **Gemini API** | Free tier available in Google AI Studio with rate limits; paid billing applies above free quotas. Model is configurable via `GEMINI_MODEL` (default `gemini-2.5-flash`). | Optional (offline reader & manual editor work without it) |
| **AWS S3 (Dukascopy Requester Pays)** | **Costs money immediately on fetch.** Dukascopy wiki estimate for `eu-west-1`: `\$0.0004` per 1,000 GET requests + `\$0.02` per GB transferred. TickDesk enforces spending/date caps and requires explicit opt-in checkbox before every chargeable access. | Optional (CSV import works free without AWS) |

---

## 1. Local setup (Windows PowerShell)

> **Tip for Windows PowerShell:** If `npm` says *"running scripts is disabled on this system"*, either use `npm.cmd` (shown below) or run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

```powershell
# 1. Verify Node.js 20+ (LTS installed in C:\Program Files\nodejs)
node -v
npm.cmd -v

# 2. Install pinned dependencies
npm.cmd ci

# 3. Copy environment template
Copy-Item .env.example .env.local

# 4. Run validation checks
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run test
npm.cmd run smoke

# 5. Start local dev workspace (uses local file storage only when VERCEL != 1)
$env:TICKDESK_STORAGE_MODE="local"
$env:TICKDESK_ALLOW_LOCAL_AUTH="true"
npm.cmd run dev
```

Open `http://localhost:3000` in your browser.

---

## 2. Supabase setup (Database, Auth & Private Storage)

1. Go to [supabase.com](https://supabase.com), sign in, and click **New project**.
2. Choose a region close to your Vercel deployment region and save your database password safely.
3. **Disable public registration:**
   - Open **Authentication → Providers → Email**.
   - Turn **Confirm email** ON (or configure manually created owner).
   - Open **Authentication → Sign In / Up** (or Project Settings → Auth) and **disable "Allow new users to sign up"**.
4. **Create your single private owner user:**
   - Open **Authentication → Users → Add user → Create new user**.
   - Enter your email and a strong password, check **Auto Confirm User**.
   - Copy the generated **User UUID** (`OWNER_USER_ID`).
5. **Run the SQL migration:**
   - Open **SQL Editor → New query**.
   - Paste the entire contents of `supabase/migrations/0001_tickdesk_schema.sql`.
   - Click **Run**. This creates all 11 tables, indexes, Row Level Security (RLS) owner-only policies, and the 3 **private** Storage buckets (`tickdesk-raw`, `tickdesk-chunks`, `tickdesk-exports`).
6. **Copy your API credentials:**
   - Open **Project Settings → API**:
     - `NEXT_PUBLIC_SUPABASE_URL` = Project URL
     - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = `anon` `public` key
     - `SUPABASE_SERVICE_ROLE_KEY` = `service_role` secret key (**NEVER prefix with `NEXT_PUBLIC_`!**)

---

## 3. Gemini API key setup (English → structured rules)

1. Visit [Google AI Studio](https://aistudio.google.com/).
2. Click **Get API key → Create API key**.
3. Save it into `.env.local` (and later Vercel Environment Variables):
   ```env
   GEMINI_API_KEY=your_key_here
   GEMINI_MODEL=gemini-2.5-flash
   ```
4. TickDesk calls Gemini strictly server-side using `responseMimeType: "application/json"` and `responseJsonSchema`, then validates every returned rule with Zod and semantic guards. Without a key, saved strategies, manual editing, and the deterministic offline reader remain usable.

---

## 4. Bybit V5 Live Market Data (Read-Only)

TickDesk connects directly to **Bybit V5 Linear Perpetuals** (`XAUUSDT`, `XAGUSDT`, `XAUTUSDT`, `PAXGUSDT`, `BTCUSDT`, `ETHUSDT`).

- Public klines and live Bid/Ask tickers work **immediately with zero API keys**.
- If you want authenticated requests, create a **read-only** Bybit API key (disable all trading/withdrawal permissions!) and add to `.env.local` (or Vercel Environment Variables):
  ```env
  BYBIT_API_KEY=your_read_only_key
  BYBIT_API_SECRET=your_read_only_secret
  BYBIT_BASE_URL=https://api.bybit.com
  ```
- **Important note:** Bybit `XAUUSDT` is a USDT linear perpetual contract (not spot XAUUSD). Backtests run on live/historical OHLCV klines in **approximate candle mode** (conservative stop-first same-bar policy, zero fabricated ticks).
- Optional tick CSV imports remain supported on the **Data** page for `XAUUSD`, `EURUSD`, `GBPUSD`, and `XAGUSD`.

---

## 5. Importing private Dukascopy tick CSVs (No AWS needed)

1. Export tick quotes from Dukascopy's historical data tool using **UTC time**.
2. Open TickDesk → **Data**.
3. Drag and drop your `.csv` file into **Import Dukascopy CSV**.
4. Confirm the detected delimiter, timezone (`UTC` recommended), symbol (`XAUUSD`, `EURUSD`, `GBPUSD`, or `XAGUSD`), and data mode (`Tick bid/ask (exact)` vs `Candle CSV (approx.)`).
5. Click **Validate & import private dataset**. TickDesk computes a SHA-256 checksum, preserves duplicate timestamps in source order, rejects out-of-order / impossible quotes / scale mismatches, and checks NY weekly market-hour coverage.
6. Back in **Workspace**, choose your imported dataset from the toolbar dropdown, analyze your strategy, and click **Confirm & run**.

---

## 6. Deploy from GitHub to Vercel

1. Push this repository to a **private** GitHub repository (confirm `.env.local` and `.tickdesk-local/` are gitignored!).
2. Go to [vercel.com/new](https://vercel.com/new) and import your private repository.
3. Add **Environment Variables** in Vercel Project Settings (Production & Preview):
   - `NEXT_PUBLIC_APP_URL` = `https://your-project.vercel.app`
   - `TICKDESK_STORAGE_MODE` = `supabase`
   - `TICKDESK_ALLOW_LOCAL_AUTH` = `false`
   - `ALLOW_PUBLIC_SIGNUP` = `false`
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `OWNER_USER_ID`
   - `OWNER_EMAIL`
   - `SUPABASE_RAW_BUCKET=tickdesk-raw`
   - `SUPABASE_CHUNKS_BUCKET=tickdesk-chunks`
   - `SUPABASE_EXPORTS_BUCKET=tickdesk-exports`
   - `GEMINI_API_KEY` (optional)
   - `GEMINI_MODEL=gemini-2.5-flash`
   - Optional AWS variables (`DUKASCOPY_ENABLE_S3_ACCESS=false` unless opting in)
   - Optional for very large multi-chunk runs: `WORKFLOW_VM=quickjs`
4. Notice `next.config.ts` already wraps Next.js with `withWorkflow(nextConfig)` from `workflow/next` and declares `serverExternalPackages: ["lzma", "exceljs", "@aws-sdk/client-s3"]`.
5. Click **Deploy**.

### Vercel runtime limits to know
- **Functions (`Fluid compute`):** Default/Hobby max duration is **300s** (5 min); Pro/Enterprise configurable up to **800s** (extended beta **1,800s**). Standard uncompressed bundle limit is 250 MB.
- **Workflows:** Event log ceiling is ~25,000 events per run on Node.js runtime (each step records created/started/completed). TickDesk processes bounded chunks (`TICKDESK_MAX_TICKS_PER_CHUNK=50000`) and passes only references (`runId`, `chunkIndex`) between steps — never large tick arrays. Set `WORKFLOW_VM=quickjs` in Vercel for flat snapshot replay on huge runs.

---

## 7. Post-deploy checklist

- [ ] Visiting `/` or `/api/runs` while signed out returns `401` / redirects to `/login`.
- [ ] Signing in as a non-owner account is rejected (`403`) by `OWNER_USER_ID` / `OWNER_EMAIL`.
- [ ] `/api/health` shows `storageMode: "supabase"`, `publicSignupDisabled: true`, and `geminiConfigured: true` (if you added a key).
- [ ] Public sign-up is turned OFF in Supabase Auth dashboard.
- [ ] Test **Data → Load synthetic demo** or upload a real small XAUUSD tick CSV → confirm run completes via Vercel Workflow → open **Trades** → click a trade → download **Excel (.xlsx)** and **CSV** exports.
- [ ] Delete the synthetic demo dataset when done.

---

## 8. Troubleshooting

| Issue | Fix |
| --- | --- |
| `npm.ps1 cannot be loaded` on Windows | Use `npm.cmd` instead of `npm`, or run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. |
| `Coverage check flagged incomplete data` | Normal if your CSV skips market holidays or has >10 min gaps. Check the **Data quality** tab or explicitly enable **Allow flagged partial report**. |
| `LZMA decompression failed` on S3 BI5 | Confirm you did not mix hourly `HHh_ticks.bi5` files with daily `DD_ticks.bi5` files; verify `DUKASCOPY_S3_BUCKET=cfg-public-proper-wallaby`. |
| `Rate limit reached` | Owner-scoped protection (`TICKDESK_MAX_RUNS_PER_HOUR`, `TICKDESK_MAX_ANALYZE_PER_HOUR`). Adjust in env vars if needed. |
| `Gemini returned 400` or not configured | Verify `GEMINI_API_KEY` and supported model name (`GEMINI_MODEL=gemini-2.5-flash`). Offline reader and manual editor continue working without it. |
