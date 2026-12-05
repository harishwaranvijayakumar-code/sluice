import "dotenv/config";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { SluiceStreamEngine } from "./stream.js";
import { WatermarkTracker } from "./watermark.js";
import {
  getStorageMode,
  initWindowStore,
  pingRedis,
  WindowStateStore,
} from "./windows.js";

const PORT = Number(process.env.PORT ?? 4000);
const INSTANCE_ID = process.env.INSTANCE_ID ?? `sluice-${PORT}`;

const storageMode = initWindowStore();
const watermark = new WatermarkTracker();
const windowStore = new WindowStateStore();
const streamEngine = new SluiceStreamEngine(watermark, windowStore);

const PARTITIONS = [
  "edge-ap-south",
  "edge-eu-west",
  "edge-us-east",
  "edge-us-west",
];

let trafficTimer: NodeJS.Timeout | null = null;
let trafficRps = 0;
let trafficEndsAt = 0;
let eventSeq = 0;

function stopTrafficGenerator(): void {
  if (trafficTimer) {
    clearInterval(trafficTimer);
    trafficTimer = null;
  }
  trafficRps = 0;
  trafficEndsAt = 0;
}

function startTrafficGenerator(rps: number, durationSec: number): void {
  stopTrafficGenerator();
  if (rps <= 0) return;

  trafficRps = Math.min(160, Math.max(1, rps));
  trafficEndsAt = Date.now() + durationSec * 1000;

  const tickMs = 90;
  const batchSize = Math.max(1, Math.round((trafficRps * tickMs) / 1000));

  trafficTimer = setInterval(() => {
    if (Date.now() >= trafficEndsAt) {
      stopTrafficGenerator();
      return;
    }

    for (let i = 0; i < batchSize; i++) {
      eventSeq += 1;
      const partition = PARTITIONS[eventSeq % PARTITIONS.length];
      const synthetic = streamEngine.generateSyntheticEvent(eventSeq, partition);
      void streamEngine.ingestEvent(synthetic);
    }
  }, tickMs);
}

const app = new Hono();

app.use(
  "*",
  cors({
    origin: "*",
    exposeHeaders: [
      "X-Sluice-Classification",
      "X-Sluice-Watermark-Ms",
      "X-Sluice-Window-Id",
      "X-Sluice-Retraction-Seq",
      "X-Sluice-Skew-Ms",
    ],
  })
);

app.get("/health", (c) => {
  const wmSnap = watermark.getSnapshot();
  const winSnap = windowStore.getWindowSnapshot(
    wmSnap.clusterWatermarkMs,
    wmSnap.allowedLatenessMs
  );

  return c.json({
    ok: true,
    service: "sluice-stream",
    instanceId: INSTANCE_ID,
    storage: getStorageMode(),
    watermark: wmSnap,
    accuracy: winSnap.accuracy,
    stats: streamEngine.stats,
  });
});

app.get("/ready", async (c) => {
  try {
    const ping = await pingRedis();
    return c.json({
      ready: true,
      storage: getStorageMode(),
      redisPingMs: ping.latencyMs,
    });
  } catch (err) {
    return c.json(
      {
        ready: false,
        storage: getStorageMode(),
        error: err instanceof Error ? err.message : "Redis readiness failed",
      },
      503
    );
  }
});

// Primary Event-Time Watermark & Retraction Ingestion Endpoint
app.post("/api/events/ingest", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  eventSeq += 1;

  const now = Date.now();
  const eventId =
    typeof body.eventId === "string" && body.eventId.trim()
      ? body.eventId.trim()
      : `ev_${now.toString(36)}_${eventSeq}`;
  const partition =
    typeof body.partition === "string" && body.partition.trim()
      ? body.partition.trim()
      : PARTITIONS[eventSeq % PARTITIONS.length];
  const eventTimeMs =
    typeof body.eventTimeMs === "number" ? body.eventTimeMs : now;
  const arrivalTimeMs =
    typeof body.arrivalTimeMs === "number" ? body.arrivalTimeMs : now;
  const value =
    typeof body.value === "number" && body.value > 0 ? body.value : 50;

  const trace = await streamEngine.ingestEvent({
    eventId,
    partition,
    eventTimeMs,
    arrivalTimeMs,
    value,
  });

  c.header("X-Sluice-Classification", trace.classification);
  c.header("X-Sluice-Watermark-Ms", String(trace.watermarkMs));
  c.header("X-Sluice-Window-Id", trace.windowId);
  c.header("X-Sluice-Retraction-Seq", String(trace.retractionSeq));
  c.header("X-Sluice-Skew-Ms", String(trace.skewDelayMs));

  return c.json({ ok: true, trace });
});

// Tune Out-of-Order Jitter, Watermark Lag & Allowed Lateness Horizon
app.post("/admin/chaos", async (c) => {
  const body = await c.req.json().catch(() => ({}));

  if (typeof body.outOfOrderProb === "number") {
    streamEngine.chaos.outOfOrderProb = Math.min(
      0.95,
      Math.max(0, body.outOfOrderProb)
    );
  }
  if (typeof body.maxJitterDelayMs === "number") {
    streamEngine.chaos.maxJitterDelayMs = Math.min(
      12000,
      Math.max(100, body.maxJitterDelayMs)
    );
  }
  if (typeof body.maxOutOfOrdernessMs === "number") {
    streamEngine.chaos.maxOutOfOrdernessMs = Math.min(
      8000,
      Math.max(200, body.maxOutOfOrdernessMs)
    );
    watermark.maxOutOfOrdernessMs = streamEngine.chaos.maxOutOfOrdernessMs;
  }
  if (typeof body.allowedLatenessMs === "number") {
    streamEngine.chaos.allowedLatenessMs = Math.min(
      10000,
      Math.max(0, body.allowedLatenessMs)
    );
    watermark.allowedLatenessMs = streamEngine.chaos.allowedLatenessMs;
  }

  return c.json({ ok: true, chaos: streamEngine.chaos });
});

// Manually Advance Idle-Source Watermark Horizon
app.post("/admin/advance-watermark", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const stepMs = typeof body.stepMs === "number" ? body.stepMs : 2500;
  const nextWm = watermark.advanceWatermarkBy(stepMs);
  return c.json({ ok: true, clusterWatermarkMs: nextWm });
});

// Built-In Out-of-Order Stream Generator Control
app.post("/admin/traffic", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const rps = typeof body.rps === "number" ? body.rps : 0;
  const durationSec =
    typeof body.durationSec === "number" ? body.durationSec : 40;

  startTrafficGenerator(rps, durationSec);
  return c.json({
    ok: true,
    traffic: {
      rps: trafficRps,
      remainingSec: Math.max(0, Math.round((trafficEndsAt - Date.now()) / 1000)),
    },
  });
});

// Reset Watermarks, Window Buckets, Retractions & Telemetry
app.post("/admin/reset", async (c) => {
  stopTrafficGenerator();
  watermark.reset();
  streamEngine.resetStats();
  await windowStore.reset();
  return c.json({ ok: true });
});

// Real-Time Server-Sent Events (SSE) Telemetry Stream
app.get("/events", (c) => {
  return streamSSE(c, async (stream) => {
    let closed = false;
    stream.onAbort(() => {
      closed = true;
    });

    while (!closed) {
      const wmSnap = watermark.getSnapshot();
      const winSnap = windowStore.getWindowSnapshot(
        wmSnap.clusterWatermarkMs,
        wmSnap.allowedLatenessMs
      );

      const payload = {
        timestamp: Date.now(),
        instanceId: INSTANCE_ID,
        storage: getStorageMode(),
        watermark: wmSnap,
        windows: winSnap,
        stats: streamEngine.stats,
        chaos: streamEngine.chaos,
        traffic: {
          rps: trafficRps,
          remainingSec: Math.max(
            0,
            Math.round((trafficEndsAt - Date.now()) / 1000)
          ),
        },
        traces: streamEngine.getRecentTraces(45),
      };

      await stream.writeSSE({
        event: "telemetry",
        data: JSON.stringify(payload),
      });

      await stream.sleep(250);
    }
  });
});

// Serve Static Next.js 15 Export in Single-Service Production Mode
app.use("/*", serveStatic({ root: "../web/out" }));
app.get("*", serveStatic({ path: "../web/out/index.html" }));

serve({ fetch: app.fetch, port: PORT }, () => {
  console.log(
    `Sluice [${INSTANCE_ID}] listening on http://localhost:${PORT} (${storageMode})`
  );
});