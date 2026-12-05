"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertOctagon,
  Flame,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import {
  INITIAL_TELEMETRY,
  type StreamChaosConfig,
  type StreamPacketTrace,
  type TelemetryPayload,
} from "@/types/telemetry";
import { WatermarkScatterDeck } from "./WatermarkScatterDeck";
import { WindowComparisonDeck } from "./WindowComparisonDeck";

type TraceFilter = "ALL" | "ON_TIME" | "LATE_RETRACTION" | "STRAGGLER_DROPPED";

export function ControlRoom() {
  const [data, setData] = useState<TelemetryPayload>(INITIAL_TELEMETRY);
  const [connected, setConnected] = useState(false);
  const [paused, setPaused] = useState(false);
  const [filter, setFilter] = useState<TraceFilter>("ALL");
  const [selectedTrace, setSelectedTrace] = useState<StreamPacketTrace | null>(
    null
  );
  const [busy, setBusy] = useState(false);

  const apiBase =
    typeof window !== "undefined" && window.location.port === "3000"
      ? "http://localhost:4000"
      : "";

  useEffect(() => {
    const es = new EventSource(`${apiBase}/events`);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);

    es.addEventListener("telemetry", (ev) => {
      if (paused) return;
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as TelemetryPayload;
        setData(parsed);
      } catch {
        // Ignore malformed SSE frame
      }
    });

    return () => {
      es.close();
    };
  }, [apiBase, paused]);

  const updateChaos = useCallback(
    async (patch: Partial<StreamChaosConfig>) => {
      await fetch(`${apiBase}/admin/chaos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
    },
    [apiBase]
  );

  async function setTraffic(rps: number) {
    await fetch(`${apiBase}/admin/traffic`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rps, durationSec: 45 }),
    });
  }

  async function applyPreset(
    preset: "NOMINAL" | "HIGH_SKEW" | "STRAGGLER_FLOOD"
  ) {
    setBusy(true);
    try {
      if (preset === "NOMINAL") {
        await updateChaos({
          outOfOrderProb: 0.25,
          maxJitterDelayMs: 2400,
          maxOutOfOrdernessMs: 2000,
          allowedLatenessMs: 3000,
        });
        await setTraffic(25);
      } else if (preset === "HIGH_SKEW") {
        await updateChaos({
          outOfOrderProb: 0.65,
          maxJitterDelayMs: 4200,
          maxOutOfOrdernessMs: 2000,
          allowedLatenessMs: 3500,
        });
        await setTraffic(55);
      } else if (preset === "STRAGGLER_FLOOD") {
        await updateChaos({
          outOfOrderProb: 0.75,
          maxJitterDelayMs: 7500,
          maxOutOfOrdernessMs: 1800,
          allowedLatenessMs: 2000,
        });
        await setTraffic(55);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleAdvanceWatermark() {
    await fetch(`${apiBase}/admin/advance-watermark`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stepMs: 2500 }),
    });
  }

  async function handleReset() {
    setBusy(true);
    setSelectedTrace(null);
    try {
      await fetch(`${apiBase}/admin/reset`, { method: "POST" });
    } finally {
      setBusy(false);
    }
  }

  const filteredTraces = data.traces.filter((t) => {
    if (filter === "ALL") return true;
    return t.classification === filter;
  });

  function badgeStyle(classification: StreamPacketTrace["classification"]) {
    switch (classification) {
      case "ON_TIME":
        return "bg-cyan-50 text-cyan-700 ring-1 ring-cyan-500/25";
      case "LATE_RETRACTION":
        return "bg-fuchsia-50 text-fuchsia-700 ring-1 ring-fuchsia-500/25";
      case "STRAGGLER_DROPPED":
        return "bg-rose-50 text-rose-700 ring-1 ring-rose-500/25";
      default:
        return "bg-slate-100 text-slate-700 ring-1 ring-slate-900/10";
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
      {/* Top Status & Preset Command Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-900/[0.08] pb-4">
        <div>
          <div className="flex items-center gap-2 font-mono-tabular text-xs">
            <span
              className={`h-2 w-2 rounded-full ${
                connected ? "bg-emerald-500" : "bg-rose-500"
              }`}
            />
            <span className="font-semibold uppercase tracking-wider text-slate-500">
              {connected ? "LIVE STREAM TELEMETRY (250MS)" : "CONNECTING..."} ·{" "}
              {data.instanceId}
            </span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Event-Time Watermark &amp; Stream Observatory
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyPreset("NOMINAL")}
            className="spectrum-pill flex items-center gap-1.5 border border-slate-900/10 bg-white px-3.5 py-2 font-mono-tabular text-xs font-bold text-slate-800 shadow-2xs"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            Nominal Stream
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyPreset("HIGH_SKEW")}
            className="spectrum-pill flex items-center gap-1.5 bg-gradient-to-r from-[#4F46E5] to-[#D946EF] px-3.5 py-2 font-mono-tabular text-xs font-bold text-white shadow-xs"
          >
            <Flame className="h-3.5 w-3.5" />
            High Skew Storm
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyPreset("STRAGGLER_FLOOD")}
            className="spectrum-pill flex items-center gap-1.5 border border-rose-500/25 bg-rose-50 px-3.5 py-2 font-mono-tabular text-xs font-bold text-rose-700"
          >
            <AlertOctagon className="h-3.5 w-3.5" />
            Straggler Flood
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleReset()}
            className="spectrum-pill flex items-center gap-1.5 bg-slate-900 px-3.5 py-2 font-mono-tabular text-xs font-bold text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Top 4 Spectrum KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="spectrum-card p-4">
          <div className="font-mono-tabular text-[10px] font-bold uppercase tracking-wider text-slate-500">
            EVENT-TIME COMPLETENESS
          </div>
          <div className="mt-1 font-mono-tabular text-2xl font-bold text-emerald-600 sm:text-3xl">
            {data.windows.accuracy.eventTimeCompletenessPct}%
          </div>
          <div className="mt-1 font-mono-tabular text-[11px] text-slate-500">
            Error: ${data.windows.accuracy.eventTimeVolumeError} / $
            {data.windows.accuracy.groundTruthVolume}
          </div>
        </div>

        <div className="spectrum-card p-4">
          <div className="font-mono-tabular text-[10px] font-bold uppercase tracking-wider text-slate-500">
            PROC-TIME COMPLETENESS
          </div>
          <div
            className={`mt-1 font-mono-tabular text-2xl font-bold sm:text-3xl ${
              data.windows.accuracy.processingTimeCompletenessPct < 90
                ? "text-rose-600"
                : "text-slate-800"
            }`}
          >
            {data.windows.accuracy.processingTimeCompletenessPct}%
          </div>
          <div className="mt-1 font-mono-tabular text-[11px] text-slate-500">
            Mis-bucketed: ${data.windows.accuracy.processingTimeVolumeError}
          </div>
        </div>

        <div className="spectrum-card p-4">
          <div className="font-mono-tabular text-[10px] font-bold uppercase tracking-wider text-slate-500">
            LUA WINDOW RETRACTIONS
          </div>
          <div className="mt-1 font-mono-tabular text-2xl font-bold text-fuchsia-600 sm:text-3xl">
            {data.stats.retractionCount}
          </div>
          <div className="mt-1 font-mono-tabular text-[11px] text-slate-500">
            Recovered inside {data.chaos.allowedLatenessMs}ms grace
          </div>
        </div>

        <div className="spectrum-card p-4">
          <div className="font-mono-tabular text-[10px] font-bold uppercase tracking-wider text-slate-500">
            STRAGGLERS SIDE-ROUTED
          </div>
          <div className="mt-1 font-mono-tabular text-2xl font-bold text-rose-600 sm:text-3xl">
            {data.stats.stragglerDroppedCount}
          </div>
          <div className="mt-1 font-mono-tabular text-[11px] text-slate-500">
            Max skew: {data.stats.maxObservedSkewMs}ms
          </div>
        </div>
      </div>

      {/* 01: 2D Event-Time vs Processing-Time Scatter Matrix */}
      <WatermarkScatterDeck
        traces={data.traces}
        clusterWatermarkMs={data.watermark.clusterWatermarkMs}
        windowSizeMs={data.watermark.windowSizeMs}
        allowedLatenessMs={data.chaos.allowedLatenessMs}
        onAdvanceWatermark={() => void handleAdvanceWatermark()}
      />

      {/* 02 & 03: Tumbling Window Buckets & Partition Watermark Horizon */}
      <WindowComparisonDeck
        eventWindows={data.windows.eventWindows}
        processingWindows={data.windows.processingWindows}
        partitions={data.watermark.partitions}
        clusterWatermarkMs={data.watermark.clusterWatermarkMs}
      />

      {/* 04: Tactile Stream Controls & Live Retraction Diff Feed */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Parameter Selectors */}
        <section className="spectrum-card p-6 lg:col-span-6">
          <div className="border-b border-slate-900/[0.08] pb-4">
            <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-widest text-indigo-600">
              04 // STREAM &amp; WATERMARK CONTROLS
            </span>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Ingestion Rate, Jitter Skew &amp; Grace Horizon
            </h2>
          </div>

          <div className="mt-4 space-y-4">
            {/* Ingestion Rate */}
            <div>
              <div className="mb-1.5 flex items-center justify-between font-mono-tabular text-xs font-bold">
                <span className="text-slate-600">STREAM INGESTION RATE</span>
                <span className="text-indigo-600">
                  {data.traffic.rps > 0
                    ? `${data.traffic.rps} EV/S (${data.traffic.remainingSec}s)`
                    : "IDLE (0 EV/S)"}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[0, 20, 55, 100].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => void setTraffic(rate)}
                    className={`rounded-xl border py-2 font-mono-tabular text-xs font-bold transition-all ${
                      data.traffic.rps === rate
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-900/10 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {rate === 0 ? "STOP" : `${rate} RPS`}
                  </button>
                ))}
              </div>
            </div>

            {/* Out-of-Order Probability */}
            <div>
              <div className="mb-1.5 flex items-center justify-between font-mono-tabular text-xs font-bold">
                <span className="text-slate-600">OUT-OF-ORDER PACKET RATE</span>
                <span className="text-fuchsia-600">
                  {Math.round(data.chaos.outOfOrderProb * 100)}%
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[0.1, 0.35, 0.65, 0.85].map((prob) => (
                  <button
                    key={prob}
                    type="button"
                    onClick={() => void updateChaos({ outOfOrderProb: prob })}
                    className={`rounded-xl border py-2 font-mono-tabular text-xs font-bold transition-all ${
                      Math.abs(data.chaos.outOfOrderProb - prob) < 0.04
                        ? "border-fuchsia-600 bg-fuchsia-600 text-white"
                        : "border-slate-900/10 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {Math.round(prob * 100)}%
                  </button>
                ))}
              </div>
            </div>

            {/* Max Jitter Delay */}
            <div>
              <div className="mb-1.5 flex items-center justify-between font-mono-tabular text-xs font-bold">
                <span className="text-slate-600">MAX NETWORK JITTER SKEW</span>
                <span className="text-amber-600">
                  {data.chaos.maxJitterDelayMs}ms
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[1200, 3600, 5500, 8000].map((jitter) => (
                  <button
                    key={jitter}
                    type="button"
                    onClick={() =>
                      void updateChaos({ maxJitterDelayMs: jitter })
                    }
                    className={`rounded-xl border py-2 font-mono-tabular text-xs font-bold transition-all ${
                      Math.abs(data.chaos.maxJitterDelayMs - jitter) < 250
                        ? "border-amber-500 bg-amber-500 text-white"
                        : "border-slate-900/10 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {(jitter / 1000).toFixed(1)}s
                  </button>
                ))}
              </div>
            </div>

            {/* Allowed Lateness Grace Horizon */}
            <div>
              <div className="mb-1.5 flex items-center justify-between font-mono-tabular text-xs font-bold">
                <span className="text-slate-600">ALLOWED LATENESS GRACE</span>
                <span className="text-cyan-700">
                  {data.chaos.allowedLatenessMs}ms
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[0, 1500, 3000, 6000].map((grace) => (
                  <button
                    key={grace}
                    type="button"
                    onClick={() =>
                      void updateChaos({ allowedLatenessMs: grace })
                    }
                    className={`rounded-xl border py-2 font-mono-tabular text-xs font-bold transition-all ${
                      Math.abs(data.chaos.allowedLatenessMs - grace) < 200
                        ? "border-cyan-600 bg-cyan-600 text-white"
                        : "border-slate-900/10 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {grace === 0 ? "0s STRICT" : `${(grace / 1000).toFixed(1)}s`}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Live Lua Retraction Diffs & Side-Output Feed */}
        <section className="spectrum-card flex flex-col justify-between p-6 lg:col-span-6">
          <div>
            <div className="flex items-center justify-between border-b border-slate-900/[0.08] pb-4">
              <div>
                <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-widest text-fuchsia-600">
                  05 // ATOMIC LUA RETRACTION STREAM
                </span>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Window Retraction Diffs ({data.windows.retractions.length})
                </h2>
              </div>
              <RefreshCw className="h-4 w-4 text-fuchsia-600" />
            </div>

            <div className="mt-4 max-h-60 space-y-2.5 overflow-y-auto pr-1">
              {data.windows.retractions.length === 0 ? (
                <div className="spectrum-subcard p-8 text-center font-mono-tabular text-xs text-slate-500">
                  No window retractions emitted yet. Trigger &ldquo;High Skew
                  Storm&rdquo; to observe late arrivals updating closed
                  watermark windows.
                </div>
              ) : (
                data.windows.retractions.slice(0, 12).map((ret) => (
                  <div
                    key={ret.id}
                    className="flex items-center justify-between rounded-xl border border-fuchsia-500/20 bg-fuchsia-50/70 px-3.5 py-2.5 font-mono-tabular text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900">
                        {ret.windowId} · Retraction #{ret.retractionSeq}
                      </span>
                      <p className="text-[11px] text-fuchsia-700">
                        {ret.eventId} ({ret.partition}) · +
                        {ret.latenessBeyondWatermarkMs}ms past WM
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-fuchsia-700">
                        ${ret.previousTotal} → ${ret.updatedTotal}
                      </span>
                      <p className="text-[10px] text-slate-500">
                        +${ret.addedValue} reconciled
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <p className="mt-3 border-t border-slate-900/[0.06] pt-2.5 font-mono-tabular text-[11px] text-slate-500">
            Every retraction executes atomically inside Redis{" "}
            <code className="font-semibold text-slate-800">EVAL</code> with
            deduplication so late retries never double-count.
          </p>
        </section>
      </div>

      {/* 06: Live Wire Stream Audit Log */}
      <section className="spectrum-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/[0.08] pb-4">
          <div>
            <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-widest text-indigo-600">
              06 // STREAM WIRE LOG
            </span>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Event-Time Classification &amp; Watermark Evaluation Feed
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                "ALL",
                "ON_TIME",
                "LATE_RETRACTION",
                "STRAGGLER_DROPPED",
              ] as TraceFilter[]
            ).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`rounded-full px-3 py-1 font-mono-tabular text-[11px] font-semibold transition-colors ${
                  filter === tab
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                }`}
              >
                {tab.replace("_", " ")}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className="spectrum-pill ml-1 flex items-center gap-1 border border-slate-900/12 bg-white px-3 py-1 font-mono-tabular text-[11px] font-bold text-slate-800"
            >
              {paused ? (
                <>
                  <Play className="h-3 w-3 text-emerald-600" /> Resume
                </>
              ) : (
                <>
                  <Pause className="h-3 w-3 text-amber-600" /> Freeze
                </>
              )}
            </button>
          </div>
        </div>

        {selectedTrace && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-500/25 bg-indigo-50/80 p-3 font-mono-tabular text-xs">
            <div>
              <span className="font-bold text-indigo-700">
                PACKET INSPECTOR // {selectedTrace.eventId}
              </span>{" "}
              · Partition: <strong>{selectedTrace.partition}</strong> · Skew:{" "}
              <strong>{selectedTrace.skewDelayMs}ms</strong> · Window:{" "}
              <strong>{selectedTrace.windowId}</strong> · Updated Sum:{" "}
              <strong>${selectedTrace.updatedWindowTotal}</strong>
            </div>
            <button
              type="button"
              onClick={() => setSelectedTrace(null)}
              className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-slate-800 shadow-2xs"
            >
              Close
            </button>
          </div>
        )}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left font-mono-tabular text-xs">
            <thead>
              <tr className="border-b border-slate-900/[0.08] text-[10px] uppercase tracking-wider text-slate-500">
                <th className="px-3 py-2.5">Event ID</th>
                <th className="px-3 py-2.5">Partition</th>
                <th className="px-3 py-2.5">Wire Skew</th>
                <th className="px-3 py-2.5">Window Bucket</th>
                <th className="px-3 py-2.5">Classification</th>
                <th className="px-3 py-2.5">Window Total</th>
                <th className="px-3 py-2.5 text-right">Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-900/[0.05]">
              {filteredTraces.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-3 py-8 text-center text-slate-500"
                  >
                    No stream packets ingested yet. Click &ldquo;High Skew
                    Storm&rdquo; or &ldquo;Nominal Stream&rdquo; above.
                  </td>
                </tr>
              ) : (
                filteredTraces.slice(0, 20).map((pkt) => (
                  <tr
                    key={pkt.id}
                    onClick={() => setSelectedTrace(pkt)}
                    className="cursor-pointer transition-colors hover:bg-slate-50"
                  >
                    <td className="px-3 py-2 font-semibold text-slate-900">
                      {pkt.eventId}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{pkt.partition}</td>
                    <td className="px-3 py-2 font-semibold text-amber-700">
                      +{pkt.skewDelayMs}ms
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {new Date(pkt.windowStartMs).toISOString().slice(11, 19)}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${badgeStyle(
                          pkt.classification
                        )}`}
                      >
                        {pkt.classification.replace("_", " ")}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-semibold text-indigo-700">
                      ${pkt.updatedWindowTotal.toLocaleString()}
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-slate-900">
                      ${pkt.value}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}