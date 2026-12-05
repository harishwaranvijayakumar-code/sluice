"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Activity, Layers, Waves } from "lucide-react";

export function Navbar() {
  const pathname = usePathname();
  const [storage, setStorage] = useState<"upstash-redis" | "memory-fallback">(
    "memory-fallback"
  );

  useEffect(() => {
    const apiBase =
      typeof window !== "undefined" && window.location.port === "3000"
        ? "http://localhost:4000"
        : "";

    fetch(`${apiBase}/health`)
      .then((res) => res.json())
      .then((data) => {
        if (data?.storage) setStorage(data.storage);
      })
      .catch(() => {
        // Offline static preview fallback
      });
  }, []);

  return (
    <header className="sticky top-0 z-40 border-b border-slate-900/[0.08] bg-[#F6F7FB]/85 backdrop-blur-xl">
      <div className="spectrum-gradient-bar h-[2.5px] w-full opacity-90" />
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link href="/" className="group flex items-center gap-3">
          <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#06B6D4] via-[#4F46E5] to-[#D946EF] text-white shadow-sm transition-transform group-hover:scale-105">
            <Waves className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-display text-lg font-bold tracking-tight text-slate-900">
                Sluice
              </span>
              <span className="rounded-full border border-indigo-500/20 bg-indigo-50 px-2 py-0.5 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-indigo-700">
                Event-Time Engine
              </span>
            </div>
            <p className="font-mono-tabular text-[10px] tracking-wide text-slate-500">
              Watermarks, Lua Window Retractions &amp; Straggler Isolation
            </p>
          </div>
        </Link>

        <nav className="flex items-center gap-1.5 rounded-full border border-slate-900/[0.08] bg-white/80 p-1 shadow-xs">
          <Link
            href="/"
            className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-mono-tabular text-xs font-semibold transition-all ${
              pathname === "/"
                ? "bg-slate-900 text-white shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Architecture
          </Link>
          <Link
            href="/control-room"
            className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-mono-tabular text-xs font-semibold transition-all ${
              pathname === "/control-room"
                ? "bg-gradient-to-r from-[#4F46E5] to-[#D946EF] text-white shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Stream Observatory
          </Link>
        </nav>

        <div className="hidden items-center gap-2 rounded-full border border-slate-900/[0.08] bg-white/90 px-3 py-1 font-mono-tabular text-[11px] shadow-2xs md:flex">
          <span
            className={`h-2 w-2 rounded-full ${
              storage === "upstash-redis" ? "bg-[#10B981]" : "bg-[#4F46E5]"
            }`}
          />
          <span className="font-semibold uppercase tracking-wider text-slate-700">
            {storage === "upstash-redis" ? "UPSTASH LUA" : "LOCAL ENGINE"}
          </span>
        </div>
      </div>
    </header>
  );
}