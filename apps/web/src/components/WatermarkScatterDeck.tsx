"use client";

import { FastForward } from "lucide-react";
import type { StreamPacketTrace } from "@/types/telemetry";

interface WatermarkScatterDeckProps {
  traces: StreamPacketTrace[];
  clusterWatermarkMs: number;
  windowSizeMs: number;
  allowedLatenessMs: number;
  onAdvanceWatermark: () => void;
}

export function WatermarkScatterDeck({
  traces,
  clusterWatermarkMs,
  windowSizeMs,
  allowedLatenessMs,
  onAdvanceWatermark,
}: WatermarkScatterDeckProps) {
  const plotLeft = 64;
  const plotRight = 728;
  const plotTop = 26;
  const plotBottom = 228;
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotBottom - plotTop;

  // Determine dynamic time domain spanning recent traces and current watermark
  const allTimes: number[] = [];
  for (const t of traces) {
    allTimes.push(t.eventTimeMs, t.arrivalTimeMs);
  }
  if (clusterWatermarkMs > 0) {
    allTimes.push(clusterWatermarkMs, clusterWatermarkMs + allowedLatenessMs);
  }

  const now = Date.now();
  const rawMin =
    allTimes.length > 0 ? Math.min(...allTimes) : now - windowSizeMs * 3;
  const rawMax =
    allTimes.length > 0 ? Math.max(...allTimes) : now + windowSizeMs;

  const domainStart = Math.floor(rawMin / windowSizeMs) * windowSizeMs;
  const domainEnd = Math.max(
    domainStart + windowSizeMs * 3,
    Math.ceil((rawMax + 500) / windowSizeMs) * windowSizeMs
  );
  const spanMs = Math.max(windowSizeMs, domainEnd - domainStart);

  const toX = (ts: number) =>
    plotLeft +
    Math.max(0, Math.min(1, (ts - domainStart) / spanMs)) * plotWidth;
  const toY = (ts: number) =>
    plotBottom -
    Math.max(0, Math.min(1, (ts - domainStart) / spanMs)) * plotHeight;

  // Build 5-second tumbling window grid columns
  const windowColumns: { start: number; end: number; label: string }[] = [];
  let cursor = domainStart;
  let idx = 0;
  while (cursor < domainEnd && windowColumns.length < 10) {
    windowColumns.push({
      start: cursor,
      end: cursor + windowSizeMs,
      label: `W${idx}`,
    });
    cursor += windowSizeMs;
    idx += 1;
  }

  const wmX = clusterWatermarkMs > 0 ? toX(clusterWatermarkMs) : null;
  const graceLeftX =
    clusterWatermarkMs > 0
      ? toX(Math.max(domainStart, clusterWatermarkMs - allowedLatenessMs))
      : null;

  return (
    <section className="spectrum-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/[0.08] pb-4">
        <div>
          <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-widest text-indigo-600">
            01 // EVENT-TIME VS. PROCESSING-TIME SCATTER MATRIX
          </span>
          <h2 className="font-display text-lg font-bold text-slate-900">
            Sweeping Watermark Horizon &amp; Allowed-Lateness Grace Band
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-3 font-mono-tabular text-[11px] text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#06B6D4]" />
              On-Time
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#D946EF]" />
              Lua Retraction
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#F43F5E]" />
              Straggler
            </span>
          </div>

          <button
            type="button"
            onClick={onAdvanceWatermark}
            className="spectrum-pill flex items-center gap-1.5 border border-amber-500/30 bg-amber-50 px-3 py-1.5 font-mono-tabular text-xs font-bold text-amber-800 hover:bg-amber-100"
          >
            <FastForward className="h-3.5 w-3.5 text-amber-600" />
            Advance Watermark (+2.5s)
          </button>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-900/[0.07] bg-[#F8FAFC] p-3">
        <svg
          viewBox="0 0 760 265"
          className="min-w-[660px] w-full"
          role="img"
          aria-label="Event-Time vs Processing-Time Watermark Scatter Plot"
        >
          <defs>
            <linearGradient id="wmCursorGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#F59E0B" />
              <stop offset="50%" stopColor="#D946EF" />
              <stop offset="100%" stopColor="#4F46E5" />
            </linearGradient>
          </defs>

          {/* Alternating 5s Tumbling Window Vertical Bands */}
          {windowColumns.map((col, i) => {
            const x1 = toX(col.start);
            const x2 = toX(Math.min(domainEnd, col.end));
            return (
              <g key={col.start}>
                <rect
                  x={x1}
                  y={plotTop}
                  width={Math.max(0, x2 - x1)}
                  height={plotHeight}
                  fill={i % 2 === 0 ? "rgba(79, 70, 229, 0.03)" : "transparent"}
                />
                <line
                  x1={x1}
                  y1={plotTop}
                  x2={x1}
                  y2={plotBottom}
                  stroke="rgba(15, 23, 42, 0.08)"
                  strokeDasharray="3 3"
                />
                <text
                  x={(x1 + x2) / 2}
                  y={plotBottom + 16}
                  textAnchor="middle"
                  className="fill-slate-500 font-mono-tabular text-[10px] font-semibold"
                >
                  {col.label} ({new Date(col.start).toISOString().slice(14, 19)})
                </text>
              </g>
            );
          })}

          {/* Allowed-Lateness Grace Band Behind Watermark */}
          {wmX !== null && graceLeftX !== null && wmX > graceLeftX && (
            <rect
              x={graceLeftX}
              y={plotTop}
              width={wmX - graceLeftX}
              height={plotHeight}
              fill="rgba(217, 70, 239, 0.08)"
            />
          )}

          {/* Zero-Skew Diagonal Reference (Arrival Time == Event Time) */}
          <line
            x1={plotLeft}
            y1={plotBottom}
            x2={plotRight}
            y2={plotTop}
            stroke="rgba(6, 182, 212, 0.35)"
            strokeWidth="1.5"
            strokeDasharray="5 4"
          />
          <text
            x={plotRight - 10}
            y={plotTop + 14}
            textAnchor="end"
            className="fill-cyan-700 font-mono-tabular text-[9px] font-semibold uppercase"
          >
            ZERO-SKEW DIAGONAL (ARRIVAL = EVENT TIME)
          </text>

          {/* Axes */}
          <line
            x1={plotLeft}
            y1={plotTop}
            x2={plotLeft}
            y2={plotBottom}
            stroke="rgba(15, 23, 42, 0.25)"
            strokeWidth="1.2"
          />
          <line
            x1={plotLeft}
            y1={plotBottom}
            x2={plotRight}
            y2={plotBottom}
            stroke="rgba(15, 23, 42, 0.25)"
            strokeWidth="1.2"
          />

          <text
            x={18}
            y={(plotTop + plotBottom) / 2}
            textAnchor="middle"
            transform={`rotate(-90 18 ${(plotTop + plotBottom) / 2})`}
            className="fill-slate-500 font-mono-tabular text-[10px] font-bold uppercase tracking-wider"
          >
            ARRIVAL TIME (WIRE)
          </text>
          <text
            x={(plotLeft + plotRight) / 2}
            y={258}
            textAnchor="middle"
            className="fill-slate-500 font-mono-tabular text-[10px] font-bold uppercase tracking-wider"
          >
            EVENT GENERATION TIME (5S TUMBLING WINDOWS)
          </text>

          {/* Event Scatter Points */}
          {traces.slice(0, 45).map((pkt, index) => {
            const cx = toX(pkt.eventTimeMs);
            const cy = toY(pkt.arrivalTimeMs);
            const isNewest = index === 0;

            if (pkt.classification === "STRAGGLER_DROPPED") {
              return (
                <g key={pkt.id}>
                  <line
                    x1={cx - 4.5}
                    y1={cy - 4.5}
                    x2={cx + 4.5}
                    y2={cy + 4.5}
                    stroke="#F43F5E"
                    strokeWidth="2.2"
                  />
                  <line
                    x1={cx + 4.5}
                    y1={cy - 4.5}
                    x2={cx - 4.5}
                    y2={cy + 4.5}
                    stroke="#F43F5E"
                    strokeWidth="2.2"
                  />
                </g>
              );
            }

            if (pkt.classification === "LATE_RETRACTION") {
              return (
                <g key={pkt.id}>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isNewest ? 8 : 6.5}
                    fill="rgba(217, 70, 239, 0.22)"
                  />
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isNewest ? 4.5 : 3.8}
                    fill="#D946EF"
                    stroke="#FFFFFF"
                    strokeWidth="1.2"
                  />
                </g>
              );
            }

            return (
              <circle
                key={pkt.id}
                cx={cx}
                cy={cy}
                r={isNewest ? 5 : 3.6}
                fill="#06B6D4"
                stroke="#FFFFFF"
                strokeWidth="1.1"
              />
            );
          })}

          {/* Sweeping Prismatic Watermark Cursor Line */}
          {wmX !== null && (
            <g>
              <line
                x1={wmX}
                y1={plotTop - 4}
                x2={wmX}
                y2={plotBottom + 4}
                stroke="url(#wmCursorGrad)"
                strokeWidth="2.5"
              />
              <rect
                x={Math.min(plotRight - 108, Math.max(plotLeft, wmX - 54))}
                y={4}
                width="108"
                height="18"
                rx="9"
                fill="#0F172A"
              />
              <text
                x={Math.min(plotRight - 54, Math.max(plotLeft + 54, wmX))}
                y={16}
                textAnchor="middle"
                className="fill-white font-mono-tabular text-[9px] font-bold uppercase tracking-wider"
              >
                WATERMARK CURSOR
              </text>
            </g>
          )}
        </svg>
      </div>
    </section>
  );
}