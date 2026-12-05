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
  outOfOrderProb: number;
  maxJitterDelayMs: number;
  maxOutOfOrdernessMs: number;
  allowedLatenessMs: number;
}

export interface TelemetryPayload {
  timestamp: number;
  instanceId: string;
  storage: "upstash-redis" | "memory-fallback";
  watermark: {
    clusterWatermarkMs: number;
    maxObservedEventTimeMs: number;
    windowSizeMs: number;
    maxOutOfOrdernessMs: number;
    allowedLatenessMs: number;
    partitions: PartitionWatermarkState[];
  };
  windows: {
    eventWindows: WindowBucketRecord[];
    processingWindows: WindowBucketRecord[];
    accuracy: {
      groundTruthVolume: number;
      eventTimeVolumeError: number;
      eventTimeCompletenessPct: number;
      processingTimeVolumeError: number;
      processingTimeCompletenessPct: number;
    };
    retractions: RetractionDiff[];
    stragglers: StragglerRecord[];
  };
  stats: {
    totalIngested: number;
    onTimeCount: number;
    retractionCount: number;
    stragglerDroppedCount: number;
    duplicateIgnoredCount: number;
    maxObservedSkewMs: number;
  };
  chaos: StreamChaosConfig;
  traffic: {
    rps: number;
    remainingSec: number;
  };
  traces: StreamPacketTrace[];
}

export const INITIAL_TELEMETRY: TelemetryPayload = {
  timestamp: 0,
  instanceId: "sluice-local-1",
  storage: "memory-fallback",
  watermark: {
    clusterWatermarkMs: 0,
    maxObservedEventTimeMs: 0,
    windowSizeMs: 5000,
    maxOutOfOrdernessMs: 2000,
    allowedLatenessMs: 3000,
    partitions: [
      {
        partition: "edge-ap-south",
        maxEventTimeMs: 0,
        watermarkMs: 0,
        lastSeenAtMs: 0,
        eventCount: 0,
        idle: true,
      },
      {
        partition: "edge-eu-west",
        maxEventTimeMs: 0,
        watermarkMs: 0,
        lastSeenAtMs: 0,
        eventCount: 0,
        idle: true,
      },
      {
        partition: "edge-us-east",
        maxEventTimeMs: 0,
        watermarkMs: 0,
        lastSeenAtMs: 0,
        eventCount: 0,
        idle: true,
      },
      {
        partition: "edge-us-west",
        maxEventTimeMs: 0,
        watermarkMs: 0,
        lastSeenAtMs: 0,
        eventCount: 0,
        idle: true,
      },
    ],
  },
  windows: {
    eventWindows: [],
    processingWindows: [],
    accuracy: {
      groundTruthVolume: 0,
      eventTimeVolumeError: 0,
      eventTimeCompletenessPct: 100,
      processingTimeVolumeError: 0,
      processingTimeCompletenessPct: 100,
    },
    retractions: [],
    stragglers: [],
  },
  stats: {
    totalIngested: 0,
    onTimeCount: 0,
    retractionCount: 0,
    stragglerDroppedCount: 0,
    duplicateIgnoredCount: 0,
    maxObservedSkewMs: 0,
  },
  chaos: {
    outOfOrderProb: 0.35,
    maxJitterDelayMs: 3600,
    maxOutOfOrdernessMs: 2000,
    allowedLatenessMs: 3000,
  },
  traffic: {
    rps: 0,
    remainingSec: 0,
  },
  traces: [],
};