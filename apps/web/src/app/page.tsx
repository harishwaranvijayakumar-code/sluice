import Link from "next/link";
import { ArrowRight, Clock, Layers, RefreshCw } from "lucide-react";
import { HeroStreamDuel } from "@/components/HeroStreamDuel";

export default function HomePage() {
  return (
    <div className="mx-auto max-w-7xl space-y-14 px-4 py-10 sm:px-6 lg:py-14">
      {/* Daylight Spectrum Split Hero */}
      <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/20 bg-white/90 px-3.5 py-1 font-mono-tabular text-xs font-semibold text-indigo-700 shadow-2xs">
            <span className="h-2 w-2 rounded-full bg-gradient-to-r from-[#06B6D4] to-[#D946EF]" />
            DISTRIBUTED STREAM PROCESSING // EVENT-TIME WATERMARKS
          </div>

          <h1 className="font-display text-4xl font-extrabold leading-[1.08] tracking-tight text-slate-900 sm:text-5xl">
            Out-of-order streams.
            <br />
            Zero window corruption.
            <br />
            <span className="bg-gradient-to-r from-[#06B6D4] via-[#4F46E5] to-[#D946EF] bg-clip-text text-transparent">
              Deterministic Watermarks.
            </span>
          </h1>

          <p className="max-w-xl text-base leading-relaxed text-slate-600 sm:text-lg">
            Mobile clients and global edge partitions deliver events out of
            order. Aggregating by arrival time corrupts analytics windows,
            while waiting indefinitely stalls real-time metrics.{" "}
            <strong className="text-slate-900">Sluice</strong> tracks advancing{" "}
            <strong className="text-slate-900">Event-Time Watermarks</strong>{" "}
            paired with{" "}
            <strong className="text-slate-900">
              atomic Redis Lua window retractions
            </strong>
            .
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              href="/control-room"
              className="spectrum-pill inline-flex items-center gap-2 bg-slate-900 px-5 py-3 font-mono-tabular text-xs font-bold uppercase tracking-wider text-white shadow-sm"
            >
              Open Stream Observatory
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href="#mechanics"
              className="spectrum-pill inline-flex items-center gap-2 border border-slate-900/12 bg-white px-5 py-3 font-mono-tabular text-xs font-bold uppercase tracking-wider text-slate-800 shadow-2xs"
            >
              Watermark Mechanics
            </a>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2">
            <div className="spectrum-card p-3.5">
              <div className="font-mono-tabular text-xl font-bold text-emerald-600">
                100.0%
              </div>
              <div className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                WINDOW COMPLETENESS
              </div>
            </div>
            <div className="spectrum-card p-3.5">
              <div className="font-mono-tabular text-xl font-bold text-fuchsia-600">
                O(1) LUA
              </div>
              <div className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                ATOMIC RETRACTION DIFFS
              </div>
            </div>
            <div className="spectrum-card p-3.5">
              <div className="font-mono-tabular text-xl font-bold text-indigo-600">
                4 REGIONS
              </div>
              <div className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                IDLE-AWARE WATERMARKS
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6">
          <HeroStreamDuel />
        </div>
      </section>

      {/* Protocol Invariants */}
      <section id="mechanics" className="space-y-5">
        <div className="flex items-center justify-between border-b border-slate-900/[0.08] pb-2.5 font-mono-tabular text-xs">
          <span className="font-bold uppercase tracking-widest text-indigo-600">
            STREAM ARCHITECTURE // THREE INVARIANTS
          </span>
          <span className="text-slate-500">EVENT-TIME + REDIS LUA EVAL</span>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          <div className="spectrum-card p-6">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-cyan-50 px-2.5 py-0.5 font-mono-tabular text-[10px] font-bold text-cyan-700 ring-1 ring-cyan-500/20">
                01 // HORIZON TRACKING
              </span>
              <Clock className="h-4 w-4 text-cyan-600" />
            </div>
            <h3 className="mt-3 font-display text-lg font-bold text-slate-900">
              Multi-Partition Watermarks
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Computes monotonic watermark progress across global edge
              partitions (<code className="font-mono-tabular">max_ts − skew</code>
              ) while automatically excluding idle sources so quiet regions do
              not block window closure.
            </p>
          </div>

          <div className="spectrum-card p-6">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-fuchsia-50 px-2.5 py-0.5 font-mono-tabular text-[10px] font-bold text-fuchsia-700 ring-1 ring-fuchsia-500/20">
                02 // LATE RECONCILIATION
              </span>
              <RefreshCw className="h-4 w-4 text-fuchsia-600" />
            </div>
            <h3 className="mt-3 font-display text-lg font-bold text-slate-900">
              Lua Allowed-Lateness Diffs
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              When delayed packets arrive after the watermark passes{" "}
              <code className="font-mono-tabular">windowEnd</code> yet within{" "}
              <code className="font-mono-tabular">allowedLateness</code>, an
              atomic Redis <code className="font-mono-tabular">EVAL</code>{" "}
              deduplicates the event and emits a window retraction diff.
            </p>
          </div>

          <div className="spectrum-card p-6">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-mono-tabular text-[10px] font-bold text-rose-700 ring-1 ring-rose-500/20">
                03 // BOUNDED STATE
              </span>
              <Layers className="h-4 w-4 text-rose-600" />
            </div>
            <h3 className="mt-3 font-display text-lg font-bold text-slate-900">
              Straggler Side-Output
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Ultra-late stragglers arriving past{" "}
              <code className="font-mono-tabular">
                windowEnd + allowedLateness
              </code>{" "}
              are cleanly diverted to a side-output audit stream, bounding
              state retention without corrupting finalized windows.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}