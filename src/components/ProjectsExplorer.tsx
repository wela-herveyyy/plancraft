"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { FiDownload, FiFolder, FiGrid, FiList, FiPlus, FiSearch, FiTrash2 } from "react-icons/fi";
import { exportDocumentToDxf } from "@/lib/cad/dxf";
import { compileDocument } from "@/lib/cad/render";
import type { CadDocument } from "@/lib/cad/types";
import {
  createBlankProject,
  loadProjectStore,
  saveProjectStore,
  type StudioProject,
} from "@/lib/projects";

type FilterKind = "all" | "multi-storey" | "drafts";

function formatRelative(ts: number): string {
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return "Just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

function CadThumb({ doc, compact = false }: { doc: CadDocument; compact?: boolean }) {
  const hasEntities = doc.floors.some((f) => f.entities.length > 0);
  const compiled = useMemo(
    () => (hasEntities ? compileDocument(doc, "all") : null),
    [doc, hasEntities]
  );

  if (!compiled) {
    return (
      <div
        className={`canvas-dot-grid flex items-center justify-center rounded-lg border border-dashed border-[var(--pc-outline-variant)] ${
          compact ? "h-20 w-28 shrink-0" : "h-44 w-full"
        }`}
      >
        <span className="font-mono-tabular rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--pc-on-surface-variant)]">
          Blank Sheet
        </span>
      </div>
    );
  }

  const pad = 1.2;
  const viewBox = `${-pad} ${-(compiled.totalHeight + pad)} ${compiled.totalWidth + pad * 2} ${compiled.totalHeight + pad * 2}`;

  return (
    <div
      className={`canvas-dot-grid flex items-center justify-center overflow-hidden rounded-lg border border-[var(--pc-outline-variant)] p-2 ${
        compact ? "h-20 w-28 shrink-0" : "h-44 w-full"
      }`}
    >
      <svg viewBox={viewBox} className="h-full w-full">
        <g transform="scale(1, -1)">
          {compiled.floors.map((floor) => (
            <g key={floor.id} transform={`translate(${floor.offsetX}, 0)`}>
              {floor.polys.map((poly, i) => (
                <polygon
                  key={`p-${i}`}
                  points={poly.points.map(([x, y]) => `${x},${y}`).join(" ")}
                  fill={poly.layer === "A-WALL" ? "rgba(29,78,216,0.16)" : "none"}
                  stroke={poly.layer === "S-COLS" ? "#dc2626" : "#1d4ed8"}
                  strokeWidth={poly.layer === "A-WALL" ? 0.08 : 0.04}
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
                    ln.layer === "A-STAIR"
                      ? "#ca8a04"
                      : ln.layer === "A-DOOR"
                        ? "#16a34a"
                        : "#64748b"
                  }
                  strokeWidth={0.04}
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
  const [activeId, setActiveId] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const store = loadProjectStore();
    setProjects(store.projects);
    setActiveId(store.activeProjectId);
    setHydrated(true);
  }, []);

  const persist = (nextProjects: StudioProject[], nextActive: string) => {
    setProjects(nextProjects);
    setActiveId(nextActive);
    saveProjectStore({ activeProjectId: nextActive, projects: nextProjects });
  };

  const handleOpen = (id: string) => {
    persist(projects, id);
    router.push("/studio");
  };

  const handleNew = () => {
    const fresh = createBlankProject("Untitled Blueprint");
    persist([fresh, ...projects], fresh.id);
    router.push("/studio");
  };

  const handleDelete = (id: string) => {
    const remaining = projects.filter((p) => p.id !== id);
    if (remaining.length === 0) {
      const fresh = createBlankProject("Untitled Blueprint");
      persist([fresh], fresh.id);
      return;
    }
    const nextActive = activeId === id ? remaining[0].id : activeId;
    persist(remaining, nextActive);
  };

  const handleDownloadDxf = (proj: StudioProject) => {
    const dxf = exportDocumentToDxf(proj.doc);
    const blob = new Blob([dxf], { type: "application/dxf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${proj.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "blueprint"}.dxf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      const entityCount = p.doc.floors.reduce((a, f) => a + f.entities.length, 0);
      if (filter === "multi-storey" && p.doc.floors.length < 2) return false;
      if (filter === "drafts" && entityCount > 0) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.doc.title.toLowerCase().includes(q) ||
        p.memory.summary.toLowerCase().includes(q)
      );
    });
  }, [projects, query, filter]);

  return (
    <div className="min-h-dvh bg-[var(--pc-surface)] text-[var(--pc-on-surface)]">
      <header className="sticky top-0 z-20 border-b border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1d4ed8] text-xs font-bold text-white"
            >
              PC
            </Link>
            <div>
              <h1 className="font-display text-sm font-semibold">Projects Explorer</h1>
              <p className="font-mono-tabular text-[11px] text-[var(--pc-on-surface-variant)]">
                {projects.length} local CAD project{projects.length === 1 ? "" : "s"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/studio"
              className="rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-3 py-1.5 text-xs font-medium text-[var(--pc-on-surface)] hover:bg-[var(--pc-surface-low)]"
            >
              Back to Studio
            </Link>
            <button
              type="button"
              onClick={handleNew}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1d4ed8] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95"
            >
              <FiPlus className="h-3.5 w-3.5" />
              New Blueprint
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-[240px] flex-1 items-center gap-2 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-3 py-2">
            <FiSearch className="h-4 w-4 text-[var(--pc-on-surface-variant)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search projects by title or memory summary..."
              className="w-full bg-transparent text-xs text-[var(--pc-on-surface)] placeholder-[var(--pc-on-surface-variant)] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5">
            {(["all", "multi-storey", "drafts"] as FilterKind[]).map((fk) => (
              <button
                key={fk}
                type="button"
                onClick={() => setFilter(fk)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium capitalize transition ${
                  filter === fk
                    ? "bg-[var(--pc-secondary-container)] text-[var(--pc-on-secondary-container)]"
                    : "border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] text-[var(--pc-on-surface-variant)] hover:bg-[var(--pc-surface-low)]"
                }`}
              >
                {fk.replace("-", " ")}
              </button>
            ))}

            <div className="ml-1 flex rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                className={`rounded p-1.5 ${
                  viewMode === "grid"
                    ? "bg-[var(--pc-surface-high)] text-[var(--pc-primary)]"
                    : "text-[var(--pc-on-surface-variant)]"
                }`}
                aria-label="Grid view"
              >
                <FiGrid className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`rounded p-1.5 ${
                  viewMode === "list"
                    ? "bg-[var(--pc-surface-high)] text-[var(--pc-primary)]"
                    : "text-[var(--pc-on-surface-variant)]"
                }`}
                aria-label="List view"
              >
                <FiList className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {!hydrated ? (
          <p className="text-xs text-[var(--pc-on-surface-variant)]">Loading projects…</p>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] py-16 text-center">
            <FiFolder className="h-8 w-8 text-[var(--pc-on-surface-variant)]" />
            <p className="mt-2 text-sm font-medium">No matching projects</p>
            <button
              type="button"
              onClick={handleNew}
              className="mt-3 rounded-lg bg-[#1d4ed8] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-95"
            >
              Create New Blueprint
            </button>
          </div>
        ) : (
          <div
            className={
              viewMode === "grid"
                ? "grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
                : "flex flex-col gap-3"
            }
          >
            {filtered.map((proj) => {
              const entityCount = proj.doc.floors.reduce((a, f) => a + f.entities.length, 0);
              const area = proj.doc.floors.reduce((a, f) => a + f.width * f.height, 0);
              return (
                <article
                  key={proj.id}
                  className={`animate-surface-enter flex rounded-xl border bg-[var(--pc-surface-lowest)] p-3 shadow-sm transition hover:border-[#0ea5e9] ${
                    proj.id === activeId
                      ? "border-[#1d4ed8] ring-1 ring-[#1d4ed8]/25"
                      : "border-[var(--pc-outline-variant)]"
                  } ${viewMode === "list" ? "flex-row items-center gap-4" : "flex-col"}`}
                >
                  <button
                    type="button"
                    onClick={() => handleOpen(proj.id)}
                    className={`text-left ${viewMode === "list" ? "flex flex-1 items-center gap-4" : "w-full"}`}
                  >
                    <CadThumb doc={proj.doc} compact={viewMode === "list"} />
                    <div className={viewMode === "list" ? "min-w-0 flex-1" : "mt-3"}>
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="font-display truncate text-sm font-semibold">
                          {proj.name}
                        </h2>
                        <span className="font-mono-tabular shrink-0 text-[10px] text-[var(--pc-on-surface-variant)]">
                          {formatRelative(proj.updatedAt)}
                        </span>
                      </div>
                      <p className="font-mono-tabular mt-1 text-[11px] text-[var(--pc-on-surface-variant)]">
                        {proj.doc.floors.length} Floor{proj.doc.floors.length > 1 ? "s" : ""} ·{" "}
                        {area.toFixed(0)} m² · {entityCount} entities
                      </p>
                    </div>
                  </button>

                  <div
                    className={
                      viewMode === "list"
                        ? "flex shrink-0 items-center gap-1.5"
                        : "mt-3 flex items-center justify-between border-t border-[var(--pc-outline-variant)] pt-2.5"
                    }
                  >
                    {viewMode === "grid" && (
                      <button
                        type="button"
                        onClick={() => handleOpen(proj.id)}
                        className="text-xs font-semibold text-[var(--pc-primary)] hover:underline"
                      >
                        Open in Studio →
                      </button>
                    )}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={entityCount === 0}
                        onClick={() => handleDownloadDxf(proj)}
                        className="rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-1.5 text-[var(--pc-on-surface)] hover:border-[#0ea5e9] disabled:opacity-35"
                        title="Download DXF"
                      >
                        <FiDownload className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(proj.id)}
                        className="rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-1.5 text-[var(--pc-on-surface-variant)] hover:border-red-500 hover:text-red-500"
                        title="Delete project"
                      >
                        <FiTrash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
