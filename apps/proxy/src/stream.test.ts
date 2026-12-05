import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { SluiceStreamEngine } from "./stream.js";
import { WatermarkTracker } from "./watermark.js";
import { WindowStateStore } from "./windows.js";

describe("SluiceStreamEngine Out-of-Order Completeness vs. Processing-Time Windows", () => {
  let watermark: WatermarkTracker;
  let windows: WindowStateStore;
  let engine: SluiceStreamEngine;

  beforeEach(async () => {
    watermark = new WatermarkTracker();
    windows = new WindowStateStore();
    await windows.reset();
    engine = new SluiceStreamEngine(watermark, windows);
    engine.chaos.maxOutOfOrdernessMs = 2000;
    engine.chaos.allowedLatenessMs = 4000;
  });

  it("achieves 100% window completeness under out-of-order cross-window jitter while processing-time windows drift", async () => {
    const partitions = [
      "edge-ap-south",
      "edge-eu-west",
      "edge-us-east",
      "edge-us-west",
    ];
    const baseEventTs = 100_000;

    // 64 events * 250ms = 16,000ms span [100s..116s); delaying every 5th event by +5,500ms
    // advances the cluster watermark past 105,000ms while keeping delayed window-1 events inside allowedLateness
    const events = Array.from({ length: 64 }, (_, idx) => {
      const eventTimeMs = baseEventTs + idx * 250;
      const isDelayed = idx % 5 === 1;
      const delayMs = isDelayed ? 5500 : 100;
      return {
        eventId: `stream_jitter_${idx}`,
        partition: partitions[idx % partitions.length],
        eventTimeMs,
        arrivalTimeMs: eventTimeMs + delayMs,
        value: 50,
      };
    });

    // Deliver in wire arrival order
    events.sort((a, b) => a.arrivalTimeMs - b.arrivalTimeMs);

    for (const ev of events) {
      await engine.ingestEvent(ev);
    }

    const snap = windows.getWindowSnapshot(
      watermark.getClusterWatermarkMs(),
      engine.chaos.allowedLatenessMs
    );

    assert.equal(snap.accuracy.eventTimeCompletenessPct, 100);
    assert.equal(snap.accuracy.eventTimeVolumeError, 0);
    assert.ok(
      engine.stats.retractionCount > 0,
      `Expected Lua window retractions, got ${engine.stats.retractionCount}`
    );
    assert.ok(
      snap.accuracy.processingTimeCompletenessPct < 95,
      `Expected processing-time completeness < 95%, got ${snap.accuracy.processingTimeCompletenessPct}%`
    );
  });
});