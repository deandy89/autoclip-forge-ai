# ClipForge AI

**ClipForge AI** is a B2B & Creator SaaS platform that transforms long-form horizontal (16:9) videos—podcasts, interviews, keynotes, and webinars—into ready-to-publish 9:16 vertical short clips with AI hook detection, viral scoring, acoustic-aligned word captions, and FFmpeg burn-in rendering.

---

## Value Proposition & Core Capabilities

- **End-to-End Video Repurposing Automation**: Turns hours-long video uploads or YouTube links into 3–5 ranked vertical clips (`1080×1920`) without manual timeline scrubbing.
- **Direct-to-Storage Presigned Uploads**: Streams large source videos (`mp4`, `mov`, `webm`, `mkv`, up to 2 GB) straight from the browser to **Cloudflare R2** via scoped presigned `PUT` URLs without proxying media through the Next.js server.
- **Durable, Quota-Aware AI Pipeline**: Combines FFmpeg audio compression, resumable PostgreSQL checkpointing (`projects.pipelineCheckpoint`), high-RPD Gemini Lite routing with automatic multi-model fallback, and **per-clip acoustic speech-island alignment** to prevent output-token truncation and subtitle drift.
- **Frame-Accurate FFmpeg & `.ass` Burn-In Engine**: Trims clips with hybrid pre/post seeking + `aresample` audio synchronization, generates styled word-by-word Advanced SubStation Alpha (`.ass`) scripts across 3 presets (`hormozi_green`, `clean_white`, `minimal_box`), and burns crisp subtitles into H.264/AAC MP4s.
- **Interactive 3-Column Clip Workspace**: Review AI viral scores, scrub trimmed ranges, edit words/timestamps or switch caption styles, and trigger asynchronous single-clip re-renders cleanly.
- **Atomic Credit Accounting & Billing Webhooks**: Minute-based PostgreSQL credit ledger (`users.creditMinutes` + `credit_transactions`) with queue-failure auto-refunds, **Xendit v2 hosted invoice checkout + webhook fulfillment**, and idempotent **Stripe webhook processing**.
- **Instant Sample Evaluation Mode**: Seeds a complete 4-clip project (`POST /api/projects/seed-sample`) in one click so reviewers can explore the Clip Workspace immediately with zero external API keys or file uploads.

---

## System Architecture & End-to-End Pipeline

```text
┌──────────────────────────────┐     Presigned PUT      ┌──────────────────────────┐
│     Next.js 15 App Router    │ ─────────────────────► │      Cloudflare R2       │
│  (/, /dashboard, Workspace)  │ ◄───────────────────── │ (Source & Rendered MP4s) │
└──────────────┬───────────────┘     Presigned GET      └────────────▲─────────────┘
               │                                                     │
               │ Zod-Validated REST APIs                             │ S3 API / yt-dlp
               ▼                                                     │
┌──────────────────────────────┐     BullMQ Jobs        ┌────────────┴─────────────┐
│   PostgreSQL 16 (Drizzle)    │ ◄────────────────────► │     Redis 7 + BullMQ     │
│ users · projects · clips · tx│   Status & Checkpoint  │  (clipforge-video-jobs)  │
└──────────────────────────────┘                        └────────────▲─────────────┘
                                                                     │
                                                        ┌────────────┴─────────────┐
                                                        │   Node.js Media Worker   │
                                                        │   (worker/index.ts)      │
                                                        │ • Compressed Audio Split │
                                                        │ • Gemini / OpenAI / DG   │
                                                        │ • Acoustic Word Align    │
                                                        │ • Hybrid-Seek FFmpeg+.ASS│
                                                        └──────────────────────────┘
```

### Stage-by-Stage Pipeline Flow

#### 1. Upload & Atomic Credit Verification
- **Direct R2 Presigned Upload (`POST /api/upload/presigned`)**: Authenticated requests validated with Zod (`ALLOWED_VIDEO_CONTENT_TYPES`, max `2 GB`) receive a user-scoped R2 `PUT` key (`uploads/<userId>/...`) for direct browser transfer with live XHR upload progress tracking.
- **YouTube Ingestion (`POST /api/projects`)**: Also accepts validated `youtube.com` / `youtu.be` URLs processed downstream via `yt-dlp` inside the worker.
- **Atomic Credit Deduction & Refund Safety**: `deductCreditsTx` checks `creditMinutes >= Math.ceil(durationSeconds / 60)` and inserts a negative `usage` entry in `credit_transactions` inside a single PostgreSQL transaction before enqueueing the job. If BullMQ/Redis dispatch throws, the API automatically marks the project failed and executes `refundCredits`.

#### 2. Asynchronous Queue (`BullMQ` + `Redis`)
- Heavy media transcoding and LLM inference are decoupled from HTTP request lifecycles through the `clipforge-video-jobs` queue (`src/lib/queue.ts`).
- Two dedicated job types run on the standalone worker (`worker/index.ts`, default `WORKER_CONCURRENCY=1` for predictable CPU/rate-limit behavior):
  - `process-video`: End-to-end transcription discovery, viral highlight analysis, clip alignment, rendering, and R2 upload.
  - `render-clip`: Fast single-clip re-trim, style update, and `.ass` subtitle burn-in triggered from the workspace editor.
- Jobs configure bounded attempts (`attempts: 2`, exponential backoff `10s`) and persist intermediate discovery chunks, viral segments, and clip rows in PostgreSQL `pipeline_checkpoint` so transient failures resume without re-burning AI quota.

#### 3. Quota-Aware AI Transcription & Viral Highlight Detection
Implemented across [worker/video-engine.ts](worker/video-engine.ts) and [worker/ai-pipeline.ts](worker/ai-pipeline.ts):
- **Speech Audio Compression & Chunking**: Extracts lightweight `16 kHz` mono MP3 speech audio (`SPEECH_AUDIO_BITRATE=24k`) and splits long source files into manageable chunks (`AUDIO_CHUNK_SECONDS=120` default).
- **Discovery Phase Without Output Truncation**: Long Gemini discovery chunks (`>= 45s`) extract structured phrase segments (`text`, `start`, `end`) instead of verbose word-per-token arrays—keeping token footprints low, eliminating `MAX_TOKENS` cutoffs, and supplying clean timelines for viral scoring.
- **Quota-Aware Model Routing & Fallback**:
  - **Transcription chain (`transcribe`)**: Defaults to high-quota Lite models (`gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-flash-lite-latest` → `gemini-3-flash-preview`), with `OPENAI_API_KEY` (`whisper-1`) and `DEEPGRAM_API_KEY` (`nova-2`) provider support and optional `AI_MOCK_FALLBACK=true` offline testing.
  - **Highlight analysis chain (`highlight`)**: Defaults to `gemini-3-flash-preview` (with automatic fallback chain or `gpt-4o-mini` via OpenAI) to extract the top 3–5 standalone viral clips (`15–60s`), scored `1–100` with hook reasoning.
  - **Resilient Retry Controls**: Explicit per-request `AbortSignal.timeout` (`GEMINI_REQUEST_TIMEOUT_MS=90000`) and bounded transient retries cleanly handle `429` quota throttling, `5xx` errors, and `UND_ERR_HEADERS_TIMEOUT`.

#### 4. Frame-Accurate FFmpeg Rendering & Acoustic Subtitle Alignment
Implemented across [worker/video-engine.ts](worker/video-engine.ts), [worker/ass-generator.ts](worker/ass-generator.ts), and [worker/index.ts](worker/index.ts):
1. **Two-Stage Hybrid Seeking (`trimAndCropVerticalClip`)**: Uses hybrid pre-input + post-input `-ss` seeking alongside `aresample=async=1:first_pts=0` and `scale=1080:1920:force_original_aspect_ratio=increase`, `crop=1080:1920`, `setsar=1` so video frames and AAC audio reset accurately to `t = 0.000`.
2. **Acoustic Speech-Island Alignment (`alignClipTranscriptWithAudio`)**:
   - Extracts audio directly from the trimmed `t = 0.000` clip MP4.
   - Scans `8 kHz` mono PCM RMS energy (`detectSpeechIslandsFromPcm`) at `20 ms` granularity to locate real spoken voice intervals and pause boundaries.
   - Splits clips longer than `25s` cleanly at natural silence midpoints (`<= 22s` sub-slices via `splitAudioAtSilenceBoundaries`) for high-precision word-level transcription (`temperature: 0`, `maxOutputTokens: 16384`).
   - Applies `snapWordsToSpeechIslands` so captions anchor smoothly onto detected voice onset/offset intervals and saves aligned `transcriptWords` back to PostgreSQL `clips`.
3. **Dynamic `.ass` Burn-In (`burnAssSubtitlesOnClip`)**: Compiles active-word karaoke animations across 3 presets (`hormozi_green`, `clean_white`, `minimal_box`) and burns them cleanly while stream-copying the exact AAC audio track before uploading final MP4s to Cloudflare R2.

#### 5. Interactive Workspace Editing, Billing & Status Updates
- **3-Column Clip Studio (`/dashboard/projects/[id]`)**:
  - **Left Rail**: Ranked viral clip selector displaying duration, ready/rendering state, and `Viral Score` badges.
  - **Center Stage**: 9:16 video player supporting live R2 playback, burned-in subtitle awareness (preventing duplicate HTML overlay captions while still allowing an inspectable draft caption toggle), and a dual-thumb segment trim range slider.
  - **Right Inspector**: Full transcript & word-timestamp editor, caption preset switcher (`Emerald Highlight`, `Classic White`, `Bold Pop`), and `Re-render & Download MP4` dispatch (`POST /api/clips/[id]/render`).
- **Live Status Updates**: The dashboard and project views poll `/api/projects` and `/api/projects/[id]` every 3 seconds (`queued` → `transcribing` → `analyzing` → `rendering` → `completed` / `failed`) and display completion/ready states and rendered downloads immediately. *(Note: Transactional email completion notifications—e.g., via Resend—are not yet wired in the worker and can be attached at project completion in [worker/index.ts](worker/index.ts) as a future extension.)*
- **Billing & Credit Ledger (`/dashboard/billing`)**: Supports hosted **Xendit v2 Invoices** (`POST /api/payments/xendit/checkout`) + callback verification (`POST /api/webhooks/xendit`), as well as idempotent **Stripe Checkout / PaymentIntent webhooks** (`POST /api/webhooks/stripe`) backed by a unique `(user_id, type, reference_id)` database index to prevent double-crediting.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend & API** | Next.js 15 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS v4, Radix UI / shadcn primitives, Lucide icons, Zod |
| **Database & ORM** | PostgreSQL 16 + Drizzle ORM (`drizzle-orm`, `drizzle-kit`, `pg`) |
| **Object Storage** | Cloudflare R2 (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`) |
| **Async Queue & Worker** | BullMQ + Redis 7 (`ioredis`), standalone Node.js `tsx` worker |
| **AI Providers** | Google Gemini (`gemini-3.5-flash-lite`, `gemini-3-flash-preview`), OpenAI (`whisper-1`, `gpt-4o-mini`), Deepgram (`nova-2`) |
| **Media & Subtitles** | FFmpeg / FFprobe (`fluent-ffmpeg`), `libx264`, AAC audio, `libass` `.ass` caption burn-in, `yt-dlp` |
| **Auth & Billing** | Clerk-ready modular auth (`AUTH_MODE=demo \| clerk`), Xendit v2 Invoices & Webhooks, Stripe Webhooks |

---

## Project Structure

```text
├── docker-compose.yml                      # Local PostgreSQL 16 & Redis 7 services
├── drizzle.config.ts                       # Drizzle Kit schema & migration config
├── drizzle/                                # Versioned SQL migrations & snapshots
├── .env.example                            # Documented environment template (no secrets)
├── src/
│   ├── app/
│   │   ├── page.tsx                        # Landing page & interactive 9:16 preview
│   │   ├── dashboard/
│   │   │   ├── page.tsx                    # Creator dashboard & upload/YouTube modal
│   │   │   ├── projects/[id]/page.tsx      # 3-Column Clip Workspace editor
│   │   │   ├── billing/page.tsx            # Credit ledger, Xendit checkout & Stripe top-ups
│   │   │   └── settings/page.tsx           # Account & pipeline provider status
│   │   └── api/
│   │       ├── upload/presigned/route.ts   # POST: R2 presigned PUT URL generator
│   │       ├── projects/route.ts           # GET list / POST project + credit deduction
│   │       ├── projects/[id]/route.ts      # GET workspace payload / PATCH / DELETE
│   │       ├── projects/seed-sample/route.ts # POST: Seed 4-clip sample project
│   │       ├── clips/[id]/render/route.ts  # POST: Persist edits & enqueue render-clip
│   │       ├── credits/route.ts            # GET: Balance, ledger & non-secret config flags
│   │       ├── payments/xendit/checkout/route.ts # POST: Hosted Xendit invoice session
│   │       ├── webhooks/xendit/route.ts    # POST: Verified Xendit invoice fulfillment
│   │       └── webhooks/stripe/route.ts    # POST: Idempotent Stripe webhook fulfillment
│   ├── components/                         # Dashboard, workspace player, modal & UI primitives
│   ├── db/
│   │   ├── schema.ts                       # users, projects, clips, creditTransactions
│   │   └── index.ts                        # Singleton pg Pool + Drizzle client
│   └── lib/                                # auth, billing-plans, captions, credits, queue, r2, sample-data, xendit
└── worker/
    ├── index.ts                            # BullMQ worker (process-video & render-clip)
    ├── ai-pipeline.ts                      # Model routing, discovery segments, acoustic word snap & hook scoring
    ├── video-engine.ts                     # Hybrid seek trim, 9:16 FFmpeg filter, PCM speech-island VAD & .ass burn
    ├── ass-generator.ts                    # Styled .ass subtitle builder
    ├── storage.ts                          # R2 upload/download & yt-dlp YouTube ingestion
    ├── load-env.ts                         # Loads .env.local / .env for standalone worker runtime
    └── Dockerfile                          # Container image with Node 22, FFmpeg, fonts & yt-dlp
```

---

## Local Development & Deployment Guide

### 1. Prerequisites
- **Node.js `20+`** (tested with Node `24.x`)
- **Docker & Docker Compose** (for local PostgreSQL 16 and Redis 7)
- **FFmpeg & FFprobe** installed in `PATH` (or configured via `FFMPEG_PATH` / `FFPROBE_PATH`) when running the worker locally outside Docker
- **`yt-dlp`** (optional; required only for processing `youtube.com` / `youtu.be` URLs locally)

### 2. Start PostgreSQL & Redis
```bash
docker compose up -d
```

### 3. Configure Environment Variables
Copy `.env.example` into `.env.local` (loaded by Next.js) and `.env` (loaded by Docker / standalone worker):

```bash
cp .env.example .env.local
cp .env.example .env
```

> **Windows PowerShell:**
> ```powershell
> Copy-Item .env.example .env.local
> Copy-Item .env.example .env
> ```

Local Postgres (`localhost:5432`), Redis (`localhost:6379`), Demo Auth (`AUTH_MODE=demo`), and unsigned test webhook flags are pre-configured in `.env.example`. To run real cloud uploads, AI transcription, and billing:
- **Cloudflare R2**: Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET_NAME` (ensure your R2 bucket CORS policy permits browser `PUT` / `GET` from `http://localhost:3000`).
- **AI Providers**: Set `GEMINI_API_KEY` (supports both Google AI Studio `AIza...` keys and Vertex Express keys), or configure `OPENAI_API_KEY` / `DEEPGRAM_API_KEY`.
  - Set `AI_MOCK_FALLBACK=true` in `.env` for offline pipeline testing without external AI calls.
- **Billing (Optional)**: Configure `XENDIT_SECRET_KEY` + `XENDIT_WEBHOOK_TOKEN` and/or `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET`.

### 4. Install Dependencies & Apply Database Schema
```bash
npm install
npm run db:push
```
*(For migration-based workflows, run `npm run db:migrate` against the SQL files in `drizzle/`.)*

### 5. Run the Next.js Web App & BullMQ Worker
Start the web application (Terminal 1):
```bash
npm run dev
```

Start the background media/AI worker (Terminal 2):
```bash
npm run worker
```

Visit [http://localhost:3000](http://localhost:3000).

### 6. Instant Sample Walkthrough (Zero External Keys Needed)
1. Click **Try Instant Sample Project** on `/` or inside `/dashboard` to create a completed project (`POST /api/projects/seed-sample`) with **4 pre-scored playable clips**—no R2 credentials or video upload required.
2. Open the project to explore the **3-Column Clip Workspace**: toggle caption styles (`hormozi_green`, `clean_white`, `minimal_box`), preview synchronized overlays, adjust trim handles, or trigger `/dashboard/billing` test top-ups.

### 7. Worker Docker Deployment
A production container definition ships in [worker/Dockerfile](worker/Dockerfile) with `ffmpeg`, `fontconfig`, DejaVu/Liberation fonts (for `libass`), Python 3, and `yt-dlp`:

```bash
docker build -f worker/Dockerfile -t clipforge-worker .
docker run --env-file .env clipforge-worker
```

### 8. Deploying the Web App on Vercel
Because Vercel serverless functions cannot host long-running FFmpeg transcoding loops, run **the Next.js web app on Vercel** while hosting the worker via [worker/Dockerfile](worker/Dockerfile) (Railway, Render, Fly.io, or a VPS):

1. **Hosted PostgreSQL**: Provision Neon / Supabase / Vercel Postgres, set `DATABASE_URL` in Vercel (SSL is enabled automatically for non-local hosts), and apply the Drizzle schema once (`npm run db:push`).
2. **Hosted Redis**: Provision Upstash Redis (`rediss://...` TLS supported cleanly) and set `REDIS_URL` in both Vercel and your external worker.
3. **Cloudflare R2 CORS**: Add your Vercel domain (`https://your-app.vercel.app`) to the R2 bucket CORS `AllowedOrigins` (`GET`, `PUT`, `HEAD`) so direct presigned uploads and playback work from production.
4. **Verify Readiness**: After deploying, inspect `https://your-app.vercel.app/api/health` to confirm `databaseConnected`, `schemaReady`, `redisConfigured`, and `r2Configured` are `true`.

---

## API Reference

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/health` | `GET` | Non-secret readiness check verifying DB connectivity, Drizzle schema, Redis, and R2 env config. |
| `/api/upload/presigned` | `POST` | Validates file metadata (`mp4`/`mov`/`webm`/`mkv`, `<= 2 GB`) and returns a scoped R2 presigned `PUT` URL. |
| `/api/projects` | `GET` | Lists authenticated user projects (`?search=&status=`) with clips and live credit balance. |
| `/api/projects` | `POST` | Atomically deducts credit minutes, inserts project row, and dispatches BullMQ `process-video` (refunds on queue error). |
| `/api/projects/[id]` | `GET` | Returns project metadata, viral-score-ordered clips, and presigned playable R2 URLs. |
| `/api/projects/[id]` | `PATCH` / `DELETE` | Renames a project or cascades project + clip deletion. |
| `/api/projects/seed-sample` | `POST` | Seeds a 4-clip sample workspace without consuming credits. |
| `/api/clips/[id]/render` | `POST` | Persists trimmed timestamps, style preset, and edited `transcriptWords`, then queues `render-clip`. |
| `/api/credits` | `GET` | Returns user credit balance, transaction ledger, and non-secret provider readiness flags. |
| `/api/payments/xendit/checkout` | `POST` | Creates a hosted Xendit v2 credit-pack invoice checkout URL. |
| `/api/webhooks/xendit` | `POST` | Verifies `x-callback-token` and idempotently grants purchased credit minutes. |
| `/api/webhooks/stripe` | `POST` | Verifies Stripe signature (or test fallback) and idempotently grants credit minutes. |

---

## Verification & Quality Checks

```bash
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm run lint        # ESLint (next lint)
npm run build       # Production Next.js build verification
```
