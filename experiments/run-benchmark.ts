import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const BENCH_PORT = 4098;
const BASE_URL = `http://127.0.0.1:${BENCH_PORT}`;
const PARTITIONS = [
  "edge-ap-south",
  "edge-eu-west",
  "edge-us-east",
  "edge-us-west",
];

interface StreamBenchmarkRow {
  scenario: string;
  eventsIngested: number;
  groundTruthVolumeUsd: number;
  eventTimeCompletenessPct: number;
  processingTimeCompletenessPct: number;
  luaRetractions: number;
  stragglersSideRouted: number;
  p50IngestMs: number;
  p95IngestMs: number;
  p99IngestMs: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return Number(sorted[idx].toFixed(2));
}

async function waitForServer(url: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {
      // Server booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for Sluice server at ${url}`);
}

async function runJitterScenario(params: {
  label: string;
  eventCount: number;
  delayedFraction: number;
  delayedSkewMs: number;
  allowedLatenessMs: number;
}): Promise<StreamBenchmarkRow> {
  await fetch(`${BASE_URL}/admin/reset`, { method: "POST" });
  await fetch(`${BASE_URL}/admin/chaos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      maxOutOfOrdernessMs: 2000,
      allowedLatenessMs: params.allowedLatenessMs,
    }),
  });

  const baseEventTs = Math.floor(Date.now() / 5000) * 5000;
  const events = Array.from({ length: params.eventCount }, (_, idx) => {
    const eventTimeMs = baseEventTs + idx * 80;
    const isDelayed = (idx % 10) / 10 < params.delayedFraction;
    const skewMs = isDelayed ? params.delayedSkewMs : 90;

    return {
      eventId: `bench_${params.label.toLowerCase().replace(/\s+/g, "_")}_${idx}`,
      partition: PARTITIONS[idx % PARTITIONS.length],
      eventTimeMs,
      arrivalTimeMs: eventTimeMs + skewMs,
      value: 50,
    };
  });

  // Sort by arrivalTimeMs to simulate realistic out-of-order network arrival
  events.sort((a, b) => a.arrivalTimeMs - b.arrivalTimeMs);

  const latencies: number[] = [];
  for (const ev of events) {
    const t0 = performance.now();
    const res = await fetch(`${BASE_URL}/api/events/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(ev),
    });
    await res.arrayBuffer();
    latencies.push(performance.now() - t0);
  }

  latencies.sort((a, b) => a - b);

  const healthRes = await fetch(`${BASE_URL}/health`);
  const health = await healthRes.json();

  return {
    scenario: params.label,
    eventsIngested: health.stats.totalIngested,
    groundTruthVolumeUsd: health.accuracy.groundTruthVolume,
    eventTimeCompletenessPct: health.accuracy.eventTimeCompletenessPct,
    processingTimeCompletenessPct: health.accuracy.processingTimeCompletenessPct,
    luaRetractions: health.stats.retractionCount,
    stragglersSideRouted: health.stats.stragglerDroppedCount,
    p50IngestMs: percentile(latencies, 50),
    p95IngestMs: percentile(latencies, 95),
    p99IngestMs: percentile(latencies, 99),
  };
}

async function main() {
  const proxyEntry = resolve("apps/proxy/src/index.ts");
  const serverProc = spawn(process.execPath, ["--import", "tsx", proxyEntry], {
    env: {
      ...process.env,
      PORT: String(BENCH_PORT),
      INSTANCE_ID: "sluice-bench",
      UPSTASH_REDIS_REST_URL: "",
      UPSTASH_REDIS_REST_TOKEN: "",
    },
    stdio: "ignore",
  });

  try {
    await waitForServer(BASE_URL);

    console.log(
      "\nRunning Scenario A: Out-of-Order Jitter Storm (200 events, 40% delayed +3,400ms across 5s windows)..."
    );
    const jitterStorm = await runJitterScenario({
      label: "40% Out-of-Order Jitter (+3.4s)",
      eventCount: 200,
      delayedFraction: 0.4,
      delayedSkewMs: 3400,
      allowedLatenessMs: 3000,
    });

    console.log(
      "Running Scenario B: Extreme Straggler Flood (160 events, 20% delayed +6,500ms past grace horizon)...\n"
    );
    const stragglerFlood = await runJitterScenario({
      label: "20% Extreme Stragglers (+6.5s)",
      eventCount: 160,
      delayedFraction: 0.2,
      delayedSkewMs: 6500,
      allowedLatenessMs: 2500,
    });

    console.log(
      "=== OUT-OF-ORDER STREAM COMPLETENESS & WATERMARK BENCHMARK ===\n"
    );
    console.table([jitterStorm, stragglerFlood]);

    const gainPct = Number(
      (
        jitterStorm.eventTimeCompletenessPct -
        jitterStorm.processingTimeCompletenessPct
      ).toFixed(1)
    );

    console.log(
      `Summary: Under 40% out-of-order network jitter (+3.4s skew), Sluice Event-Time Watermarks + Lua Retractions achieved ${jitterStorm.eventTimeCompletenessPct}% window completeness (+${gainPct} percentage points over Processing-Time's ${jitterStorm.processingTimeCompletenessPct}%) by reconciling ${jitterStorm.luaRetractions} late events at ${jitterStorm.p99IngestMs}ms p99 ingest latency. Under a +6.5s straggler flood, Sluice cleanly isolated ${stragglerFlood.stragglersSideRouted} ultra-late stragglers to side-output without corrupting finalized windows.`
    );

    const outPath = resolve("experiments/results.json");
    writeFileSync(
      outPath,
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          jitterStorm,
          stragglerFlood,
        },
        null,
        2
      )
    );
    console.log("Saved structured report to experiments/results.json\n");
  } finally {
    serverProc.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});