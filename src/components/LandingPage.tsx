"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { compileBuildingPlan } from "@/lib/floorplan/geometry";
import {
  PRESET_1BR_BUILDING,
  PRESET_2BR_BUILDING,
  PRESET_2STOREY_BUILDING,
} from "@/lib/floorplan/presets";
import type { BuildingPlan } from "@/lib/floorplan/schema";

const HERO_PRESETS: Array<{
  id: string;
  chip: string;
  title: string;
  meta: string;
  plan: BuildingPlan;
}> = [
  {
    id: "2br",
    chip: "2-Bed Loft",
    title: "Oakridge 2-Bed Loft",
    meta: "88.0 m² · 1:100",
    plan: PRESET_2BR_BUILDING,
  },
  {
    id: "2storey",
    chip: "2-Storey House",
    title: "Proposed Two-Storey House",
    meta: "144.0 m² · 2 Floors",
    plan: PRESET_2STOREY_BUILDING,
  },
  {
    id: "studio",
    chip: "Studio 48 m²",
    title: "Compact 1-Bed Studio",
    meta: "48.0 m² · 1:100",
    plan: PRESET_1BR_BUILDING,
  },
];

function HeroBlueprintSvg({ plan }: { plan: BuildingPlan }) {
  const compiled = useMemo(() => compileBuildingPlan(plan), [plan]);
  const { bounds } = compiled;
  const viewBox = `${bounds.minX + 0.4} ${-(bounds.maxY - 0.5)} ${bounds.maxX - bounds.minX - 0.6} ${bounds.maxY - bounds.minY - 0.6}`;

  return (
    <svg
      viewBox={viewBox}
      className="h-auto max-h-[340px] w-full select-none"
      role="img"
      aria-label={`${plan.title} interactive blueprint preview`}
      style={{ fontFamily: "var(--font-fira-code), ui-monospace, monospace" }}
    >
      {compiled.floors.map((entry) => (
        <g key={entry.floorId} transform={`translate(${entry.offsetX}, 0)`}>
          <g transform="scale(1, -1)">
            {entry.rooms.map((r, i) => (
              <rect
                key={r.id}
                x={r.x}
                y={r.y}
                width={r.width}
                height={r.height}
                fill={i === 0 ? "rgba(14, 165, 233, 0.10)" : "#ffffff"}
                stroke={i === 0 ? "#0ea5e9" : "#c4c5d7"}
                strokeWidth={i === 0 ? 0.045 : 0.02}
              />
            ))}
            {entry.compiled.fixtures.map((fx) => (
              <g
                key={fx.id}
                stroke={fx.layer === "A-STAIR" ? "#ca8a04" : fx.layer === "A-PLMB" ? "#0284c7" : "#64748b"}
                strokeWidth={0.02}
                fill="none"
              >
                {fx.rects.map((pts, i) => (
                  <polygon key={i} points={pts.map(([x, y]) => `${x},${y}`).join(" ")} />
                ))}
                {fx.lines.map((seg, i) => (
                  <line key={i} x1={seg.x1} y1={seg.y1} x2={seg.x2} y2={seg.y2} />
                ))}
                {fx.circles.map((c, i) => (
                  <circle key={i} cx={c.cx} cy={c.cy} r={c.r} />
                ))}
              </g>
            ))}
            {entry.compiled.wallPolygons.map((poly, idx) => (
              <polygon
                key={`${poly.wallId}-${idx}`}
                points={poly.points.map(([x, y]) => `${x},${y}`).join(" ")}
                fill="#e2e8f0"
                stroke="#1a1b23"
                strokeWidth={0.035}
              />
            ))}
            {entry.compiled.columns.map((col) => (
              <polygon
                key={col.id}
                points={col.points.map(([x, y]) => `${x},${y}`).join(" ")}
                fill="rgba(220, 38, 38, 0.18)"
                stroke="#dc2626"
                strokeWidth={0.03}
              />
            ))}
            {entry.compiled.windows.map((w) => (
              <g key={w.openingId} stroke="#0ea5e9" strokeWidth={0.03}>
                {w.lines.map((seg, i) => (
                  <line key={i} x1={seg.x1} y1={seg.y1} x2={seg.x2} y2={seg.y2} />
                ))}
              </g>
            ))}
            {entry.compiled.doors.map((d) => {
              const { startPoint, endPoint, r } = d.arc;
              return (
                <path
                  key={d.openingId}
                  d={`M ${startPoint[0]} ${startPoint[1]} A ${r} ${r} 0 0 1 ${endPoint[0]} ${endPoint[1]}`}
                  fill="none"
                  stroke="#15803d"
                  strokeWidth={0.025}
                  strokeDasharray="0.08 0.05"
                />
              );
            })}
          </g>

          {entry.rooms.map((r) => (
            <g key={`lbl-${r.id}`} textAnchor="middle" dominantBaseline="central">
              <text
                x={r.x + r.width / 2}
                y={-(r.y + r.height / 2 + 0.12)}
                fontSize={0.21}
                fontWeight={700}
                fill="#1a1b23"
              >
                {r.name}
              </text>
              <text
                x={r.x + r.width / 2}
                y={-(r.y + r.height / 2 - 0.14)}
                fontSize={0.13}
                fill="#434655"
              >
                {(r.width * r.height).toFixed(1)} m²
              </text>
            </g>
          ))}
        </g>
      ))}
    </svg>
  );
}

export function LandingPage() {
  const router = useRouter();
  const [selectedPresetId, setSelectedPresetId] = useState("2br");
  const [prompt, setPrompt] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  const activeHero =
    HERO_PRESETS.find((p) => p.id === selectedPresetId) ?? HERO_PRESETS[0];

  function handleGenerate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const qs = new URLSearchParams();
    qs.set("preset", selectedPresetId);
    if (prompt.trim()) {
      qs.set("prompt", prompt.trim());
    }
    router.push(`/studio?${qs.toString()}`);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      formRef.current?.requestSubmit();
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--pc-surface)] text-[var(--pc-on-surface)]">
      {/* Top Site Navigation */}
      <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-4 sm:px-8">
        <a href="#top" className="flex shrink-0 items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1d4ed8] font-display text-xs font-bold text-white">
            PC
          </div>
          <span className="font-display text-base font-semibold tracking-tight">
            PlanCraft
          </span>
        </a>

        <nav className="hidden items-center gap-6 md:flex" aria-label="Primary navigation">
          <a
            href="#workflow"
            className="text-sm font-semibold text-[var(--pc-on-surface-variant)] hover:text-[var(--pc-on-surface)]"
          >
            Workflow
          </a>
          <a
            href="#templates"
            className="text-sm font-semibold text-[var(--pc-on-surface-variant)] hover:text-[var(--pc-on-surface)]"
          >
            Templates
          </a>
          <a
            href="#export"
            className="text-sm font-semibold text-[var(--pc-on-surface-variant)] hover:text-[var(--pc-on-surface)]"
          >
            Export
          </a>
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <a
            href="#templates"
            className="hidden rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--pc-surface-low)] sm:inline-flex"
          >
            Browse templates
          </a>
          <Link
            href="/studio"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1d4ed8] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90"
          >
            <span>Open workspace</span>
          </Link>
        </div>
      </header>

      <main id="top" className="flex flex-1 flex-col">
        {/* Hero Section: Prompt-First Portal + Live Blueprint Canvas */}
        <section className="canvas-dot-grid border-b border-[var(--pc-outline-variant)] px-4 py-10 sm:px-8 sm:py-14">
          <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-8 lg:grid-cols-12">
            {/* Left Column: Copy + Interactive Prompt Bar */}
            <div className="flex flex-col gap-6 lg:col-span-6">
              <div className="flex flex-col gap-3">
                <div className="inline-flex items-center gap-1.5 self-start rounded-full bg-[var(--pc-secondary-container)] px-3 py-1 text-xs font-semibold text-[var(--pc-on-secondary-container)]">
                  <span>AI Floorplan Chatbot · Passkey Protected</span>
                </div>

                <h1 className="font-display text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
                  Describe a space. Draft the floorplan.
                </h1>

                <p className="max-w-prose text-base leading-relaxed text-[var(--pc-on-surface-variant)] text-pretty">
                  A dedicated AI chat workspace for multi-floor architectural &amp; structural plans. Type room counts, columns, or layout edits in plain language and export clean AutoCAD DXF.
                </p>
              </div>

              {/* Interactive Hero Prompt Composer */}
              <form
                ref={formRef}
                onSubmit={handleGenerate}
                className="flex flex-col gap-3 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-4 shadow-xs focus-within:border-[var(--pc-primary)]"
              >
                <label htmlFor="hero-prompt-input" className="sr-only">
                  Describe your floorplan
                </label>
                <textarea
                  id="hero-prompt-input"
                  rows={2}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="e.g. Add a 2nd floor with 3 bedrooms and U-shaped stairs..."
                  className="w-full resize-none border-0 bg-transparent p-0 text-sm text-[var(--pc-on-surface)] placeholder:text-[var(--pc-on-surface-variant)] focus:outline-none"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--pc-outline-variant)] pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {HERO_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setSelectedPresetId(preset.id);
                          setPrompt(
                            `Customize ${preset.title} (${preset.meta}) with clean structural bays.`
                          );
                        }}
                        className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                          selectedPresetId === preset.id
                            ? "border-[var(--pc-primary)] bg-[var(--pc-secondary-container)] text-[var(--pc-on-secondary-container)]"
                            : "border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] text-[var(--pc-on-surface)] hover:border-[var(--pc-primary)]"
                        }`}
                      >
                        {preset.chip}
                      </button>
                    ))}
                  </div>

                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1d4ed8] px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
                  >
                    <span>Generate floorplan →</span>
                  </button>
                </div>
              </form>
            </div>

            {/* Right Column: Live Workspace Preview Card */}
            <div className="animate-surface-enter lg:col-span-6">
              <div className="overflow-hidden rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] shadow-xs">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-4 py-3">
                  <span className="font-display text-sm font-semibold">
                    {activeHero.title}
                  </span>
                  <span className="font-mono-tabular text-xs text-[var(--pc-on-surface-variant)]">
                    {activeHero.meta}
                  </span>
                </div>
                <div className="bg-white p-4">
                  <HeroBlueprintSvg plan={activeHero.plan} />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Workflow Section */}
        <section
          id="workflow"
          className="border-b border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-4 py-12 sm:px-8"
        >
          <div className="mx-auto flex max-w-6xl flex-col gap-8">
            <div className="max-w-2xl space-y-1.5">
              <h2 className="font-display text-2xl font-semibold tracking-tight">
                Built like an AI chat portal, tuned for floorplans
              </h2>
              <p className="text-sm text-[var(--pc-on-surface-variant)]">
                Move from a single prompt to a dimensioned, multi-floor architectural &amp; structural plan without wrestling CAD toolbars.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              <article className="flex flex-col gap-2.5 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-6">
                <span className="font-mono-tabular text-xs font-semibold text-[var(--pc-primary)]">
                  01 · CONVERSATIONAL EDITS
                </span>
                <h3 className="font-display text-base font-semibold">
                  Preservation-safe AI updates
                </h3>
                <p className="text-sm leading-relaxed text-[var(--pc-on-surface-variant)]">
                  Add a second floor, insert RC columns, or rearrange rooms while preserving existing structural grids and fixtures.
                </p>
              </article>

              <article className="flex flex-col gap-2.5 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-6">
                <span className="font-mono-tabular text-xs font-semibold text-[var(--pc-primary)]">
                  02 · LIVE SCALE &amp; LAYERS
                </span>
                <h3 className="font-display text-base font-semibold">
                  Studio &amp; Blueprint modes
                </h3>
                <p className="text-sm leading-relaxed text-[var(--pc-on-surface-variant)]">
                  Inspect Metric or Imperial dimensions, toggle walls, columns, beams, stairs, and plumbing layers on an interactive pan/zoom canvas.
                </p>
              </article>

              <article
                id="export"
                className="flex flex-col gap-2.5 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-6"
              >
                <span className="font-mono-tabular text-xs font-semibold text-[var(--pc-primary)]">
                  03 · CLEAN CAD HANDOFF
                </span>
                <h3 className="font-display text-base font-semibold">
                  Layered DXF &amp; SVG export
                </h3>
                <p className="text-sm leading-relaxed text-[var(--pc-on-surface-variant)]">
                  Export clean AutoCAD R12 `.dxf` drawings with AIA layers (`A-WALL`, `S-COLS`, `S-BEAM`, `A-STAIR`, `A-PLMB`) ready for AutoCAD or CADCraft.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* Starter Templates Section */}
        <section id="templates" className="bg-[var(--pc-surface)] px-4 py-12 sm:px-8">
          <div className="mx-auto flex max-w-6xl flex-col gap-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="font-display text-2xl font-semibold tracking-tight">
                  Start from a spatial template
                </h2>
                <p className="text-sm text-[var(--pc-on-surface-variant)]">
                  Pick a base layout and customize every wall, column, and floor in chat.
                </p>
              </div>
              <Link
                href="/studio"
                className="text-sm font-semibold text-[var(--pc-primary)] hover:underline"
              >
                Open studio →
              </Link>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              {[
                {
                  id: "2br",
                  title: "Oakridge 2-Bed Loft",
                  meta: "88.0 m² · 1 Floor · 6 Rooms",
                  desc: "Split-bedroom layout with central hallway, RC structural grid, kitchen, and dual-aspect bedrooms.",
                },
                {
                  id: "2storey",
                  title: "Proposed Two-Storey House",
                  meta: "144.0 m² · 2 Floors · U-Stairs",
                  desc: "Side-by-side ground and upper floor plans with stacked columns, tie beams, switchback stairs, and 3 bedrooms.",
                },
                {
                  id: "studio",
                  title: "Compact 1-Bed Studio",
                  meta: "48.0 m² · 1 Floor · 3 Rooms",
                  desc: "Efficient living/kitchen zone, private bedroom suite, and full bath with shower enclosure.",
                },
              ].map((tpl) => (
                <article
                  key={tpl.id}
                  className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-5"
                >
                  <div className="space-y-1.5">
                    <h3 className="font-display text-base font-semibold">
                      {tpl.title}
                    </h3>
                    <p className="font-mono-tabular text-xs text-[var(--pc-on-surface-variant)]">
                      {tpl.meta}
                    </p>
                    <p className="pt-1 text-sm leading-relaxed text-[var(--pc-on-surface-variant)]">
                      {tpl.desc}
                    </p>
                  </div>
                  <Link
                    href={`/studio?preset=${tpl.id}`}
                    className="inline-flex items-center justify-center rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-3.5 py-2 text-xs font-semibold text-[var(--pc-primary)] hover:bg-[var(--pc-secondary-container)]"
                  >
                    Open in chat
                  </Link>
                </article>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-4 py-6 sm:px-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 text-xs text-[var(--pc-on-surface-variant)]">
          <span>© 2026 PlanCraft Spatial AI</span>
          <div className="flex items-center gap-5 font-semibold">
            <Link href="/studio" className="hover:text-[var(--pc-on-surface)]">
              Workspace
            </Link>
            <Link href="/unlock" className="hover:text-[var(--pc-on-surface)]">
              Passkey Unlock
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
