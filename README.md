# Sluice · [Try Sluice](https://sluice-pg6d.onrender.com)

[![Sluice CI](https://img.shields.io/github/actions/workflow/status/harishwaranvijayakumar-code/sluice/ci.yml?style=for-the-badge&label=Sluice%20CI)](https://github.com/harishwaranvijayakumar-code/sluice/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Stream Server](https://img.shields.io/badge/Stream%20Server-Hono-E36002?style=for-the-badge&logo=hono&logoColor=white)](https://hono.dev/)
[![Stream Observatory](https://img.shields.io/badge/Observatory-Next.js%2015-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![State](https://img.shields.io/badge/State-Upstash%20Redis%20Lua-00E9A3?style=for-the-badge&logo=redis&logoColor=black)](https://upstash.com/)

**Sluice** is an event-time watermark engine and window retraction router that reconciles out-of-order streaming telemetry without sacrificing low-latency dashboarding or dropping recoverable late arrivals. By combining a **multi-partition Event-Time Watermark Tracker** (with idle-source detection) and an **atomic Upstash Redis Lua (`EVAL`) tumbling-window accumulator** (`ACCUMULATE_WINDOW_LUA`), Sluice deduplicates retries, emits **window retraction diffs** inside an `allowedLateness` grace window, and isolates ultra-late stragglers to a side-output stream[span_0](start_span)[span_0](end_span).

> **Interactive Stream Observatory:** Run a 24-event out-of-order jitter duel at `https://sluice-pg6d.onrender.com/` or inspect live 2D event-time vs. arrival-time scatter plots, watermark horizons, and retraction diffs at `https://sluice-pg6d.onrender.com/control-room`[span_1](start_span)[span_1](end_span).

---

## 1. Problem Formulation: Processing-Time Drift vs. Unbounded Stalls

Real-time streaming pipelines face a structural tension between **window completeness** and **processing latency** whenever mobile clients or distributed edge partitions deliver events out of chronological order[span_2](start_span)[span_2](end_span):

1. **Processing-Time Window Corruption:** Bucketing packets by server arrival time (`arrivalTimeMs`) shifts delayed events into later tumbling windows, distorting financial totals, volume metrics, and operational alerts[span_3](start_span)[span_3](end_span).
2. **Unbounded Window Stalls vs. Hard Cutoffs:** Waiting indefinitely for late arrivals blocks downstream visibility, while rigid cutoffs silently discard delayed events that still belong to an active or grace-bounded window[span_4](start_span)[span_4](end_span).

Sluice resolves this at the stream ingestion layer by tracking event-time watermarks per partition, computing a monotonic cluster horizon across active sources, and applying atomic Lua window updates and retractions[span_5](start_span)[span_5](end_span).

---

## 2. Core Mechanisms & Algorithmic Design

### 1. Multi-Partition Event-Time Watermark Tracker (`apps/proxy/src/watermark.ts`)
Each regional partition (`edge-ap-south`, `edge-eu-west`, `edge-us-east`, `edge-us-west`) tracks its own watermark bound and contributes to a monotonic global horizon:

* **Partition Watermark:** Computes `maxEventTime - maxOutOfOrdernessMs` per edge partition[span_6](start_span)[span_6](end_span).
* **Monotonic Cluster Watermark:** Advances monotonically via `max(prevWatermark, min(activePartitionWatermarks))` so watermarks never regress[span_7](start_span)[span_7](end_span).
* **Idle-Source Exclusion:** Marks silent partitions past `idleTimeoutMs` as `idle: true` and excludes them from `min(...)` so quiet regions do not stall global window closure[span_8](start_span)[span_8](end_span).

### 2. Atomic Redis Lua Window & Retraction Engine (`apps/proxy/src/windows.ts`)
Inside a single atomic Redis `EVAL` roundtrip (`ACCUMULATE_WINDOW_LUA`), Sluice evaluates each event against its 5-second tumbling event-time window `[windowStart, windowEnd)`:

* **Idempotent Deduplication:** Claims `sluice:dedup:<eventId>` via `SET NX EX 300`, returning `DUPLICATE_IGNORED` on retried deliveries to prevent double counting[span_9](start_span)[span_9](end_span).
* **Three-Zone Watermark Classification:**
  * `watermarkMs < windowEnd`: **On-Time (`ON_TIME`)** — increments `sluice:win:sum:<windowId>`[span_10](start_span)[span_10](end_span).
  * `windowEnd <= watermarkMs < windowEnd + allowedLateness`: **Late Retraction (`LATE_RETRACTION`)** — increments both the window sum and retraction sequence `sluice:win:ret:<windowId>`, emitting a reconciled `previousTotal -> updatedTotal` diff[span_11](start_span)[span_11](end_span).
  * `watermarkMs >= windowEnd + allowedLateness`: **Straggler Side-Output (`STRAGGLER_DROPPED`)** — diverts ultra-late stragglers to a side-output stream without mutating closed windows[span_12](start_span)[span_12](end_span).
* **Local Atomic Fallback:** Automatically runs an in-memory state machine (`memory-fallback`) with identical semantics when Upstash Redis credentials are unset[span_13](start_span)[span_13](end_span).

### 3. Live Processing-Time Baseline & Completeness Oracle (`apps/proxy/src/stream.ts`)
Every ingested packet updates both a ground-truth event-time ledger and a naive arrival-time (`arrivalTimeMs`) window ledger, reporting live **Window Volume Completeness (%)** across both approaches[span_14](start_span)[span_14](end_span).

---

## 3. System Architecture & Repository Layout

Sluice is organized as a TypeScript monorepo (`@sluice/proxy` + `@sluice/web`) compiled into a **single unified Node.js service**, where Hono serves `/api/events/ingest`, live jitter/grace parameter controls, a `250 ms` Server-Sent Events (`/events`) telemetry stream, and the statically exported Next.js 15 Daylight Spectrum UI[span_15](start_span)[span_15](end_span):

```mermaid
flowchart TD
    Stream["Out-of-Order Stream<br/>(4 Edge Partitions)"] --> Engine["Sluice Stream Engine (Hono)<br/>1. Partition Watermark: max(eventTime) - skew<br/>2. Cluster Watermark: min(activePartitionWMs)<br/>3. Lua Grace Check: On-Time / Retraction / Drop"]
    Engine <-->|"Atomic EVAL (Dedup + Accumulate)"| Redis[("Upstash Redis Lua Engine<br/>sluice:dedup:&lt;eventId&gt;<br/>sluice:win:sum:&lt;windowId&gt;<br/>sluice:win:ret:&lt;windowId&gt;")]

    Engine -->|"watermark &lt; end (On-Time)"| Open["Open Tumbling Window<br/>(+val)"]
    Engine -->|"end &lt;= watermark &lt; end + grace"| Retract["Lua Retraction Diff<br/>(#seq +val)"]
    Engine -->|"watermark &gt;= end + grace"| Straggler["Straggler Side-Output<br/>(Isolated Audit)"]

    Open --> SSE["Telemetry Ring Buffer<br/>GET /events (250 ms SSE)"]
    Retract --> SSE
    Straggler --> SSE
    SSE --> UI["Next.js 15 Stream Observatory<br/>(/control-room)"]
```

### Repository Layout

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
```[span_16](start_span)[span_16](end_span)

---

## 4. Controlled Out-of-Order Stream Completeness Benchmarks

`experiments/run-benchmark.ts` starts an isolated Sluice server on port `4098` and replays out-of-order multi-partition event streams sorted by wire arrival time[span_17](start_span)[span_17](end_span):

| Benchmark Scenario | Events | Ground-Truth Volume | Event-Time Completeness | Processing-Time Completeness | Lua Retractions | Stragglers Side-Routed | `p50` Ingest | `p95` Ingest | `p99` Ingest |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **40% Out-of-Order Jitter (`+3.4s` skew)** | `200` | `$10,000` | **`100.0%`** | `81.0%` | **`7`** | `0` | `2.68 ms` | `7.38 ms` | **`12.44 ms`** |
| **20% Extreme Stragglers (`+6.5s` skew)** | `160` | `$8,000` | **`97.5%`** | `78.8%` | **`16`** | **`4`** | `2.30 ms` | `3.47 ms` | **`4.55 ms`** |

### Empirical Takeaways
* **100.0% Window Completeness Under `+3.4s` Cross-Window Jitter:** Naive processing-time windows mis-bucketed `$1,900` of delayed events (`81.0%` completeness). Sluice reconciled **7 late cross-window arrivals** via atomic Lua retractions to reach **100.0% volume completeness** at **12.44 ms `p99`** ingest latency[span_18](start_span)[span_18](end_span).
* **Bounded State Under `+6.5s` Straggler Floods:** Under extreme straggler skew past `windowEnd + allowedLateness`, Sluice reconciled **16 late events** inside the grace window and routed **4 ultra-late stragglers** to side-output (`97.5%` completeness vs. `78.8%` processing-time) at **4.55 ms `p99`**[span_19](start_span)[span_19](end_span).

---

## 5. HTTP API Reference, Observatory UI & Wire Headers

### Daylight Spectrum Stream Observatory (`apps/web`)
Subscribes to `GET /events` (`250 ms` SSE cadence) over a Daylight Titanium Canvas (`#F6F7FB`) and Apple Chromatic Spectrum palette[span_20](start_span)[span_20](end_span):

* **24-Event Jitter Duel (`HeroStreamDuel.tsx`):** Injects 24 out-of-order events across 4 regional partitions on the landing page to compare Processing-Time drift against Event-Time Watermark + Lua Retraction accuracy[span_21](start_span)[span_21](end_span).
* **2D Event-Time vs. Processing-Time Scatter Matrix (`WatermarkScatterDeck.tsx`):** Plots every packet by `(eventTimeMs, arrivalTimeMs)` across 5-second tumbling window columns with a live watermark cursor, an `allowedLateness` grace band, and an **Advance Watermark (+2.5s)** action for idle sources[span_22](start_span)[span_22](end_span).
* **Tumbling Window & Multi-Partition Horizon Deck (`WindowComparisonDeck.tsx`):** Contrasts live `Event-Time Sum` vs. `Processing-Time Sum` per window (`OPEN`, `ALLOWED LATENESS`, `CLOSED`) alongside partition lag and `ACTIVE` / `IDLE` indicators[span_23](start_span)[span_23](end_span).
* **Atomic Lua Retraction Stream & Packet Inspector (`ControlRoom.tsx`):** Adjusts ingestion rate (`0–100 RPS`), out-of-order probability (`10%–85%`), network jitter (`1.2s–8.0s`), and `allowedLateness` (`0s–6.0s`), and inspects individual retraction diffs (`$prev -> $updated`)[span_24](start_span)[span_24](end_span).

### HTTP Endpoints

| Method | Endpoint | Semantics |
| :--- | :--- | :--- |
| `POST` | `/api/events/ingest` | Ingests `{ eventId, partition, eventTimeMs, arrivalTimeMs, value }` through the watermark and Lua engine |
| `POST` | `/admin/chaos` | Tunes `outOfOrderProb`, `maxJitterDelayMs`, `maxOutOfOrdernessMs`, and `allowedLatenessMs` |
| `POST` | `/admin/advance-watermark` | Advances the cluster watermark horizon by `stepMs` (default `2500 ms`) when sources go idle |
| `POST` | `/admin/traffic` | Starts or stops the built-in multi-partition out-of-order event generator (`0–160 events/s`) |
| `POST` | `/admin/reset` | Resets watermarks, tumbling window buckets, deduplication keys, retractions, and metrics |
| `GET` | `/events` | Server-Sent Events (`text/event-stream`) feed streaming watermarks, window buckets, and packet traces |
| `GET` | `/health` | Liveness probe returning watermark state, completeness percentages, and storage mode |
| `GET` | `/ready` | Readiness probe verifying live Upstash Redis connectivity (`PING` round-trip latency) |[span_25](start_span)[span_25](end_span)

### Wire Diagnostic Headers

| Header | Example | Meaning |
| :--- | :--- | :--- |
| `X-Sluice-Classification` | `LATE_RETRACTION` | `ON_TIME`, `LATE_RETRACTION`, `STRAGGLER_DROPPED`, or `DUPLICATE_IGNORED` |
| `X-Sluice-Watermark-Ms` | `1733373305400` | Cluster event-time watermark evaluated at ingestion |
| `X-Sluice-Window-Id` | `win_1733373300000_1733373305000` | Deterministic 5-second tumbling event-time window identifier |
| `X-Sluice-Retraction-Seq` | `2` | Monotonic retraction revision number for the target window |
| `X-Sluice-Skew-Ms` | `3420` | Wire arrival skew (`arrivalTimeMs - eventTimeMs`) in milliseconds |[span_26](start_span)[span_26](end_span)

---

## 6. Local Development & Single-Service Deployment

### Local Setup & Verification

```bash
git clone [https://github.com/harishwaranvijayakumar-code/sluice.git](https://github.com/harishwaranvijayakumar-code/sluice.git)
cd sluice
npm install
```

To execute window deduplication and retractions via Upstash Redis Lua scripts locally (optional; defaults to `memory-fallback` when unset), copy `apps/proxy/.env.example` to `apps/proxy/.env`[span_27](start_span)[span_27](end_span):

```env
PORT=4000
INSTANCE_ID=sluice-local-1
UPSTASH_REDIS_REST_URL=[https://your-instance.upstash.io](https://your-instance.upstash.io)
UPSTASH_REDIS_REST_TOKEN=your-upstash-rest-token
```[span_28](start_span)[span_28](end_span)

Run typechecks, unit/stream tests, the completeness benchmark, and the unified server[span_29](start_span)[span_29](end_span):

```bash
# Typecheck @sluice/proxy and @sluice/web workspaces
npm run typecheck

# Run all 6 unit & out-of-order stream tests
npm test

# Run the out-of-order jitter & straggler completeness benchmark
npm run benchmark

# Build Next.js static export into apps/web/out and start unified server on :4000
npm run build
npm start
```

Open `http://localhost:4000/` for the watermark invariants and 24-event duel, or `http://localhost:4000/control-room` for the live Stream Observatory[span_30](start_span)[span_30](end_span).

### Single-Service Production Deployment (Render)
Configured via `render.yaml` as a single Render Web Service[span_31](start_span)[span_31](end_span):

1. Create an empty public GitHub repository named `sluice` (without default `README` or `.gitignore`) and push `main`[span_32](start_span)[span_32](end_span).
2. Confirm the **Sluice CI** workflow passes under your GitHub repository's **Actions** tab[span_33](start_span)[span_33](end_span).
3. In Render, create a **New Web Service** (or **New Blueprint Instance** pointing to `render.yaml`) with runtime `Node`, build command `npm install && npm run build`, start command `npm start`, and health check path `/health`[span_34](start_span)[span_34](end_span).
4. Add `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` under **Environment Variables** in the Render dashboard; once live, the Navbar status pill switches from `LOCAL ENGINE` to `UPSTASH LUA`[span_35](start_span)[span_35](end_span).
