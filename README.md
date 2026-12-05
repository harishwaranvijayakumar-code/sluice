# Sluice

**Event-Time Watermark Engine & Atomic Redis Lua Window Retraction Router**

Real-time streaming pipelines face an inherent trade-off between **completeness** and **latency** whenever mobile clients or distributed edge partitions deliver events out of order:
1. **Processing-Time Window Corruption:** Bucketing events by server arrival time (`arrivalTimeMs`) shifts delayed packets into later windows, distorting financial and operational metrics.
2. **Unbounded Window Stalls:** Waiting indefinitely for late arrivals blocks downstream dashboards, while naive hard cutoffs silently drop delayed events.

**Sluice** solves this by combining a **multi-partition Event-Time Watermark Tracker** (with idle-source detection) and an **atomic Redis Lua (`EVAL`) tumbling-window accumulator** (`ACCUMULATE_WINDOW_LUA`) that deduplicates retries, emits **window retraction diffs** inside an `allowedLateness` grace horizon, and isolates ultra-late stragglers to a side-output stream.

---

## Table of Contents

1. [System Architecture](#system-architecture)
2. [Core Mechanisms & Algorithmic Design](#core-mechanisms--algorithmic-design)
3. [Controlled Out-of-Order Stream Completeness Benchmarks](#controlled-out-of-order-stream-completeness-benchmarks)
4. [Daylight Spectrum Stream Observatory UI](#daylight-spectrum-stream-observatory-ui)
5. [HTTP API Reference & Diagnostic Headers](#http-api-reference--diagnostic-headers)
6. [Repository Structure](#repository-structure)
7. [Local Development, Testing & Verification](#local-development-testing--verification)
8. [Single-Service Production Deployment (Render)](#single-service-production-deployment-render)

---

## System Architecture

Sluice is organized as a TypeScript monorepo (`@sluice/proxy` + `@sluice/web`) compiled into a **single unified Node.js service**. In production, the Hono stream server hosts the statically exported Next.js 15 Daylight Spectrum UI alongside `/api/events/ingest`, live jitter/grace parameter controls, and a `250 ms` Server-Sent Events (`/events`) telemetry stream.

```text
                                  ┌───────────────────────────────────────────────────┐
                                  │             Upstash Redis (Lua Engine)            │
                                  │  • sluice:dedup:<eventId>      (SET NX Idempotency)│
                                  │  • sluice:win:sum:<windowId>   (Window Total)     │
                                  │  • sluice:win:ret:<windowId>   (Retraction Seq)   │
                                  └─────────────────────────▲─────────────────────────┘
                                                            │ Atomic EVAL (Dedup + Accumulate)
┌──────────────────────┐          ┌─────────────────────────┴─────────────────────────┐
│  Out-of-Order Stream │          │                Sluice Stream Engine               │
│  (4 Edge Partitions) ├─────────►│  1. Partition Watermark: max(eventTime) - skew    │
└──────────────────────┘          │  2. Cluster Watermark: min(activePartitionWMs)    │
                                  │  3. Lua Grace Check: On-Time / Retraction / Drop  │
                                  └───────┬─────────────────┬─────────────────┬───────┘
                                          │                 │                 │
                       watermark < end    │                 │                 │ watermark >= end
                       (On-Time)          │                 │                 │ + allowedLateness
                                          ▼                 ▼                 ▼
                                 ┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐
                                 │  Open Tumbling  │ │  Lua Retraction │ │    Straggler    │
                                 │  Window (+val)  │ │ Diff (#seq +val)│ │   Side-Output   │
                                 └────────┬────────┘ └────────┬────────┘ └────────┬────────┘
                                          │                   │                   │
┌──────────────────────┐          ┌───────▼───────────────────▼───────────────────▼───┐
│  Stream Observatory  │◄── SSE ──┤           Telemetry Ring Buffer (/events)         │
│  (Next.js 15 UI)     │  250 ms  │  • 2D scatter matrix, watermark cursor & diffs    │
└──────────────────────┘          └───────────────────────────────────────────────────┘
```

---

## Core Mechanisms & Algorithmic Design

### 1. Multi-Partition Event-Time Watermark Tracker (`apps/proxy/src/watermark.ts`)
* **Monotonic Cluster Horizon:** Each regional partition (`edge-ap-south`, `edge-eu-west`, `edge-us-east`, `edge-us-west`) maintains `partitionWatermark = maxEventTime − maxOutOfOrdernessMs`. The cluster watermark advances monotonically via `max(prevWatermark, min(activePartitionWatermarks))`.
* **Idle-Source Exclusion:** If a partition goes silent past `idleTimeoutMs`, it is flagged `idle: true` and excluded from the `min(...)` calculation so quiet regions never stall global window closure.

### 2. Atomic Redis Lua Window & Retraction Engine (`apps/proxy/src/windows.ts`)
Inside a single atomic Redis `EVAL` round-trip (`ACCUMULATE_WINDOW_LUA`), Sluice evaluates every incoming packet against its 5-second tumbling event-time window `[windowStart, windowEnd)`:
* **Idempotent Deduplication:** Claims `sluice:dedup:<eventId>` via `SET NX EX 300`, returning `DUPLICATE_IGNORED` on retried deliveries so window totals are never double-counted.
* **Three-Zone Watermark Classification:**
  * `watermarkMs < windowEnd`: **On-Time (`ON_TIME`)** — increments `sluice:win:sum:<windowId>`.
  * `windowEnd <= watermarkMs < windowEnd + allowedLateness`: **Late Retraction (`LATE_RETRACTION`)** — increments both the window total and retraction sequence `sluice:win:ret:<windowId>`, emitting a reconciled `previousTotal → updatedTotal` diff.
  * `watermarkMs >= windowEnd + allowedLateness`: **Straggler Side-Output (`STRAGGLER_DROPPED`)** — diverts ultra-late stragglers to an audit side-output without mutating closed windows.
* **Zero-Config Local Fallback:** Runs an identical in-memory state machine (`memory-fallback`) when Upstash Redis environment variables are omitted.

### 3. Live Processing-Time Baseline & Completeness Oracle (`apps/proxy/src/stream.ts`)
Every ingested packet is simultaneously bucketed into a ground-truth event-time ledger and a naive arrival-time (`arrivalTimeMs`) window ledger, exposing real-time **Window Volume Completeness (%)** across both paradigms.

---

## Controlled Out-of-Order Stream Completeness Benchmarks

The automated benchmark suite (`experiments/run-benchmark.ts`) launches an isolated Sluice server on port `4098` and replays out-of-order multi-partition streams sorted by wire arrival time:

| Benchmark Scenario | Events Ingested | Ground-Truth Volume | Event-Time Completeness | Processing-Time Completeness | Lua Retractions | Stragglers Side-Routed | `p50` Ingest | `p95` Ingest | `p99` Ingest |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **40% Out-of-Order Jitter (`+3.4s` skew)** | 200 | $10,000 | **100.0%** | 81.0% | **7** | 0 | 2.68 ms | 7.38 ms | **12.44 ms** |
| **20% Extreme Stragglers (`+6.5s` skew)** | 160 | $8,000 | **97.5%** | 78.8% | **16** | **4** | 2.30 ms | 3.47 ms | **4.55 ms** |

### Key Findings
* **100.0% Window Completeness Under `+3.4s` Cross-Window Jitter:** Naive processing-time windows mis-bucketed `$1,900` of delayed traffic (`81.0%` accuracy). Sluice reconciled **7 late cross-window arrivals** via atomic Lua retractions to achieve **100.0% volume completeness** at **12.44 ms `p99`** ingest latency.
* **Bounded State Under `+6.5s` Straggler Floods:** When extreme stragglers arrived past `windowEnd + allowedLateness`, Sluice reconciled **16 late events** inside the grace band and cleanly isolated **4 ultra-late stragglers** to side-output (`97.5%` completeness vs. `78.8%` processing-time) at **4.55 ms `p99`**.

---

## Daylight Spectrum Stream Observatory UI

The frontend (`apps/web`) pairs a **Luminous Daylight Titanium Canvas (`#F6F7FB`)** with an **Apple Chromatic Spectrum** palette (`#06B6D4` Cyan, `#4F46E5` Indigo, `#D946EF` Magenta, `#F59E0B` Amber, `#10B981` Emerald, and `#F43F5E` Coral) updated every `250 ms` via Server-Sent Events (`/events`):

1. **24-Event Jitter Duel (`HeroStreamDuel.tsx`):** One-click comparison on the landing page injecting 24 out-of-order events across 4 regional partitions to contrast Processing-Time volume drift against Event-Time Watermark + Lua Retraction accuracy.
2. **2D Event-Time vs. Processing-Time Scatter Matrix (`WatermarkScatterDeck.tsx`):** Plots every packet by `(eventTimeMs, arrivalTimeMs)` across 5-second tumbling window columns with a sweeping **Prismatic Watermark Cursor**, an `allowedLateness` grace band, and a **Advance Watermark (+2.5s)** trigger for idle sources.
3. **Tumbling Window & Multi-Partition Horizon Deck (`WindowComparisonDeck.tsx`):** Compares live `Event-Time Sum` vs. `Processing-Time Sum` per window (`OPEN`, `ALLOWED LATENESS`, `CLOSED`) alongside per-region watermark lag and `ACTIVE` / `IDLE` badges.
4. **Atomic Lua Retraction Stream & Packet Inspector (`ControlRoom.tsx`):** Tune ingestion rate (`0–100 RPS`), out-of-order rate (`10%–85%`), network jitter (`1.2s–8.0s`), and `allowedLateness` (`0s–6.0s`), or inspect individual retraction diffs (`$prev → $updated`).

---

## HTTP API Reference & Diagnostic Headers

### Stream Ingestion, Watermark & Telemetry Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/events/ingest` | Ingests `{ eventId, partition, eventTimeMs, arrivalTimeMs, value }` through the watermark & Lua engine |
| `POST` | `/admin/chaos` | Tunes `outOfOrderProb`, `maxJitterDelayMs`, `maxOutOfOrdernessMs`, and `allowedLatenessMs` |
| `POST` | `/admin/advance-watermark` | Advances the cluster watermark horizon by `stepMs` (default `2500 ms`) when sources go idle |
| `POST` | `/admin/traffic` | Starts or stops the built-in multi-partition out-of-order event generator (`0–160 events/s`) |
| `POST` | `/admin/reset` | Resets watermarks, tumbling window buckets, deduplication keys, retractions, and stats |
| `GET` | `/events` | Server-Sent Events (`text/event-stream`) streaming watermarks, window buckets, and packet traces |
| `GET` | `/health` | Liveness probe returning watermark state, completeness percentages, and storage mode |
| `GET` | `/ready` | Readiness probe verifying live Upstash Redis connectivity (`PING` round-trip latency) |

### Wire Diagnostic Headers

Every response from `POST /api/events/ingest` returns custom stream telemetry headers:

| Header | Example Value | Meaning |
| :--- | :--- | :--- |
| `X-Sluice-Classification` | `LATE_RETRACTION` | `ON_TIME`, `LATE_RETRACTION`, `STRAGGLER_DROPPED`, or `DUPLICATE_IGNORED` |
| `X-Sluice-Watermark-Ms` | `1733373305400` | Cluster event-time watermark evaluated at ingestion |
| `X-Sluice-Window-Id` | `win_1733373300000_1733373305000` | Deterministic 5-second tumbling event-time window identifier |
| `X-Sluice-Retraction-Seq` | `2` | Monotonic retraction revision number for the target window |
| `X-Sluice-Skew-Ms` | `3420` | Wire arrival skew (`arrivalTimeMs - eventTimeMs`) in milliseconds |

---

## Repository Structure

```text
sluice/
├── .github/
│   └── workflows/
│       └── ci.yml                 # Automated typecheck, unit tests & static UI build
├── apps/
│   ├── proxy/                     # @sluice/proxy — Hono stream router, Lua engine & node:test suite
│   │   ├── src/
│   │   │   ├── watermark.ts       # Multi-partition event-time watermark & idle-source tracker
│   │   │   ├── watermark.test.ts  # Tumbling bounds, monotonic advance & idle exclusion tests
│   │   │   ├── windows.ts         # Atomic Upstash Redis Lua window & retraction accumulator
│   │   │   ├── windows.test.ts    # On-time, retraction, straggler & deduplication tests
│   │   │   ├── stream.ts          # Stream ingestion engine, jitter generator & accuracy oracle
│   │   │   ├── stream.test.ts     # Cross-window jitter completeness vs. processing-time tests
│   │   │   └── index.ts           # Hono server, SSE observatory stream & static UI host
│   │   ├── .env.example
│   │   ├── package.json
│   │   └── tsconfig.json
│   └── web/                       # @sluice/web — Next.js 15 Daylight Spectrum UI
│       ├── src/
│       │   ├── app/
│       │   │   ├── control-room/  # Stream Observatory route (/control-room)
│       │   │   ├── globals.css    # Daylight titanium grid & Apple spectrum surfaces
│       │   │   ├── layout.tsx     # Plus Jakarta Sans + JetBrains Mono typography & Navbar
│       │   │   └── page.tsx       # Landing showcase & watermark invariants (/)
│       │   ├── components/
│       │   │   ├── ControlRoom.tsx
│       │   │   ├── HeroStreamDuel.tsx
│       │   │   ├── Navbar.tsx
│       │   │   ├── WatermarkScatterDeck.tsx
│       │   │   └── WindowComparisonDeck.tsx
│       │   └── types/
│       │       └── telemetry.ts
│       ├── next.config.ts         # Static export configuration (output: "export")
│       └── package.json
├── experiments/
│   ├── run-benchmark.ts           # 200-event jitter & 160-event straggler completeness benchmark
│   └── results.json               # Structured JSON benchmark report
├── package.json                   # Root npm workspaces & orchestration scripts
├── render.yaml                    # Single-service Render deployment blueprint
└── tsconfig.json                  # Root TypeScript configuration for benchmark scripts
```

---

## Local Development, Testing & Verification

### 1. Install Dependencies
```bash
npm install
```

### 2. Optional: Configure Upstash Redis
Sluice runs out of the box using its atomic in-memory fallback (`memory-fallback`). To execute window deduplication and retractions via Upstash Redis Lua scripts, copy `apps/proxy/.env.example` to `apps/proxy/.env`:

```env
PORT=4000
INSTANCE_ID=sluice-local-1
UPSTASH_REDIS_REST_URL=[https://your-instance.upstash.io](https://your-instance.upstash.io)
UPSTASH_REDIS_REST_TOKEN=your-upstash-rest-token
```

### 3. Run Typechecks, Unit Tests & Stream Completeness Benchmark
```bash
# Typecheck both @sluice/proxy and @sluice/web workspaces
npm run typecheck

# Run all 6 unit & out-of-order stream tests
npm test

# Run the out-of-order jitter & straggler completeness benchmark
npm run benchmark
```

### 4. Build & Launch Unified Server
```bash
# Export Next.js static bundle into apps/web/out
npm run build

# Start Hono stream engine + Stream Observatory UI on http://localhost:4000
npm start
```
* **Architecture & 24-Event Jitter Duel:** `http://localhost:4000/`
* **Live Stream Observatory:** `http://localhost:4000/control-room`

---

## Single-Service Production Deployment (Render)

Sluice deploys as a **single Render Web Service** using `render.yaml`:

1. Create an empty public GitHub repository named `sluice` (without default `README` or `.gitignore`) and push `main`.
2. Confirm the **Sluice CI** workflow passes under your GitHub repository's **Actions** tab.
3. In Render, create a **New Web Service** (or **New Blueprint Instance** pointing to `render.yaml`):
   * **Runtime:** `Node`
   * **Build Command:** `npm install && npm run build`
   * **Start Command:** `npm start`
   * **Health Check Path:** `/health`
4. Add `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` under **Environment Variables** in the Render dashboard. Once live, the Navbar status pill switches from `LOCAL ENGINE` to `UPSTASH LUA`.