"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { FiArrowRight, FiCpu, FiDownload, FiLayers, FiTerminal } from "react-icons/fi";
import { createEmptyDocument, executeCommands } from "@/lib/cad/engine";
import { compileDocument } from "@/lib/cad/render";

function buildHeroShowcaseDoc() {
  const base = createEmptyDocument("Oakridge 2-Bed Blueprint");
  const { doc } = executeCommands(base, [
    { cmd: "new_drawing", params: { title: "Oakridge 2-Bed Blueprint", width: 11, height: 8, levelName: "GROUND FLOOR PLAN" } },
    { cmd: "wall", params: { handle: "ws", x1: 0.1, y1: 0.1, x2: 10.9, y2: 0.1, kind: "exterior" } },
    { cmd: "wall", params: { handle: "wn", x1: 0.1, y1: 7.9, x2: 10.9, y2: 7.9, kind: "exterior" } },
    { cmd: "wall", params: { handle: "ww", x1: 0.1, y1: 0.1, x2: 0.1, y2: 7.9, kind: "exterior" } },
    { cmd: "wall", params: { handle: "we", x1: 10.9, y1: 0.1, x2: 10.9, y2: 7.9, kind: "exterior" } },
    { cmd: "wall", params: { handle: "wmid", x1: 4.5, y1: 0.1, x2: 4.5, y2: 7.9, kind: "interior" } },
    { cmd: "wall", params: { handle: "wbed", x1: 0.1, y1: 4.0, x2: 4.5, y2: 4.0, kind: "interior" } },
    { cmd: "wall", params: { handle: "wbath1", x1: 7.5, y1: 0.1, x2: 7.5, y2: 2.6, kind: "interior" } },
    { cmd: "wall", params: { handle: "wbath2", x1: 7.5, y1: 2.6, x2: 10.9, y2: 2.6, kind: "interior" } },
    { cmd: "door", params: { wallHandle: "ws", offset: 5.2, width: 0.95, swing: "in-left" } },
    { cmd: "door", params: { wallHandle: "wmid", offset: 1.6, width: 0.85, swing: "in-left" } },
    { cmd: "door", params: { wallHandle: "wmid", offset: 5.4, width: 0.85, swing: "in-left" } },
    { cmd: "door", params: { wallHandle: "wbath1", offset: 0.9, width: 0.75, swing: "in-right" } },
    { cmd: "window", params: { wallHandle: "wn", offset: 1.2, width: 1.8 } },
    { cmd: "window", params: { wallHandle: "wn", offset: 6.2, width: 2.4 } },
    { cmd: "window", params: { wallHandle: "ww", offset: 1.2, width: 1.4 } },
    { cmd: "column", params: { x: 0.1, y: 0.1 } },
    { cmd: "column", params: { x: 4.5, y: 0.1 } },
    { cmd: "column", params: { x: 10.9, y: 0.1 } },
    { cmd: "column", params: { x: 0.1, y: 7.9 } },
    { cmd: "column", params: { x: 4.5, y: 7.9 } },
    { cmd: "column", params: { x: 10.9, y: 7.9 } },
    { cmd: "room", params: { name: "BEDROOM 1", x: 0.2, y: 4.1, width: 4.2, height: 3.7 } },
    { cmd: "room", params: { name: "BEDROOM 2", x: 0.2, y: 0.2, width: 4.2, height: 3.7 } },
    { cmd: "room", params: { name: "LIVING / DINING", x: 4.6, y: 2.7, width: 6.2, height: 5.1 } },
    { cmd: "room", params: { name: "BATHROOM", x: 7.6, y: 0.2, width: 3.2, height: 2.3 } },
    { cmd: "fixture", params: { kind: "bed", x: 0.8, y: 5.2, width: 1.8, height: 2.1 } },
    { cmd: "fixture", params: { kind: "bed", x: 0.8, y: 1.1, width: 1.6, height: 2.0 } },
    { cmd: "fixture", params: { kind: "sofa", x: 5.4, y: 5.8, width: 2.4, height: 0.9 } },
    { cmd: "fixture", params: { kind: "dining", x: 8.4, y: 5.2, width: 1.6, height: 0.9 } },
    { cmd: "fixture", params: { kind: "toilet", x: 8.1, y: 0.4, width: 0.45, height: 0.7 } },
    { cmd: "fixture", params: { kind: "sink", x: 9.0, y: 0.4, width: 0.55, height: 0.45 } },
    { cmd: "fixture", params: { kind: "shower", x: 9.6, y: 1.4, width: 1.0, height: 1.0 } },
  ]);
  return doc;
}

export function LandingPage() {
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  const compiled = useMemo(() => compileDocument(buildHeroShowcaseDoc(), "all"), []);
  const floor = compiled.floors[0];
  const viewBox = `-1.4 ${-(floor.height + 1.1)} ${floor.width + 2.4} ${floor.height + 3.0}`;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = prompt.trim();
    router.push(q ? `/studio?prompt=${encodeURIComponent(q)}` : "/studio");
  };

  return (
    <div className="min-h-dvh bg-[#060a12] text-slate-100">
      <header className="border-b border-slate-800/80 bg-[#0b1220]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-sky-600 text-xs font-bold text-white">
              PC
            </span>
            <span className="font-display text-sm font-semibold tracking-tight">PlanCraft CAD</span>
          </div>
          <nav className="flex items-center gap-2">
            <Link
              href="/projects"
              className="rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Projects
            </Link>
            <Link
              href="/studio"
              className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
            >
              Open Studio
              <FiArrowRight className="h-3.5 w-3.5" />
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-12 lg:py-16">
        <div className="grid items-center gap-10 lg:grid-cols-2">
          <div className="space-y-6">
            <span className="font-mono-tabular inline-flex items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-[11px] font-medium text-sky-300">
              CADcraft-Style AI Agent · Live SSE Drafting · Clean DXF
            </span>
            <h1 className="font-display text-3xl font-bold tracking-tight text-white sm:text-5xl">
              Describe a building. Watch real CAD draft live.
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-slate-400 sm:text-base">
              PlanCraft pairs a pure TypeScript CAD engine (entity handles, AutoCAD layers, live
              CLI command bar, multi-floor spatial memory) with a tool-calling AI architect that
              drafts, inspects, and exports clean multi-layer <code className="text-sky-300">.dxf</code> files.
            </p>

            <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="e.g. Design Floor 1 of an 8m × 9m 2-storey house with a U-stair..."
                className="flex-1 rounded-lg border border-slate-700 bg-[#0b1220] px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-500"
              >
                Start Drafting
                <FiArrowRight className="h-4 w-4" />
              </button>
            </form>

            <div className="grid grid-cols-2 gap-3 pt-2 sm:grid-cols-4">
              {[
                { icon: FiCpu, label: "AI Tool Agent" },
                { icon: FiTerminal, label: "Live CAD CLI" },
                { icon: FiLayers, label: "Multi-Floor Memory" },
                { icon: FiDownload, label: "AutoCAD DXF" },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex items-center gap-2 rounded-lg border border-slate-800 bg-[#0b1220] px-3 py-2 text-xs text-slate-300"
                >
                  <item.icon className="h-3.5 w-3.5 text-sky-400" />
                  <span>{item.label}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Live Compiled Blueprint Preview */}
          <div className="rounded-2xl border border-slate-800 bg-[#080d18] p-4 shadow-2xl">
            <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
              <span className="font-mono-tabular text-sky-300">LIVE ENGINE PREVIEW</span>
              <span className="font-mono-tabular">11.0m × 8.0m · 88.0 m²</span>
            </div>
            <svg viewBox={viewBox} className="h-auto w-full select-none">
              <g transform="scale(1, -1)">
                {floor.polys.map((poly, i) => (
                  <polygon
                    key={`p-${i}`}
                    points={poly.points.map(([x, y]) => `${x},${y}`).join(" ")}
                    fill={poly.fill || "none"}
                    stroke={
                      poly.layer === "S-COLS"
                        ? "#f87171"
                        : poly.layer === "A-PLMB"
                          ? "#22d3ee"
                          : poly.layer === "A-WALL"
                            ? "#e2e8f0"
                            : "#94a3b8"
                    }
                    strokeWidth={poly.layer === "A-WALL" ? 0.045 : 0.025}
                  />
                ))}
                {floor.lines.map((ln, i) => (
                  <line
                    key={`l-${i}`}
                    x1={ln.x1}
                    y1={ln.y1}
                    x2={ln.x2}
                    y2={ln.y2}
                    stroke={
                      ln.layer === "A-DOOR"
                        ? "#4ade80"
                        : ln.layer === "A-WIND"
                          ? "#38bdf8"
                          : ln.layer === "A-DIM"
                            ? "#f59e0b"
                            : ln.layer === "S-COLS"
                              ? "#f87171"
                              : "#64748b"
                    }
                    strokeWidth={ln.layer === "A-WALL-HATCH" ? 0.015 : 0.025}
                  />
                ))}
                {floor.circles.map((c, i) => (
                  <circle
                    key={`c-${i}`}
                    cx={c.cx}
                    cy={c.cy}
                    r={c.r}
                    fill="none"
                    stroke="#22d3ee"
                    strokeWidth={0.025}
                  />
                ))}
                {floor.texts.map((t, i) => (
                  <g key={`t-${i}`} transform={`translate(${t.x}, ${t.y}) scale(1, -1)`}>
                    <text
                      x={0}
                      y={0}
                      fill={t.color || (t.layer === "A-DIM" ? "#f59e0b" : "#fde047")}
                      fontSize={t.size}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      style={{ fontFamily: "var(--font-fira-code), ui-monospace, monospace" }}
                    >
                      {t.text}
                    </text>
                  </g>
                ))}
              </g>
            </svg>
          </div>
        </div>
      </main>
    </div>
  );
}
