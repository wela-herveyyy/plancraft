"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { exportBuildingToDxf } from "@/lib/floorplan/dxf";
import { compileBuildingPlan } from "@/lib/floorplan/geometry";
import type { BuildingPlan } from "@/lib/floorplan/schema";
import {
  cacheDxfForBuilding,
  createBlankProject,
  loadProjectStore,
  PRESET_PROMPTS,
  saveProjectStore,
  type StudioProject,
} from "@/lib/projects";

type FilterKind = "all" | "multi-storey" | "residential" | "office" | "drafts";
type SortKind = "updated" | "created" | "name";
type ViewMode = "grid" | "list";

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function getBuildingStats(building: BuildingPlan | null) {
  if (!building || building.floors.length === 0) return null;
  const f0 = building.floors[0];
  const area = building.floors.reduce((sum, f) => sum + f.width * f.height, 0);
  const floors = building.floors.length;
  return {
    width: f0.width,
    height: f0.height,
    area,
    floors,
    label: `${f0.width.toFixed(1)}m × ${f0.height.toFixed(1)}m · ${area.toFixed(1)} m² · ${floors} Floor${floors > 1 ? "s" : ""}`,
  };
}

function matchesFilter(proj: StudioProject, filter: FilterKind): boolean {
  if (filter === "all") return true;
  if (filter === "drafts") return proj.building === null;
  if (!proj.building) return false;
  if (filter === "multi-storey") return proj.building.floors.length > 1;
  const text = [
    proj.name,
    proj.building.title,
    ...proj.building.floors.flatMap((f) => f.rooms.map((r) => r.name)),
  ]
    .join(" ")
    .toUpperCase();
  if (filter === "office") {
    return /\b(OFFICE|CONFERENCE|WORKSPACE|DESK|STUDIO)\b/.test(text);
  }
  if (filter === "residential") {
    return /\b(BED|BEDROOM|HOUSE|APARTMENT|LOFT|LIVING|KITCHEN|RESIDENTIAL)\b/.test(
      text
    );
  }
  return true;
}

function BlueprintThumb({
  plan,
  compact = false,
}: {
  plan: BuildingPlan | null;
  compact?: boolean;
}) {
  const compiled = useMemo(
    () => (plan ? compileBuildingPlan(plan) : null),
    [plan]
  );

  if (!compiled) {
    return (
      <div
        className={`canvas-dot-grid flex items-center justify-center rounded-lg border border-dashed border-[var(--pc-outline-variant)] bg-[var(--pc-surface)] ${
          compact ? "h-20 w-28 shrink-0" : "h-44 w-full"
        }`}
      >
        <span className="font-mono-tabular rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2 py-1 text-[10px] font-semibold tracking-wider text-[var(--pc-on-surface-variant)] uppercase">
          Blank Sheet
        </span>
      </div>
    );
  }

  const pad = 0.8;
  const minX = -pad;
  const maxX =
    Math.max(1, ...compiled.floors.map((f) => f.offsetX + f.compiled.width)) +
    pad;
  const maxY =
    Math.max(1, ...compiled.floors.map((f) => f.compiled.height)) + pad;
  const viewBox = `${minX} ${-maxY} ${maxX - minX} ${maxY + pad}`;

  return (
    <div
      className={`canvas-dot-grid flex items-center justify-center overflow-hidden rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface)] p-2 ${
        compact ? "h-20 w-28 shrink-0" : "h-44 w-full"
      }`}
    >
      <svg
        viewBox={viewBox}
        className="h-full w-full"
        role="img"
        aria-label={`${plan?.title ?? "Floorplan"} blueprint preview`}
      >
        <g transform="scale(1, -1)">
          {compiled.floors.map((entry) => (
            <g key={entry.floorId} transform={`translate(${entry.offsetX}, 0)`}>
              {entry.rooms.map((r) => (
                <rect
                  key={r.id}
                  x={r.x}
                  y={r.y}
                  width={r.width}
                  height={r.height}
                  fill="#ffffff"
                  stroke="#c4c5d7"
                  strokeWidth={0.04}
                />
              ))}
              {entry.compiled.wallPolygons.map((poly, idx) => (
                <polygon
                  key={`${poly.wallId}-${idx}`}
                  points={poly.points.map(([x, y]) => `${x},${y}`).join(" ")}
                  fill="#1a1b23"
                />
              ))}
              {entry.compiled.windows.map((win) =>
                win.lines.map((ln, idx) => (
                  <line
                    key={`${win.openingId}-${idx}`}
                    x1={ln.x1}
                    y1={ln.y1}
                    x2={ln.x2}
                    y2={ln.y2}
                    stroke="#0ea5e9"
                    strokeWidth={0.06}
                  />
                ))
              )}
              {entry.compiled.doors.map((door) => (
                <polygon
                  key={door.openingId}
                  points={door.leaf.map(([x, y]) => `${x},${y}`).join(" ")}
                  fill="#0ea5e9"
                />
              ))}
              {entry.compiled.columns.map((col) => (
                <polygon
                  key={col.id}
                  points={col.points.map(([x, y]) => `${x},${y}`).join(" ")}
                  fill="#dc2626"
                />
              ))}
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
}

export function ProjectsExplorer() {
  const router = useRouter();
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState("");
  const [hydrated, setHydrated] = useState(false);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");
  const [sortBy, setSortBy] = useState<SortKind>("updated");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");

  useEffect(() => {
    const store = loadProjectStore();
    setProjects(store.projects);
    setActiveProjectId(store.activeProjectId);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated || projects.length === 0) return;
    saveProjectStore({ activeProjectId, projects });
  }, [hydrated, activeProjectId, projects]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = projects.filter((proj) => {
      if (!matchesFilter(proj, filter)) return false;
      if (!q) return true;
      const stats = getBuildingStats(proj.building);
      const roomNames =
        proj.building?.floors.flatMap((f) => f.rooms.map((r) => r.name)) ?? [];
      const haystack = [
        proj.name,
        proj.building?.title ?? "",
        stats?.label ?? "",
        ...roomNames,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });

    return [...list].sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name);
      if (sortBy === "created") return b.createdAt - a.createdAt;
      return b.updatedAt - a.updatedAt;
    });
  }, [projects, filter, search, sortBy]);

  function handleNewFloorplan() {
    const fresh = createBlankProject(`Project ${projects.length + 1}`);
    const nextList = [fresh, ...projects];
    saveProjectStore({ activeProjectId: fresh.id, projects: nextList });
    router.push("/studio");
  }

  function handleOpenInStudio(projectId: string) {
    saveProjectStore({ activeProjectId: projectId, projects });
    router.push("/studio");
  }

  function handleExportDxf(proj: StudioProject) {
    if (!proj.building) return;
    const dxf = proj.dxfCached ?? exportBuildingToDxf(proj.building);
    const blob = new Blob([dxf], { type: "application/dxf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug =
      proj.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "floorplan";
    a.href = url;
    a.download = `${slug}.dxf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function handleDuplicate(proj: StudioProject) {
    const now = Date.now();
    const clonedBuilding = proj.building ? structuredClone(proj.building) : null;
    const copy: StudioProject = {
      ...createBlankProject(`${proj.name} (Copy)`),
      createdAt: now,
      updatedAt: now,
      building: clonedBuilding,
      messages: structuredClone(proj.messages),
      dxfCached: proj.dxfCached ?? cacheDxfForBuilding(clonedBuilding),
    };
    setProjects((prev) => [copy, ...prev]);
    setActiveProjectId(copy.id);
  }

  function handleDelete(targetId: string) {
    setProjects((prev) => {
      const remaining = prev.filter((p) => p.id !== targetId);
      if (remaining.length === 0) {
        const blank = createBlankProject("Untitled Floorplan");
        setActiveProjectId(blank.id);
        return [blank];
      }
      if (activeProjectId === targetId) {
        setActiveProjectId(remaining[0].id);
      }
      return remaining;
    });
  }

  return (
    <div className="min-h-dvh bg-[var(--pc-surface)] text-[var(--pc-on-surface)]">
      {/* Top Header Bar */}
      <header className="sticky top-0 z-20 border-b border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0037b0] font-display text-xs font-bold text-white">
                PC
              </span>
              <span className="font-display text-base font-semibold tracking-tight">
                PlanCraft
              </span>
            </Link>

            <nav aria-label="Workspace navigation" className="flex items-center gap-1">
              <Link
                href="/projects"
                aria-current="page"
                className="rounded-md border border-[#0ea5e9]/40 bg-[#0ea5e9]/10 px-3 py-1.5 text-xs font-semibold text-[var(--pc-primary)]"
              >
                Projects
              </Link>
              <Link
                href="/studio"
                className="rounded-md px-3 py-1.5 text-xs font-medium text-[var(--pc-on-surface-variant)] transition-colors hover:bg-[var(--pc-surface-low)] hover:text-[var(--pc-on-surface)]"
              >
                Studio
              </Link>
              <Link
                href="/"
                className="rounded-md px-3 py-1.5 text-xs font-medium text-[var(--pc-on-surface-variant)] transition-colors hover:bg-[var(--pc-surface-low)] hover:text-[var(--pc-on-surface)]"
              >
                Home
              </Link>
            </nav>
          </div>

          <div className="flex flex-1 items-center justify-end gap-2.5 sm:flex-initial">
            <label className="relative w-full max-w-xs sm:w-64">
              <span className="sr-only">Search projects</span>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search floorplans, rooms, or dimensions..."
                className="w-full rounded-md border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-3 py-1.5 text-xs text-[var(--pc-on-surface)] placeholder:text-[var(--pc-on-surface-variant)] focus:border-[#0ea5e9] focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={handleNewFloorplan}
              className="shrink-0 rounded-md bg-[#0037b0] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8]"
            >
              + New floorplan
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {/* Start from a prompt preset strip */}
        <section aria-labelledby="presets-heading" className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2
              id="presets-heading"
              className="font-display text-xs font-semibold tracking-wider text-[var(--pc-on-surface-variant)] uppercase"
            >
              Start from a prompt preset
            </h2>
            <span className="font-mono-tabular text-[11px] text-[var(--pc-on-surface-variant)]">
              Instant CAD + DXF generation
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {PRESET_PROMPTS.map((preset) => (
              <Link
                key={preset.id}
                href={`/studio?preset=${preset.id}`}
                className="group flex flex-col justify-between rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-3.5 transition-colors hover:border-[#0ea5e9]"
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-[var(--pc-on-surface)] group-hover:text-[var(--pc-primary)]">
                    {preset.title}
                  </h3>
                  <span className="rounded bg-[#0ea5e9]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--pc-primary)]">
                    Build
                  </span>
                </div>
                <p className="font-mono-tabular mt-1.5 text-[11px] text-[var(--pc-on-surface-variant)]">
                  {preset.summary}
                </p>
              </Link>
            ))}
          </div>
        </section>

        {/* Sub-header Toolbar */}
        <section aria-label="Filter and view controls" className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--pc-outline-variant)] pb-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Project category filter">
            {(
              [
                ["all", "All projects"],
                ["multi-storey", "Multi-storey"],
                ["residential", "Residential"],
                ["office", "Office"],
                ["drafts", "Drafts"],
              ] as const
            ).map(([key, label]) => {
              const active = filter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  aria-pressed={active}
                  className={`rounded-md border px-3 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? "border-[#0ea5e9] bg-[#0ea5e9]/10 text-[var(--pc-primary)]"
                      : "border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] text-[var(--pc-on-surface-variant)] hover:text-[var(--pc-on-surface)]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-[var(--pc-on-surface-variant)]">
              <span className="hidden sm:inline">Sort</span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKind)}
                className="rounded-md border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1 text-xs font-medium text-[var(--pc-on-surface)] focus:border-[#0ea5e9] focus:outline-none"
              >
                <option value="updated">Last modified</option>
                <option value="created">Newest created</option>
                <option value="name">Name (A–Z)</option>
              </select>
            </label>

            <div
              className="inline-flex rounded-md border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-0.5"
              role="group"
              aria-label="View layout"
            >
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-pressed={viewMode === "grid"}
                className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                  viewMode === "grid"
                    ? "bg-[#0037b0] text-white"
                    : "text-[var(--pc-on-surface-variant)] hover:text-[var(--pc-on-surface)]"
                }`}
              >
                Grid
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-pressed={viewMode === "list"}
                className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                  viewMode === "list"
                    ? "bg-[#0037b0] text-white"
                    : "text-[var(--pc-on-surface-variant)] hover:text-[var(--pc-on-surface)]"
                }`}
              >
                List
              </button>
            </div>
          </div>
        </section>

        {/* Saved Projects */}
        <section aria-labelledby="saved-projects-heading" className="space-y-3">
          <div className="flex items-center justify-between">
            <h1
              id="saved-projects-heading"
              className="font-display text-lg font-semibold tracking-tight"
            >
              Saved Floorplan Projects
            </h1>
            <span className="font-mono-tabular text-xs text-[var(--pc-on-surface-variant)]">
              {hydrated ? `${filteredProjects.length} shown` : "Loading..."}
            </span>
          </div>

          {!hydrated ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="h-72 animate-pulse rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)]"
                />
              ))}
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-6 py-12 text-center">
              <p className="font-display text-sm font-semibold">
                No matching floorplans found
              </p>
              <p className="mt-1 text-xs text-[var(--pc-on-surface-variant)]">
                Try clearing your search filter or start a fresh drafting sheet.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setFilter("all");
                }}
                className="mt-4 rounded-md border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-3 py-1.5 text-xs font-semibold hover:border-[#0ea5e9]"
              >
                Reset filters
              </button>
            </div>
          ) : viewMode === "grid" ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredProjects.map((proj) => {
                const stats = getBuildingStats(proj.building);
                const isActive = proj.id === activeProjectId;
                return (
                  <article
                    key={proj.id}
                    className={`flex flex-col justify-between gap-3 rounded-lg border bg-[var(--pc-surface-lowest)] p-4 transition-colors ${
                      isActive
                        ? "border-[#0ea5e9]"
                        : "border-[var(--pc-outline-variant)] hover:border-[#0ea5e9]/70"
                    }`}
                  >
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={() => handleOpenInStudio(proj.id)}
                        className="block w-full text-left focus:outline-none"
                        aria-label={`Open ${proj.name} in studio`}
                      >
                        <BlueprintThumb plan={proj.building} />
                      </button>

                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-display truncate text-sm font-semibold">
                            {proj.name}
                          </h3>
                          {isActive && (
                            <span className="shrink-0 rounded bg-[#0ea5e9]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--pc-primary)]">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="font-mono-tabular mt-1 text-xs text-[var(--pc-on-surface-variant)]">
                          {stats ? stats.label : "Blank drafting sheet"}
                        </p>
                        <p className="font-mono-tabular mt-1 text-[11px] text-[var(--pc-on-surface-variant)]">
                          {proj.messages.length} message
                          {proj.messages.length === 1 ? "" : "s"} ·{" "}
                          {formatRelativeTime(proj.updatedAt)}
                        </p>
                      </div>
                    </div>

                    <footer className="flex items-center justify-between gap-2 border-t border-[var(--pc-outline-variant)] pt-3">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenInStudio(proj.id)}
                          className="rounded bg-[#0037b0] px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8]"
                        >
                          Open in studio
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportDxf(proj)}
                          disabled={!proj.building}
                          className="rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1 text-xs font-semibold text-[var(--pc-on-surface)] transition-colors hover:bg-[var(--pc-surface-low)] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Export DXF
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDuplicate(proj)}
                          title="Duplicate project"
                          aria-label={`Duplicate ${proj.name}`}
                          className="rounded border border-[var(--pc-outline-variant)] px-2 py-1 text-[11px] font-medium text-[var(--pc-on-surface-variant)] transition-colors hover:border-[#0ea5e9] hover:text-[var(--pc-on-surface)]"
                        >
                          Copy
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(proj.id)}
                          title="Delete project"
                          aria-label={`Delete ${proj.name}`}
                          className="rounded border border-[var(--pc-outline-variant)] px-2 py-1 text-[11px] font-medium text-red-600 transition-colors hover:border-red-500 hover:bg-red-500/10"
                        >
                          Del
                        </button>
                      </div>
                    </footer>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="divide-y divide-[var(--pc-outline-variant)] rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)]">
              {filteredProjects.map((proj) => {
                const stats = getBuildingStats(proj.building);
                const isActive = proj.id === activeProjectId;
                return (
                  <article
                    key={proj.id}
                    className="flex flex-wrap items-center justify-between gap-4 p-3.5 transition-colors hover:bg-[var(--pc-surface-low)]"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3.5">
                      <button
                        type="button"
                        onClick={() => handleOpenInStudio(proj.id)}
                        className="shrink-0 focus:outline-none"
                        aria-label={`Open ${proj.name} in studio`}
                      >
                        <BlueprintThumb plan={proj.building} compact />
                      </button>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="font-display truncate text-sm font-semibold">
                            {proj.name}
                          </h3>
                          {isActive && (
                            <span className="rounded bg-[#0ea5e9]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--pc-primary)]">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="font-mono-tabular mt-0.5 text-xs text-[var(--pc-on-surface-variant)]">
                          {stats ? stats.label : "Blank drafting sheet"}
                        </p>
                        <p className="font-mono-tabular mt-0.5 text-[11px] text-[var(--pc-on-surface-variant)]">
                          {proj.messages.length} message
                          {proj.messages.length === 1 ? "" : "s"} ·{" "}
                          {formatRelativeTime(proj.updatedAt)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenInStudio(proj.id)}
                        className="rounded bg-[#0037b0] px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8]"
                      >
                        Open in studio
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportDxf(proj)}
                        disabled={!proj.building}
                        className="rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1 text-xs font-semibold text-[var(--pc-on-surface)] transition-colors hover:bg-[var(--pc-surface)] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Export DXF
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicate(proj)}
                        className="rounded border border-[var(--pc-outline-variant)] px-2 py-1 text-[11px] font-medium text-[var(--pc-on-surface-variant)] hover:border-[#0ea5e9] hover:text-[var(--pc-on-surface)]"
                      >
                        Copy
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(proj.id)}
                        className="rounded border border-[var(--pc-outline-variant)] px-2 py-1 text-[11px] font-medium text-red-600 hover:border-red-500 hover:bg-red-500/10"
                      >
                        Del
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
