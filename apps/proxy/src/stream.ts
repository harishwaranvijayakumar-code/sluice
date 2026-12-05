import type { WatermarkTracker, WindowClassification } from "./watermark.js";
import type { WindowStateStore } from "./windows.js";

export interface StreamPacketTrace {
  id: string;
  eventId: string;
  partition: string;
  eventTimeMs: number;
  arrivalTimeMs: number;
  skewDelayMs: number;
  value: number;
  windowId: string;
  windowStartMs: number;
  windowEndMs: number;
  watermarkMs: number;
  classification: WindowClassification;
  retractionSeq: number;
  updatedWindowTotal: number;
}

export interface StreamChaosConfig {
  outOfOrderProb: number; // 0..0.90 probability an event arrives delayed out of order
  maxJitterDelayMs: number; // Max out-of-order delay (e.g., 3800ms -> triggers retractions; 6500ms -> stragglers)
  maxOutOfOrdernessMs: number; // Watermark lag behind max event time
  allowedLatenessMs: number; // Grace horizon after watermark passes windowEnd
}

export class SluiceStreamEngine {
  private readonly watermark: WatermarkTracker;
  private readonly windows: WindowStateStore;
  private readonly traces: StreamPacketTrace[] = [];

  public stats = {
    totalIngested: 0,
    onTimeCount: 0,
    retractionCount: 0,
    stragglerDroppedCount: 0,
    duplicateIgnoredCount: 0,
    maxObservedSkewMs: 0,
  };

  public chaos: StreamChaosConfig = {
    outOfOrderProb: 0.35,
    maxJitterDelayMs: 3600,
    maxOutOfOrdernessMs: 2000,
    allowedLatenessMs: 3000,
  };

  constructor(watermark: WatermarkTracker, windows: WindowStateStore) {
    this.watermark = watermark;
    this.windows = windows;
  }

  private recordTrace(trace: StreamPacketTrace): void {
    this.traces.unshift(trace);
    if (this.traces.length > 75) {
      this.traces.length = 75;
    }
  }

  getRecentTraces(limit = 45): StreamPacketTrace[] {
    return this.traces.slice(0, limit);
  }

  /**
   * Ingests a stream event through BOTH:
   * 1. Sluice Event-Time Watermark + Atomic Lua Window/Retraction Engine
   * 2. Processing-Time Window Baseline (for live A/B window completeness comparison)
   */
  async ingestEvent(params: {
    eventId: string;
    partition: string;
    eventTimeMs: number;
    arrivalTimeMs?: number;
    value: number;
  }): Promise<StreamPacketTrace> {
    const arrivalTimeMs = params.arrivalTimeMs ?? Date.now();
    const skewDelayMs = Math.max(0, arrivalTimeMs - params.eventTimeMs);

    if (skewDelayMs > this.stats.maxObservedSkewMs) {
      this.stats.maxObservedSkewMs = skewDelayMs;
    }

    // Sync tracker parameters with live chaos config
    this.watermark.maxOutOfOrdernessMs = this.chaos.maxOutOfOrdernessMs;
    this.watermark.allowedLatenessMs = this.chaos.allowedLatenessMs;

    const eventBounds = this.watermark.computeWindowBounds(params.eventTimeMs);
    const procBounds = this.watermark.computeWindowBounds(arrivalTimeMs);

    // Record ground-truth bucket sum by true eventTimeMs
    this.windows.recordGroundTruth(eventBounds.windowId, params.value);

    // Also update naive processing-time window using arrivalTimeMs
    this.windows.accumulateProcessingTime({
      windowId: procBounds.windowId,
      windowStartMs: procBounds.windowStartMs,
      windowEndMs: procBounds.windowEndMs,
      value: params.value,
    });

    // Advance watermark and evaluate event against watermark + allowedLateness
    const wm = this.watermark.observeEvent(
      params.partition,
      params.eventTimeMs,
      arrivalTimeMs
    );

    const acc = await this.windows.accumulateEventTime({
      eventId: params.eventId,
      partition: params.partition,
      eventTimeMs: params.eventTimeMs,
      value: params.value,
      windowId: eventBounds.windowId,
      windowStartMs: eventBounds.windowStartMs,
      windowEndMs: eventBounds.windowEndMs,
      watermarkMs: wm.watermarkAfterMs,
      allowedLatenessMs: this.chaos.allowedLatenessMs,
    });

    this.stats.totalIngested += 1;
    if (acc.classification === "ON_TIME") {
      this.stats.onTimeCount += 1;
    } else if (acc.classification === "LATE_RETRACTION") {
      this.stats.retractionCount += 1;
    } else if (acc.classification === "STRAGGLER_DROPPED") {
      this.stats.stragglerDroppedCount += 1;
    } else if (acc.classification === "DUPLICATE_IGNORED") {
      this.stats.duplicateIgnoredCount += 1;
    }

    const trace: StreamPacketTrace = {
      id: `pkt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      eventId: params.eventId,
      partition: params.partition,
      eventTimeMs: params.eventTimeMs,
      arrivalTimeMs,
      skewDelayMs,
      value: params.value,
      windowId: eventBounds.windowId,
      windowStartMs: eventBounds.windowStartMs,
      windowEndMs: eventBounds.windowEndMs,
      watermarkMs: wm.watermarkAfterMs,
      classification: acc.classification,
      retractionSeq: acc.retractionSeq,
      updatedWindowTotal: acc.updatedTotal,
    };

    this.recordTrace(trace);
    return trace;
  }

  /**
   * Generates a realistic synthetic event with configurable out-of-order network jitter.
   */
  generateSyntheticEvent(seq: number, partition: string): {
    eventId: string;
    partition: string;
    eventTimeMs: number;
    arrivalTimeMs: number;
    value: number;
  } {
    const arrivalTimeMs = Date.now();
    const isOutOfOrder = Math.random() < this.chaos.outOfOrderProb;
    const jitterMs = isOutOfOrder
      ? Math.round(400 + Math.random() * this.chaos.maxJitterDelayMs)
      : Math.round(Math.random() * 180);

    return {
      eventId: `ev_${arrivalTimeMs.toString(36)}_${seq}`,
      partition,
      eventTimeMs: arrivalTimeMs - jitterMs,
      arrivalTimeMs,
      value: 25 + (seq % 4) * 25, // $25, $50, $75, $100
    };
  }

  resetStats(): void {
    this.traces.length = 0;
    this.stats = {
      totalIngested: 0,
      onTimeCount: 0,
      retractionCount: 0,
      stragglerDroppedCount: 0,
      duplicateIgnoredCount: 0,
      maxObservedSkewMs: 0,
    };
    this.chaos = {
      outOfOrderProb: 0.35,
      maxJitterDelayMs: 3600,
      maxOutOfOrdernessMs: 2000,
      allowedLatenessMs: 3000,
    };
  }
}