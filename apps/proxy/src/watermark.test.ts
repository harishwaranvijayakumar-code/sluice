import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { WatermarkTracker } from "./watermark.js";

describe("Multi-Partition Event-Time Watermark Tracker", () => {
  let tracker: WatermarkTracker;

  beforeEach(() => {
    tracker = new WatermarkTracker(["edge-ap-south", "edge-eu-west"]);
    tracker.windowSizeMs = 5000;
    tracker.maxOutOfOrdernessMs = 2000;
    tracker.idleTimeoutMs = 3000;
  });

  it("aligns timestamps onto deterministic 5-second tumbling window boundaries", () => {
    const b1 = tracker.computeWindowBounds(12_340);
    assert.equal(b1.windowStartMs, 10_000);
    assert.equal(b1.windowEndMs, 15_000);
    assert.equal(b1.windowId, "win_10000_15000");

    const b2 = tracker.computeWindowBounds(15_000);
    assert.equal(b2.windowStartMs, 15_000);
    assert.equal(b2.windowEndMs, 20_000);
  });

  it("advances cluster watermark monotonically using the slowest active partition", () => {
    const now = 50_000;

    // Partition A reports event at 20,000ms -> partition WM = 18,000ms
    const step1 = tracker.observeEvent("edge-ap-south", 20_000, now);
    assert.equal(step1.partitionWatermarkMs, 18_000);
    assert.equal(step1.watermarkAfterMs, 18_000);

    // Partition B reports earlier event at 16,000ms -> partition WM = 14,000ms
    // Cluster watermark remains monotonic at 18,000ms (never moves backward)
    const step2 = tracker.observeEvent("edge-eu-west", 16_000, now + 50);
    assert.equal(step2.partitionWatermarkMs, 14_000);
    assert.equal(step2.watermarkAfterMs, 18_000);

    // Both partitions advance past 25,000ms -> min active WM becomes 23,000ms
    tracker.observeEvent("edge-ap-south", 26_000, now + 100);
    const step3 = tracker.observeEvent("edge-eu-west", 25_000, now + 150);
    assert.equal(step3.watermarkAfterMs, 23_000);
  });

  it("excludes idle partitions after idleTimeoutMs so quiet regions do not stall windows", () => {
    // Partition B emits once at t=10,000ms and goes quiet
    tracker.observeEvent("edge-eu-west", 12_000, 10_000);
    assert.equal(tracker.getClusterWatermarkMs(), 10_000);

    // 4,500ms later (> 3,000ms idleTimeoutMs), Partition A emits at 22,000ms
    const res = tracker.observeEvent("edge-ap-south", 22_000, 14_500);
    assert.equal(res.watermarkAfterMs, 20_000);

    const snap = tracker.getSnapshot();
    const euState = snap.partitions.find((p) => p.partition === "edge-eu-west");
    assert.equal(euState?.idle, true);
  });
});