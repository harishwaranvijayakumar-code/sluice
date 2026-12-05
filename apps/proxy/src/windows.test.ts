import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { WindowStateStore } from "./windows.js";

describe("Atomic Window Accumulator, Retraction Diffs & Deduplication", () => {
  let store: WindowStateStore;

  beforeEach(async () => {
    store = new WindowStateStore();
    await store.reset();
  });

  it("classifies ON_TIME, LATE_RETRACTION, and STRAGGLER_DROPPED relative to watermark + allowedLateness", async () => {
    const windowId = "win_10000_15000";
    const windowStartMs = 10_000;
    const windowEndMs = 15_000;
    const allowedLatenessMs = 3000;

    // 1. On-time arrival (watermark 13,500 < windowEnd 15,000)
    const r1 = await store.accumulateEventTime({
      eventId: "ev-1",
      partition: "edge-us-east",
      eventTimeMs: 12_000,
      value: 100,
      windowId,
      windowStartMs,
      windowEndMs,
      watermarkMs: 13_500,
      allowedLatenessMs,
    });
    assert.equal(r1.classification, "ON_TIME");
    assert.equal(r1.updatedTotal, 100);
    assert.equal(r1.retractionSeq, 0);

    // 2. Late arrival inside grace period (15,000 <= watermark 16,200 < 18,000) -> emits retraction #1
    const r2 = await store.accumulateEventTime({
      eventId: "ev-2",
      partition: "edge-eu-west",
      eventTimeMs: 14_100,
      value: 75,
      windowId,
      windowStartMs,
      windowEndMs,
      watermarkMs: 16_200,
      allowedLatenessMs,
    });
    assert.equal(r2.classification, "LATE_RETRACTION");
    assert.equal(r2.previousTotal, 100);
    assert.equal(r2.updatedTotal, 175);
    assert.equal(r2.retractionSeq, 1);

    // 3. Ultra-late straggler past grace horizon (watermark 18,500 >= 18,000) -> side-routed, window untouched
    const r3 = await store.accumulateEventTime({
      eventId: "ev-3",
      partition: "edge-ap-south",
      eventTimeMs: 11_500,
      value: 200,
      windowId,
      windowStartMs,
      windowEndMs,
      watermarkMs: 18_500,
      allowedLatenessMs,
    });
    assert.equal(r3.classification, "STRAGGLER_DROPPED");
    assert.equal(r3.updatedTotal, 175);

    const snap = store.getWindowSnapshot(18_500, allowedLatenessMs);
    assert.equal(snap.retractions.length, 1);
    assert.equal(snap.stragglers.length, 1);
    assert.equal(snap.eventWindows[0]?.status, "CLOSED");
  });

  it("ignores duplicate eventIds idempotently so retries never double-count window totals", async () => {
    const payload = {
      eventId: "ev-dup-99",
      partition: "edge-us-west",
      eventTimeMs: 21_000,
      value: 50,
      windowId: "win_20000_25000",
      windowStartMs: 20_000,
      windowEndMs: 25_000,
      watermarkMs: 21_500,
      allowedLatenessMs: 3000,
    };

    const first = await store.accumulateEventTime(payload);
    const retry = await store.accumulateEventTime(payload);

    assert.equal(first.classification, "ON_TIME");
    assert.equal(first.updatedTotal, 50);

    assert.equal(retry.classification, "DUPLICATE_IGNORED");
    assert.equal(retry.updatedTotal, 50);
  });
});