# Sluice · [Try Sluice](https://sluice-pg6d.onrender.com)

[![Sluice CI](https://img.shields.io/github/actions/workflow/status/harishwaranvijayakumar-code/sluice/ci.yml?style=for-the-badge&label=Sluice%20CI)](https://github.com/harishwaranvijayakumar-code/sluice/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Stream Engine](https://img.shields.io/badge/Engine-Hono-E36002?style=for-the-badge&logo=hono&logoColor=white)](https://hono.dev/)
[![Observatory UI](https://img.shields.io/badge/Observatory%20UI-Next.js%2015-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![State](https://img.shields.io/badge/State-Upstash%20Redis%20Lua-00E9A3?style=for-the-badge&logo=redis&logoColor=black)](https://upstash.com/)

**Sluice** is an event-time watermark engine and atomic Redis Lua window retraction router designed to preserve streaming window completeness under out-of-order network delivery[span_0](start_span)[span_0](end_span). By pairing a multi-partition event-time watermark tracker with idle-source exclusion and a single-roundtrip Upstash Redis Lua (`EVAL`) tumbling-window accumulator (`ACCUMULATE_WINDOW_LUA`), Sluice deduplicates retries, emits window retraction diffs inside an `allowedLateness` grace band, and routes ultra-late stragglers to a side-output stream[span_1](start_span)[span_1](end_span).

> **Interactive Stream Observatory:** Contrast processing-time window drift against event-time watermark reconciliation at `https://sluice-pg6d.onrender.com/` or inspect live 2D scatter plots, watermark cursors, and retraction diffs at `https://sluice-pg6d.onrender.com/control-room`[span_2](start_span)[span_2](end_span).

---

## 1. Problem Formulation: Processing-Time Drift vs. Bounded Lateness

Real-time streaming pipelines face a structural trade-off between **completeness** and **latency** whenever mobile clients or geographically distributed partitions deliver packets out of order[span_3](start_span)[span_3](end_span):

1. **Processing-Time Window Corruption:** Bucketing events by server arrival time (`arrivalTimeMs`) shifts delayed packets into subsequent windows, distorting financial totals and operational metrics[span_4](start_span)[span_4](end_span).
2. **Unbounded Stalls vs. Blind Cutoffs:** Waiting indefinitely for stragglers blocks real-time dashboards, whereas rigid window cutoffs silently discard late events that still belong to historical buckets[span_5](start_span)[span_5](end_span).

Sluice resolves this trade-off across three coupled layers: event-time watermark tracking across partitions, atomic Lua window accumulation with deduplication and retractions, and a parallel processing-time completeness oracle[span_6](start_span)[span_6](end_span).

---

## 2. Core Mechanisms & Algorithmic Design

### 1. Multi-Partition Event-Time Watermark Tracker (`apps/proxy/src/watermark.ts`)
Each regional partition (`edge-ap-south`, `edge-eu-west`, `edge-us-east`, `edge-us-west`) computes a local watermark from observed event timestamps minus bounded out-of-orderness (`maxOutOfOrdernessMs`), and the cluster watermark advances monotonically across active partitions:

$$W_{\text{part}, p} = \max(t_{\text{event}, p}) - \Delta_{\text{ooo}}$$

$$W_{\text{cluster}, t} = \max\Big(W_{\text{cluster}, t-1},\ \min_{p \in A_t} W_{\text{part}, p}\Big)$$

If a partition remains silent past `idleTimeoutMs`, Sluice marks it `idle: true` and excludes it from the active set $A_t$ so quiet regions do not stall global window progression[span_7](start_span)[span_7](end_span).

### 2. Atomic Redis Lua Window & Retraction Engine (`apps/proxy/src/windows.ts`)
Inside a single atomic Redis `EVAL` roundtrip (`ACCUMULATE_WINDOW_LUA`), Sluice evaluates every packet against its 5-second tumbling event-time window `[windowStart, windowEnd)`[span_8](start_span)[span_8](end_span):

* **Idempotent Deduplication:** Claims `sluice:dedup:<eventId>` via `SET NX EX 300`, returning `DUPLICATE_IGNORED` on retried deliveries so window totals are never double-counted.
* **On-Time Accumulation (`ON_TIME`):** When `watermarkMs < windowEnd`, increments `sluice:win:sum:<windowId>`.
* **Late Retraction Diffs (`LATE_RETRACTION`):** When `windowEnd <= watermarkMs < windowEnd + allowedLateness`, increments both `sluice:win:sum:<windowId>` and retraction sequence `sluice:win:ret:<windowId>`, emitting a reconciled `previousTotal -> updatedTotal` diff.
* **Straggler Side-Output (`STRAGGLER_DROPPED`):** When `watermarkMs >= windowEnd + allowedLateness`, diverts ultra-late arrivals to an audit side-output without mutating closed windows.
* **Zero-Config Local Fallback:** Runs an in-memory state machine (`memory-fallback`) with identical window, deduplication, and retraction semantics when Upstash Redis credentials are omitted[span_9](start_span)[span_9](end_span).

### 3. Processing-Time Baseline & Completeness Oracle (`apps/proxy/src/stream.ts`)
Every ingested event is simultaneously recorded in a ground-truth event-time ledger and a naive arrival-time (`arrivalTimeMs`) window ledger, computing real-time **Window Volume Completeness (%)** across both paradigms[span_10](start_span)[span_10](end_span).

---

## 3. System Architecture & Repository Layout

Sluice is structured as a TypeScript monorepo (`@sluice/proxy` + `@sluice/web`) compiled into a single unified Node.js service where Hono serves `/api/events/ingest`, watermark/jitter controls, Server-Sent Events (`/events`), and the statically exported Next.js 15 Daylight Spectrum UI[span_11](start_span)[span_11](end_span).

```mermaid
flowchart TD
    Stream["Out-of-Order Stream<br/>(4 Edge Partitions)"] --> Engine["Sluice Stream Engine (Hono)<br/>1. Partition Watermark: max(eventTime) - skew<br/>2. Cluster Watermark: min(activePartitionWMs)<br/>3. Lua Grace Evaluation"]
    Engine <-->|"Atomic EVAL (Dedup + Accumulate)"| Redis[("Upstash Redis Lua Engine<br/>sluice:dedup:&lt;eventId&gt;<br/>sluice:win:sum:&lt;windowId&gt;<br/>sluice:win:ret:&lt;windowId&gt;")]

    Engine -->|"watermark < end (On-Time)"| OpenWin["Open Tumbling Window<br/>(+val)"]
    Engine -->|"Within allowedLateness"| Retract["Lua Retraction Diff<br/>(#seq +val)"]
    Engine -->|"watermark >= end + allowedLateness"| Straggler["Straggler Side-Output<br/>(Isolated Audit Stream)"]

    OpenWin --> SSE["Telemetry Ring Buffer<br/>GET /events (250 ms SSE)"]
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
```

---

## 4. Controlled Out-of-Order Stream Completeness Benchmarks

`experiments/run-benchmark.ts` starts an isolated Sluice server on port `4098` and replays multi-partition out-of-order streams ordered by wire arrival time[span_12](start_span)[span_12](end_span):

| Benchmark Scenario | Events | Ground-Truth Volume | Event-Time Completeness | Processing-Time Completeness | Lua Retractions | Stragglers Side-Routed | `p50` Ingest | `p95` Ingest | `p99` Ingest |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **40% Out-of-Order Jitter (`+3.4s` skew)** | `200` | `$10,000` | **`100.0%`** | `81.0%` | **`7`** | `0` | `2.68 ms` | `7.38 ms` | **`12.44 ms`** |
| **20% Extreme Stragglers (`+6.5s` skew)** | `160` | `$8,000` | **`97.5%`** | `78.8%` | **`16`** | **`4`** | `2.30 ms` | `3.47 ms` | **`4.55 ms`** |

### Empirical Takeaways
* **100.0% Volume Completeness Under `+3.4s` Jitter:** Naive arrival-time bucketing misallocated `$1,900` of delayed events (`81.0%` completeness), whereas Sluice reconciled **7** cross-window late arrivals via atomic Lua retractions to reach **100.0%** completeness at **12.44 ms `p99`** ingest latency.
* **97.5% Completeness & Side-Output Isolation Under `+6.5s` Stragglers:** Reconciled **16** late events inside the grace band and routed **4** ultra-late stragglers past `windowEnd + allowedLateness` to side-output (`97.5%` vs. `78.8%` processing-time) at **4.55 ms `p99`**.[span_13](start_span)[span_13](end_span)

---

## 5. HTTP API Reference, Observatory UI & Wire Headers

### Daylight Spectrum Stream Observatory (`apps/web`)
Subscribes to `GET /events` (`250 ms` SSE cadence) across four interactive views:

* **24-Event Jitter Duel (`HeroStreamDuel.tsx`):** Injects 24 out-of-order packets across 4 edge partitions to contrast Processing-Time drift against Event-Time Watermark + Lua Retraction accuracy.
* **2D Event-Time vs. Processing-Time Scatter Matrix (`WatermarkScatterDeck.tsx`):** Plots packets by `(eventTimeMs, arrivalTimeMs)` across 5-second tumbling windows with a **Prismatic Watermark Cursor**, an `allowedLateness` grace band, and an **Advance Watermark (+2.5s)** button for idle sources.
* **Tumbling Window & Multi-Partition Horizon Deck (`WindowComparisonDeck.tsx`):** Compares `Event-Time Sum` vs. `Processing-Time Sum` per window (`OPEN`, `ALLOWED LATENESS`, `CLOSED`) alongside per-region lag and `ACTIVE` / `IDLE` badges.
* **Atomic Lua Retraction Stream & Packet Inspector (`ControlRoom.tsx`):** Adjusts ingestion rate (`0–100 RPS`), out-of-order rate (`10%–85%`), network jitter (`1.2s–8.0s`), and `allowedLateness` (`0s–6.0s`), and inspects retraction diffs (`$prev -> $updated`).[span_14](start_span)[span_14](end_span)

### HTTP Endpoints

| Method | Endpoint | Semantics |
| :--- | :--- | :--- |
| `POST` | `/api/events/ingest` | Ingests `{ eventId, partition, eventTimeMs, arrivalTimeMs, value }` through the watermark and Lua engine. |
| `POST` | `/admin/chaos` | Tunes `outOfOrderProb`, `maxJitterDelayMs`, `maxOutOfOrdernessMs`, and `allowedLatenessMs`. |
| `POST` | `/admin/advance-watermark` | Advances the cluster watermark by `stepMs` (default `2500 ms`) when sources go idle. |
| `POST` | `/admin/traffic` | Starts or stops the built-in multi-partition out-of-order generator (`0–160 events/s`). |
| `POST` | `/admin/reset` | Resets watermarks, window totals, deduplication keys, retractions, and metrics. |
| `GET` | `/events` | Server-Sent Events (`text/event-stream`) feed streaming watermarks, windows, and packet traces. |
| `GET` | `/health` & `/ready` | Liveness probe and live Upstash Redis `PING` readiness probe. |[span_15](start_span)[span_15](end_span)

### Wire Diagnostic Headers

| Header | Example | Meaning |
| :--- | :--- | :--- |
| `X-Sluice-Classification` | `LATE_RETRACTION` | `ON_TIME`, `LATE_RETRACTION`, `STRAGGLER_DROPPED`, or `DUPLICATE_IGNORED` |
| `X-Sluice-Watermark-Ms` | `1733373305400` | Cluster event-time watermark evaluated at ingestion |
| `X-Sluice-Window-Id` | `win_1733373300000_1733373305000` | Deterministic 5-second tumbling event-time window identifier |
| `X-Sluice-Retraction-Seq` | `2` | Monotonic retraction sequence number for the window |
| `X-Sluice-Skew-Ms` | `3420` | Wire arrival skew (`arrivalTimeMs - eventTimeMs`) in milliseconds |[span_16](start_span)[span_16](end_span)

---

## 6. Local Development & Single-Service Deployment

### Local Setup & Verification

```bash
git clone [https://github.com/harishwaranvijayakumar-code/sluice.git](https://github.com/harishwaranvijayakumar-code/sluice.git)
cd sluice
npm install
```

To run against distributed Upstash Redis Lua scripts locally (optional; defaults to `memory-fallback` when unset), copy `apps/proxy/.env.example` to `apps/proxy/.env`[span_17](start_span)[span_17](end_span):

```env
PORT=4000
INSTANCE_ID=sluice-local-1
UPSTASH_REDIS_REST_URL=[https://your-instance.upstash.io](https://your-instance.upstash.io)
UPSTASH_REDIS_REST_TOKEN=your-upstash-rest-token
```

Run typechecks, unit/stream tests, the completeness benchmark, and the unified server[span_18](start_span)[span_18](end_span):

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

Open `http://localhost:4000/` for the 24-event jitter duel or `http://localhost:4000/control-room` for the live Stream Observatory[span_19](start_span)[span_19](end_span).

### Single-Service Production Deployment (Render)
Configured via `render.yaml` as a single Render Web Service hosting both the Hono stream engine and static Next.js frontend[span_20](start_span)[span_20](end_span):

* **Build Command:** `npm install && npm run build`
* **Start Command:** `npm start`
* **Health Check Path:** `/health`
* **Environment Variables:** `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` (when configured, the Navbar status pill switches from `LOCAL ENGINE` to `UPSTASH LUA`)[span_21](start_span)[span_21](end_span)
