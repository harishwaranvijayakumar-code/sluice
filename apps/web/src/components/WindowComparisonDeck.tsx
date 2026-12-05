"use client";

import type {
  PartitionWatermarkState,
  WindowBucketRecord,
} from "@/types/telemetry";

interface WindowComparisonDeckProps {
  eventWindows: WindowBucketRecord[];
  processingWindows: WindowBucketRecord[];
  partitions: PartitionWatermarkState[];
  clusterWatermarkMs: number;
}

export function WindowComparisonDeck({
  eventWindows,
  processingWindows,
  partitions,
  clusterWatermarkMs,
}: WindowComparisonDeckProps) {
  const recentEventWins = eventWindows.slice(-4).reverse();

  function statusPill(status: WindowBucketRecord["status"]) {
    if (status === "OPEN") {
      return "bg-cyan-50 text-cyan-700 ring-1 ring-cyan-500/25";
    }
    if (status === "ALLOWED_LATENESS") {
      return "bg-fuchsia-50 text-fuchsia-700 ring-1 ring-fuchsia-500/25";
    }
    return "bg-slate-100 text-slate-600 ring-1 ring-slate-900/10";
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Tumbling Window Buckets: Event-Time vs Processing-Time */}
      <section className="spectrum-card p-6 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-900/[0.08] pb-4">
          <div>
            <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-widest text-indigo-600">
              02 // TUMBLING WINDOW BUCKETS (5S)
            </span>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Event-Time Retraction State vs. Processing-Time
            </h2>
          </div>
          <span className="font-mono-tabular text-xs text-slate-500">
            WM:{" "}
            <strong className="text-slate-900">
              {clusterWatermarkMs > 0
                ? new Date(clusterWatermarkMs).toISOString().slice(11, 22)
                : "00:00:00.00"}
            </strong>
          </span>
        </div>

        <div className="mt-4 space-y-3">
          {recentEventWins.length === 0 ? (
            <div className="spectrum-subcard p-8 text-center font-mono-tabular text-xs text-slate-500">
              No tumbling windows opened yet. Start the stream generator or
              trigger a preset above.
            </div>
          ) : (
            recentEventWins.map((evWin) => {
              const procWin = processingWindows.find(
                (p) => p.windowId === evWin.windowId
              );
              const procTotal = procWin?.totalValue ?? 0;
              const delta = evWin.totalValue - procTotal;

              return (
                <div key={evWin.windowId} className="spectrum-subcard p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular text-xs font-bold text-slate-900">
                        {new Date(evWin.windowStartMs)
                          .toISOString()
                          .slice(11, 19)}{" "}
                        →{" "}
                        {new Date(evWin.windowEndMs)
                          .toISOString()
                          .slice(11, 19)}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono-tabular text-[10px] font-bold uppercase ${statusPill(
                          evWin.status
                        )}`}
                      >
                        {evWin.status.replace("_", " ")}
                      </span>
                    </div>

                    <div className="font-mono-tabular text-xs">
                      <span className="text-slate-500">Retractions: </span>
                      <strong className="text-fuchsia-600">
                        {evWin.retractionCount}
                      </strong>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-3 border-t border-slate-900/[0.06] pt-2.5 font-mono-tabular text-xs">
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">
                        EVENT-TIME SUM
                      </div>
                      <div className="text-base font-bold text-indigo-700">
                        ${evWin.totalValue.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">
                        PROC-TIME SUM
                      </div>
                      <div className="text-base font-bold text-slate-700">
                        ${procTotal.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500">
                        WINDOW DELTA
                      </div>
                      <div
                        className={`text-base font-bold ${
                          delta === 0 ? "text-emerald-600" : "text-amber-600"
                        }`}
                      >
                        {delta === 0
                          ? "$0"
                          : delta > 0
                          ? `+$${delta}`
                          : `-$${Math.abs(delta)}`}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Multi-Partition Watermark Horizon */}
      <section className="spectrum-card p-6 lg:col-span-5">
        <div className="border-b border-slate-900/[0.08] pb-4">
          <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-widest text-cyan-700">
            03 // MULTI-PARTITION WATERMARK HORIZON
          </span>
          <h2 className="font-display text-lg font-bold text-slate-900">
            Edge Source Progress &amp; Idle Detection
          </h2>
        </div>

        <div className="mt-4 space-y-3">
          {partitions.map((part) => {
            const lagBehindMax =
              part.maxEventTimeMs > 0
                ? Math.max(0, part.maxEventTimeMs - part.watermarkMs)
                : 0;

            return (
              <div key={part.partition} className="spectrum-subcard p-3.5">
                <div className="flex items-center justify-between font-mono-tabular text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        part.idle ? "bg-amber-400" : "bg-emerald-500"
                      }`}
                    />
                    <span className="font-bold text-slate-900">
                      {part.partition}
                    </span>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      part.idle
                        ? "bg-amber-50 text-amber-700"
                        : "bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    {part.idle ? "IDLE" : "ACTIVE"} · {part.eventCount} EV
                  </span>
                </div>

                <div className="mt-2 flex items-center justify-between font-mono-tabular text-[11px] text-slate-500">
                  <span>
                    WM:{" "}
                    <strong className="text-indigo-600">
                      {part.watermarkMs > 0
                        ? new Date(part.watermarkMs).toISOString().slice(11, 21)
                        : "—"}
                    </strong>
                  </span>
                  <span>
                    Lag: <strong>{lagBehindMax}ms</strong>
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <p className="mt-4 rounded-xl bg-slate-100/90 p-3 font-mono-tabular text-[11px] leading-relaxed text-slate-600">
          Cluster watermark tracks{" "}
          <code className="font-semibold text-slate-900">
            min(activePartitionWatermarks)
          </code>{" "}
          while excluding idle sources so quiet regions never stall global
          window progress.
        </p>
      </section>
    </div>
  );
}