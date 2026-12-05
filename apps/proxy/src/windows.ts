import { Redis } from "@upstash/redis";
import type { WindowClassification } from "./watermark.js";

export interface WindowBucketRecord {
  windowId: string;
  windowStartMs: number;
  windowEndMs: number;
  mode: "EVENT_TIME" | "PROCESSING_TIME";
  totalValue: number;
  eventCount: number;
  onTimeCount: number;
  retractionCount: number;
  lastUpdatedAtMs: number;
  status: "OPEN" | "ALLOWED_LATENESS" | "CLOSED";
}

export interface RetractionDiff {
  id: string;
  timestampMs: number;
  windowId: string;
  eventId: string;
  partition: string;
  addedValue: number;
  previousTotal: number;
  updatedTotal: number;
  retractionSeq: number;
  latenessBeyondWatermarkMs: number;
}

export interface StragglerRecord {
  id: string;
  timestampMs: number;
  eventId: string;
  partition: string;
  eventTimeMs: number;
  watermarkMs: number;
  windowId: string;
  value: number;
  droppedByMs: number;
}

export interface WindowAccumulationResult {
  classification: WindowClassification;
  previousTotal: number;
  updatedTotal: number;
  retractionSeq: number;
}

const DEDUP_PREFIX = "sluice:dedup:";
const WIN_SUM_PREFIX = "sluice:win:sum:";
const WIN_RET_PREFIX = "sluice:win:ret:";
const DEDUP_TTL_SEC = 300;
const WIN_TTL_SEC = 600;

// Atomic Redis Lua Script:
// 1. Deduplicates eventId via SET NX.
// 2. Evaluates windowEnd against watermarkMs & allowedLatenessMs:
//    - ON_TIME: windowEnd > watermarkMs
//    - LATE_RETRACTION: windowEnd <= watermarkMs < windowEnd + allowedLatenessMs
//    - STRAGGLER_DROPPED: watermarkMs >= windowEnd + allowedLatenessMs
// 3. Atomically increments window sum and retraction sequence counter.
const ACCUMULATE_WINDOW_LUA = `
local dedupKey = KEYS[1]
local sumKey = KEYS[2]
local retKey = KEYS[3]

local value = tonumber(ARGV[1])
local windowEnd = tonumber(ARGV[2])
local watermark = tonumber(ARGV[3])
local allowedLateness = tonumber(ARGV[4])
local dedupTtl = tonumber(ARGV[5])
local winTtl = tonumber(ARGV[6])

local acquired = redis.call("SET", dedupKey, "1", "NX", "EX", dedupTtl)
if not acquired then
  local curr = tonumber(redis.call("GET", sumKey) or "0")
  local seq = tonumber(redis.call("GET", retKey) or "0")
  return { "DUPLICATE_IGNORED", tostring(curr), tostring(curr), tostring(seq) }
end

local prev = tonumber(redis.call("GET", sumKey) or "0")
local seq = tonumber(redis.call("GET", retKey) or "0")

if watermark >= (windowEnd + allowedLateness) then
  return { "STRAGGLER_DROPPED", tostring(prev), tostring(prev), tostring(seq) }
end

local nextTotal = redis.call("INCRBY", sumKey, value)
redis.call("EXPIRE", sumKey, winTtl)

if watermark >= windowEnd then
  local nextSeq = redis.call("INCR", retKey)
  redis.call("EXPIRE", retKey, winTtl)
  return { "LATE_RETRACTION", tostring(prev), tostring(nextTotal), tostring(nextSeq) }
end

return { "ON_TIME", tostring(prev), tostring(nextTotal), tostring(seq) }
`;

let redisClient: Redis | null = null;
let storageMode: "upstash-redis" | "memory-fallback" = "memory-fallback";

export function initWindowStore(): "upstash-redis" | "memory-fallback" {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  if (url && token) {
    redisClient = new Redis({ url, token });
    storageMode = "upstash-redis";
  } else {
    redisClient = null;
    storageMode = "memory-fallback";
  }
  return storageMode;
}

export function getStorageMode(): "upstash-redis" | "memory-fallback" {
  return storageMode;
}

export async function pingRedis(): Promise<{ ok: boolean; latencyMs: number }> {
  if (!redisClient) {
    return { ok: true, latencyMs: 0 };
  }
  const t0 = performance.now();
  await redisClient.ping();
  return { ok: true, latencyMs: Math.round(performance.now() - t0) };
}

export class WindowStateStore {
  private readonly seenEvents = new Set<string>();
  private readonly eventTimeWindows = new Map<string, WindowBucketRecord>();
  private readonly processingTimeWindows = new Map<string, WindowBucketRecord>();
  private readonly groundTruthByEventWindow = new Map<string, number>();

  private readonly retractions: RetractionDiff[] = [];
  private readonly stragglers: StragglerRecord[] = [];

  recordGroundTruth(eventWindowId: string, value: number): void {
    this.groundTruthByEventWindow.set(
      eventWindowId,
      (this.groundTruthByEventWindow.get(eventWindowId) ?? 0) + value
    );
  }

  /**
   * Atomically evaluates watermark window status and updates window totals.
   */
  async accumulateEventTime(params: {
    eventId: string;
    partition: string;
    eventTimeMs: number;
    value: number;
    windowId: string;
    windowStartMs: number;
    windowEndMs: number;
    watermarkMs: number;
    allowedLatenessMs: number;
  }): Promise<WindowAccumulationResult> {
    let classification: WindowClassification;
    let previousTotal = 0;
    let updatedTotal = 0;
    let retractionSeq = 0;

    if (redisClient) {
      const res = (await redisClient.eval(
        ACCUMULATE_WINDOW_LUA,
        [
          `${DEDUP_PREFIX}${params.eventId}`,
          `${WIN_SUM_PREFIX}${params.windowId}`,
          `${WIN_RET_PREFIX}${params.windowId}`,
        ],
        [
          String(Math.round(params.value)),
          String(params.windowEndMs),
          String(params.watermarkMs),
          String(params.allowedLatenessMs),
          String(DEDUP_TTL_SEC),
          String(WIN_TTL_SEC),
        ]
      )) as [WindowClassification, string, string, string];

      classification = res[0];
      previousTotal = Number(res[1]);
      updatedTotal = Number(res[2]);
      retractionSeq = Number(res[3]);
    } else {
      // Atomic in-memory fallback with identical state machine semantics
      const existing = this.eventTimeWindows.get(params.windowId);
      previousTotal = existing?.totalValue ?? 0;
      retractionSeq = existing?.retractionCount ?? 0;

      if (this.seenEvents.has(params.eventId)) {
        return {
          classification: "DUPLICATE_IGNORED",
          previousTotal,
          updatedTotal: previousTotal,
          retractionSeq,
        };
      }
      this.seenEvents.add(params.eventId);

      if (params.watermarkMs >= params.windowEndMs + params.allowedLatenessMs) {
        classification = "STRAGGLER_DROPPED";
        updatedTotal = previousTotal;
      } else if (params.watermarkMs >= params.windowEndMs) {
        classification = "LATE_RETRACTION";
        updatedTotal = previousTotal + params.value;
        retractionSeq += 1;
      } else {
        classification = "ON_TIME";
        updatedTotal = previousTotal + params.value;
      }
    }

    if (classification === "DUPLICATE_IGNORED") {
      return { classification, previousTotal, updatedTotal, retractionSeq };
    }

    if (classification === "STRAGGLER_DROPPED") {
      this.stragglers.unshift({
        id: `strg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestampMs: Date.now(),
        eventId: params.eventId,
        partition: params.partition,
        eventTimeMs: params.eventTimeMs,
        watermarkMs: params.watermarkMs,
        windowId: params.windowId,
        value: params.value,
        droppedByMs:
          params.watermarkMs - (params.windowEndMs + params.allowedLatenessMs),
      });
      if (this.stragglers.length > 40) {
        this.stragglers.length = 40;
      }
      return { classification, previousTotal, updatedTotal, retractionSeq };
    }

    const bucket = this.eventTimeWindows.get(params.windowId) ?? {
      windowId: params.windowId,
      windowStartMs: params.windowStartMs,
      windowEndMs: params.windowEndMs,
      mode: "EVENT_TIME" as const,
      totalValue: 0,
      eventCount: 0,
      onTimeCount: 0,
      retractionCount: 0,
      lastUpdatedAtMs: Date.now(),
      status: "OPEN" as const,
    };

    bucket.totalValue = updatedTotal;
    bucket.eventCount += 1;
    bucket.lastUpdatedAtMs = Date.now();

    if (classification === "ON_TIME") {
      bucket.onTimeCount += 1;
    } else {
      bucket.retractionCount = retractionSeq;
      this.retractions.unshift({
        id: `ret_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestampMs: Date.now(),
        windowId: params.windowId,
        eventId: params.eventId,
        partition: params.partition,
        addedValue: params.value,
        previousTotal,
        updatedTotal,
        retractionSeq,
        latenessBeyondWatermarkMs: Math.max(
          0,
          params.watermarkMs - params.windowEndMs
        ),
      });
      if (this.retractions.length > 40) {
        this.retractions.length = 40;
      }
    }

    this.eventTimeWindows.set(params.windowId, bucket);
    return { classification, previousTotal, updatedTotal, retractionSeq };
  }

  /**
   * Naive Processing-Time Window accumulation (buckets by arrivalTimeMs, ignoring eventTimeMs).
   */
  accumulateProcessingTime(params: {
    windowId: string;
    windowStartMs: number;
    windowEndMs: number;
    value: number;
  }): WindowBucketRecord {
    const bucket = this.processingTimeWindows.get(params.windowId) ?? {
      windowId: params.windowId,
      windowStartMs: params.windowStartMs,
      windowEndMs: params.windowEndMs,
      mode: "PROCESSING_TIME" as const,
      totalValue: 0,
      eventCount: 0,
      onTimeCount: 0,
      retractionCount: 0,
      lastUpdatedAtMs: Date.now(),
      status: "OPEN" as const,
    };

    bucket.totalValue += params.value;
    bucket.eventCount += 1;
    bucket.onTimeCount += 1;
    bucket.lastUpdatedAtMs = Date.now();

    this.processingTimeWindows.set(params.windowId, bucket);
    return bucket;
  }

  getWindowSnapshot(watermarkMs: number, allowedLatenessMs: number) {
    const hydrateStatus = (b: WindowBucketRecord): WindowBucketRecord => {
      let status: WindowBucketRecord["status"] = "OPEN";
      if (watermarkMs >= b.windowEndMs + allowedLatenessMs) {
        status = "CLOSED";
      } else if (watermarkMs >= b.windowEndMs) {
        status = "ALLOWED_LATENESS";
      }
      return {
        ...b,
        status,
      };
    };

    const eventWindows = Array.from(this.eventTimeWindows.values())
      .map(hydrateStatus)
      .sort((a, b) => a.windowStartMs - b.windowStartMs);

    const procWindows = Array.from(this.processingTimeWindows.values()).sort(
      (a, b) => a.windowStartMs - b.windowStartMs
    );

    // Compare each ground-truth window sum against Event-Time vs. Processing-Time sums
    let truthTotal = 0;
    let eventTimeErrorSum = 0;
    let processingTimeErrorSum = 0;

    const allWindowIds = new Set<string>([
      ...this.groundTruthByEventWindow.keys(),
      ...this.eventTimeWindows.keys(),
      ...this.processingTimeWindows.keys(),
    ]);

    for (const winId of allWindowIds) {
      const truth = this.groundTruthByEventWindow.get(winId) ?? 0;
      const evVal = this.eventTimeWindows.get(winId)?.totalValue ?? 0;
      const prVal = this.processingTimeWindows.get(winId)?.totalValue ?? 0;

      truthTotal += truth;
      eventTimeErrorSum += Math.abs(truth - evVal);
      processingTimeErrorSum += Math.abs(truth - prVal);
    }

    const eventTimeCompletenessPct =
      truthTotal > 0
        ? Number(
            (
              Math.max(0, 1 - eventTimeErrorSum / truthTotal) * 100
            ).toFixed(1)
          )
        : 100;

    const processingTimeCompletenessPct =
      truthTotal > 0
        ? Number(
            (
              Math.max(0, 1 - processingTimeErrorSum / truthTotal) * 100
            ).toFixed(1)
          )
        : 100;

    return {
      eventWindows: eventWindows.slice(-12),
      processingWindows: procWindows.slice(-12),
      accuracy: {
        groundTruthVolume: truthTotal,
        eventTimeVolumeError: eventTimeErrorSum,
        eventTimeCompletenessPct,
        processingTimeVolumeError: processingTimeErrorSum,
        processingTimeCompletenessPct,
      },
      retractions: this.retractions.slice(0, 20),
      stragglers: this.stragglers.slice(0, 20),
    };
  }

  async reset(): Promise<void> {
    this.seenEvents.clear();
    this.eventTimeWindows.clear();
    this.processingTimeWindows.clear();
    this.groundTruthByEventWindow.clear();
    this.retractions.length = 0;
    this.stragglers.length = 0;

    if (redisClient) {
      const keys = await redisClient.keys("sluice:*");
      if (keys.length > 0) {
        await redisClient.del(...keys);
      }
    }
  }
}