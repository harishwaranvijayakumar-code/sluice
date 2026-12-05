export type WindowClassification =
  | "ON_TIME"
  | "LATE_RETRACTION"
  | "STRAGGLER_DROPPED"
  | "DUPLICATE_IGNORED"
  | "PROCESSING_TIME";

export interface PartitionWatermarkState {
  partition: string;
  maxEventTimeMs: number;
  watermarkMs: number;
  lastSeenAtMs: number;
  eventCount: number;
  idle: boolean;
}

export interface WindowBounds {
  windowId: string;
  windowStartMs: number;
  windowEndMs: number;
}

const DEFAULT_PARTITIONS = [
  "edge-ap-south",
  "edge-eu-west",
  "edge-us-east",
  "edge-us-west",
];

export class WatermarkTracker {
  public windowSizeMs = 5000; // 5s tumbling event-time windows
  public maxOutOfOrdernessMs = 2000; // 2s bounded out-of-order watermark lag
  public allowedLatenessMs = 3000; // 3s grace period for window retractions
  public idleTimeoutMs = 3000; // Idle partition auto-advance threshold

  private clusterWatermarkMs = 0;
  private maxObservedEventTimeMs = 0;
  private readonly partitions = new Map<string, PartitionWatermarkState>();

  constructor(partitionIds: string[] = DEFAULT_PARTITIONS) {
    for (const id of partitionIds) {
      this.partitions.set(id, {
        partition: id,
        maxEventTimeMs: 0,
        watermarkMs: 0,
        lastSeenAtMs: 0,
        eventCount: 0,
        idle: true,
      });
    }
  }

  computeWindowBounds(timestampMs: number): WindowBounds {
    const safeTs = Math.max(0, Math.floor(timestampMs));
    const windowStartMs =
      Math.floor(safeTs / this.windowSizeMs) * this.windowSizeMs;
    const windowEndMs = windowStartMs + this.windowSizeMs;
    return {
      windowId: `win_${windowStartMs}_${windowEndMs}`,
      windowStartMs,
      windowEndMs,
    };
  }

  /**
   * Advances partition and cluster watermarks monotonically:
   * clusterWatermark = max(prevClusterWatermark, min(activePartitionWatermarks))
   */
  observeEvent(
    partition: string,
    eventTimeMs: number,
    nowMs = Date.now()
  ): {
    watermarkBeforeMs: number;
    watermarkAfterMs: number;
    partitionWatermarkMs: number;
  } {
    const watermarkBeforeMs = this.clusterWatermarkMs;

    let state = this.partitions.get(partition);
    if (!state) {
      state = {
        partition,
        maxEventTimeMs: 0,
        watermarkMs: 0,
        lastSeenAtMs: 0,
        eventCount: 0,
        idle: false,
      };
      this.partitions.set(partition, state);
    }

    if (eventTimeMs > state.maxEventTimeMs) {
      state.maxEventTimeMs = eventTimeMs;
      state.watermarkMs = Math.max(
        0,
        state.maxEventTimeMs - this.maxOutOfOrdernessMs
      );
    }

    if (eventTimeMs > this.maxObservedEventTimeMs) {
      this.maxObservedEventTimeMs = eventTimeMs;
    }

    state.lastSeenAtMs = nowMs;
    state.eventCount += 1;
    state.idle = false;

    this.recomputeClusterWatermark(nowMs);

    return {
      watermarkBeforeMs,
      watermarkAfterMs: this.clusterWatermarkMs,
      partitionWatermarkMs: state.watermarkMs,
    };
  }

  private recomputeClusterWatermark(nowMs: number): void {
    let minActiveWm = Number.POSITIVE_INFINITY;
    let activeCount = 0;

    for (const part of this.partitions.values()) {
      if (part.eventCount === 0) {
        part.idle = true;
        continue;
      }

      if (nowMs - part.lastSeenAtMs > this.idleTimeoutMs) {
        part.idle = true;
        continue;
      }

      part.idle = false;
      activeCount += 1;
      if (part.watermarkMs < minActiveWm) {
        minActiveWm = part.watermarkMs;
      }
    }

    if (activeCount > 0 && Number.isFinite(minActiveWm)) {
      if (minActiveWm > this.clusterWatermarkMs) {
        this.clusterWatermarkMs = minActiveWm;
      }
    }
  }

  /**
   * Manually advances the cluster watermark when upstream sources pause or drain.
   */
  advanceWatermarkBy(deltaMs: number): number {
    const step = Math.max(100, deltaMs);
    this.clusterWatermarkMs += step;
    for (const part of this.partitions.values()) {
      if (part.watermarkMs < this.clusterWatermarkMs) {
        part.watermarkMs = this.clusterWatermarkMs;
      }
    }
    return this.clusterWatermarkMs;
  }

  getClusterWatermarkMs(): number {
    return this.clusterWatermarkMs;
  }

  getSnapshot() {
    return {
      clusterWatermarkMs: this.clusterWatermarkMs,
      maxObservedEventTimeMs: this.maxObservedEventTimeMs,
      windowSizeMs: this.windowSizeMs,
      maxOutOfOrdernessMs: this.maxOutOfOrdernessMs,
      allowedLatenessMs: this.allowedLatenessMs,
      partitions: Array.from(this.partitions.values()).map((p) => ({ ...p })),
    };
  }

  reset(): void {
    this.clusterWatermarkMs = 0;
    this.maxObservedEventTimeMs = 0;
    for (const part of this.partitions.values()) {
      part.maxEventTimeMs = 0;
      part.watermarkMs = 0;
      part.lastSeenAtMs = 0;
      part.eventCount = 0;
      part.idle = true;
    }
  }
}