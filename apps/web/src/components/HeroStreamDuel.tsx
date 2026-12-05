"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  Sparkles,
} from "lucide-react";

interface DuelMetrics {
  eventTimePct: number;
  processingTimePct: number;
  retractions: number;
  stragglers: number;
  groundTruthUsd: number;
  eventTimeErrorUsd: number;
  processingTimeErrorUsd: number;
}

export function HeroStreamDuel() {
  const [busy, setBusy] = useState(false);
  const [scenario, setScenario] = useState<"IDLE" | "JITTER" | "STRAGGLERS">(
    "IDLE"
  );
  const [metrics, setMetrics] = useState<DuelMetrics>({
    eventTimePct: 100,
    processingTimePct: 100,
    retractions: 0,
    stragglers: 0,
    groundTruthUsd: 0,
    eventTimeErrorUsd: 0,
    processingTimeErrorUsd: 0,
  });
  const [note, setNote] = useState(
    "Inject 24 out-of-order events across 4 edge regions to compare Processing-Time corruption vs. Event-Time Watermarks."
  );

  const apiBase =
    typeof window !== "undefined" && window.location.port === "3000"
      ? "http://localhost:4000"
      : "";

  async function runJitterDuel(mode: "JITTER" | "STRAGGLERS") {
    setBusy(true);
    setScenario(mode);

    try {
      await fetch(`${apiBase}/admin/reset`, { method: "POST" });
      await fetch(`${apiBase}/admin/chaos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          maxOutOfOrdernessMs: 2000,
          allowedLatenessMs: 3000,
        }),
      });

      const partitions = [
        "edge-ap-south",
        "edge-eu-west",
        "edge-us-east",
        "edge-us-west",
      ];
      const baseEventTs = Math.floor(Date.now() / 5000) * 5000;

      // Build 24 events across two 5s event-time windows; delay 50% of them across window boundaries
      const events = Array.from({ length: 24 }, (_, idx) => {
        const eventTimeMs = baseEventTs + idx * 320;
        const isDelayed = idx % 2 === 1;
        const delayMs = !isDelayed
          ? 120
          : mode === "JITTER"
          ? 3400 // Lands behind watermark but inside 3000ms allowedLateness -> triggers Lua retraction
          : 6400; // Exceeds allowedLateness -> diverted to straggler side-output

        return {
          eventId: `duel_${mode.toLowerCase()}_${idx + 1}`,
          partition: partitions[idx % partitions.length],
          eventTimeMs,
          arrivalTimeMs: eventTimeMs + delayMs,
          value: 50,
        };
      });

      // Sort by arrivalTimeMs to simulate realistic out-of-order wire arrival
      events.sort((a, b) => a.arrivalTimeMs - b.arrivalTimeMs);

      for (const ev of events) {
        await fetch(`${apiBase}/api/events/ingest`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(ev),
        });
      }

      const healthRes = await fetch(`${apiBase}/health`);
      const health = await healthRes.json();

      const nextMetrics: DuelMetrics = {
        eventTimePct: health.accuracy?.eventTimeCompletenessPct ?? 100,
        processingTimePct: health.accuracy?.processingTimeCompletenessPct ?? 100,
        retractions: health.stats?.retractionCount ?? 0,
        stragglers: health.stats?.stragglerDroppedCount ?? 0,
        groundTruthUsd: health.accuracy?.groundTruthVolume ?? 1200,
        eventTimeErrorUsd: health.accuracy?.eventTimeVolumeError ?? 0,
        processingTimeErrorUsd: health.accuracy?.processingTimeVolumeError ?? 0,
      };
      setMetrics(nextMetrics);

      if (mode === "JITTER") {
        setNote(
          `Out-of-order skew corrupted Processing-Time windows ($${nextMetrics.processingTimeErrorUsd} mis-bucketed), while Sluice emitted ${nextMetrics.retractions} Lua retractions to lock ${nextMetrics.eventTimePct}% accuracy.`
        );
      } else {
        setNote(
          `Extreme 6.4s stragglers isolated: ${nextMetrics.stragglers} ultra-late events routed to side-output after watermark closure without corrupting settled windows.`
        );
      }
    } catch {
      setNote("Start @sluice/proxy on port 4000 to run the live stream duel.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="spectrum-card overflow-hidden p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-900/[0.08] pb-4">
        <div>
          <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-widest text-indigo-600">
            LIVE STREAM INSTRUMENT // 24-EVENT JITTER DUEL
          </span>
          <h2 className="font-display text-lg font-bold text-slate-900">
            Processing-Time Drift vs. Event-Time Watermark
          </h2>
        </div>

        <span
          className={`rounded-full px-3 py-1 font-mono-tabular text-xs font-bold ${
            scenario === "IDLE"
              ? "bg-slate-100 text-slate-600"
              : metrics.eventTimePct >= 99
              ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-500/25"
              : "bg-amber-50 text-amber-700 ring-1 ring-amber-500/25"
          }`}
        >
          {scenario === "IDLE"
            ? "READY"
            : `${metrics.eventTimePct}% EVENT-TIME ACCURACY`}
        </span>
      </div>

      {/* Side-by-Side Window Completeness Comparison */}
      <div className="my-5 space-y-4">
        {/* Bar 1: Sluice Event-Time Watermark + Lua Retractions */}
        <div className="spectrum-subcard p-4">
          <div className="flex items-center justify-between font-mono-tabular text-xs">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-gradient-to-r from-[#06B6D4] to-[#4F46E5]" />
              <span className="font-bold text-slate-900">
                SLUICE EVENT-TIME + LUA RETRACTIONS
              </span>
            </div>
            <span className="text-sm font-bold text-emerald-600">
              {metrics.eventTimePct}% Accurate
            </span>
          </div>
          <div className="mt-2.5 h-3 w-full overflow-hidden rounded-full bg-slate-200/80">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#06B6D4] via-[#4F46E5] to-[#10B981] transition-all duration-500"
              style={{ width: `${metrics.eventTimePct}%` }}
            />
          </div>
          <div className="mt-2 flex items-center justify-between font-mono-tabular text-[11px] text-slate-500">
            <span>
              Lua Retractions:{" "}
              <strong className="text-fuchsia-600">{metrics.retractions}</strong>
            </span>
            <span>
              Volume Error:{" "}
              <strong className="text-slate-900">
                ${metrics.eventTimeErrorUsd}
              </strong>{" "}
              / ${metrics.groundTruthUsd}
            </span>
          </div>
        </div>

        {/* Bar 2: Naive Processing-Time Window Baseline */}
        <div className="spectrum-subcard p-4">
          <div className="flex items-center justify-between font-mono-tabular text-xs">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-[#F43F5E]" />
              <span className="font-bold text-slate-900">
                NAIVE PROCESSING-TIME WINDOWS
              </span>
            </div>
            <span
              className={`text-sm font-bold ${
                metrics.processingTimePct < 90
                  ? "text-rose-600"
                  : "text-slate-700"
              }`}
            >
              {metrics.processingTimePct}% Accurate
            </span>
          </div>
          <div className="mt-2.5 h-3 w-full overflow-hidden rounded-full bg-slate-200/80">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#F59E0B] to-[#F43F5E] transition-all duration-500"
              style={{ width: `${metrics.processingTimePct}%` }}
            />
          </div>
          <div className="mt-2 flex items-center justify-between font-mono-tabular text-[11px] text-slate-500">
            <span>
              Stragglers Side-Routed:{" "}
              <strong className="text-rose-600">{metrics.stragglers}</strong>
            </span>
            <span>
              Mis-Bucketed Drift:{" "}
              <strong className="text-rose-600">
                ${metrics.processingTimeErrorUsd}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* Action Pills */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void runJitterDuel("JITTER")}
          className="spectrum-pill flex items-center justify-center gap-2 bg-gradient-to-r from-[#4F46E5] to-[#D946EF] px-4 py-2.5 font-mono-tabular text-xs font-bold text-white shadow-sm disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          1. Out-of-Order Retraction Burst
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void runJitterDuel("STRAGGLERS")}
          className="spectrum-pill flex items-center justify-center gap-2 border border-slate-900/12 bg-white px-4 py-2.5 font-mono-tabular text-xs font-bold text-slate-900 shadow-2xs disabled:opacity-50"
        >
          <Clock className="h-3.5 w-3.5 text-rose-500" />
          2. Extreme Straggler Flood
        </button>
      </div>

      <div className="mt-3.5 flex items-start gap-2 rounded-xl bg-slate-100/90 p-3 font-mono-tabular text-[11px] leading-relaxed text-slate-700">
        {scenario === "JITTER" ? (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
        ) : scenario === "STRAGGLERS" ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        ) : (
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
        )}
        <span>{note}</span>
      </div>
    </div>
  );
}