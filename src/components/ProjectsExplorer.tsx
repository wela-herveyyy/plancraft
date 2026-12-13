"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { FiDownload, FiFolder, FiPlus, FiSearch, FiTrash2 } from "react-icons/fi";
import { exportDocumentToDxf } from "@/lib/cad/dxf";
import { compileDocument } from "@/lib/cad/render";
import type { CadDocument } from "@/lib/cad/types";
import {
  createBlankProject,
  loadProjectStore,
  saveProjectStore,
  type StudioProject,
} from "@/lib/projects";

function formatRelative(ts: number): string {
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return "Just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

function CadThumb({ doc }: { doc: CadDocument }) {
  const hasEntities = doc.floors.some((f) => f.entities.length > 0);
  const compiled = useMemo(() => (hasEntities ? compileDocument(doc, "all") : null), [doc, hasEntities]);

  if (!compiled) {
    return (
      <div className="flex h-40 w-full items-center justify-center rounded-lg border border-dashed border-slate-800 bg-[#080d18]">
        <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-slate-500">
          Blank CAD Sheet
        </span>
      </div>
    );
  }

  const pad = 1.2;
  const viewBox = `${-pad} ${-(compiled.totalHeight + pad)} ${compiled.totalWidth + pad * 2} ${compiled.totalHeight + pad * 2}`;

  return (
    <div className="flex h-40 w-full items-center justify-center overflow-hidden rounded-lg border border-slate-800 bg-[#080d18] p-2">
      <svg viewBox={viewBox} className="h-full w-full">
        <g transform="scale(1, -1)">
          {compiled.floors.map((floor) => (
            <g key={floor.id} transform={`translate(${floor.offsetX}, 0)`}>
              {floor.polys.map((poly, i) => (
                <polygon
                  key={`p-${i}`}
                  points={poly.points.map(([x, y]) => `${x},${y}`).join(" ")}
                  fill={poly.layer === "A-WALL" ? "rgba(226,232,240,0.22)" : "none"}
                  stroke={poly.layer === "S-COLS" ? "#f87171" : "#94a3b8"}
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
                  stroke={ln.layer === "A-STAIR" ? "#facc15" : ln.layer === "A-DOOR" ? "#4ade80" : "#64748b"}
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
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.doc.title.toLowerCase().includes(q) ||
        p.memory.summary.toLowerCase().includes(q)
    );
  }, [projects, query]);

  return (
    <div className="min-h-dvh bg-[#060a12] text-slate-100">
      <header className="border-b border-slate-800/90 bg-[#0b1220]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex h-8 w-8 items-center justify-center rounded-md bg-sky-600 text-xs font-bold text-white"
            >
              PC
            </Link>
            <div>
              <h1 className="font-display text-sm font-semibold">Projects Explorer</h1>
              <p className="font-mono-tabular text-[11px] text-slate-400">
                {projects.length} local CAD project{projects.length === 1 ? "" : "s"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/studio"
              className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500"
            >
              Back to Studio
            </Link>
            <button
              type="button"
              onClick={handleNew}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
            >
              <FiPlus className="h-3.5 w-3.5" />
              New Blueprint
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-5 flex items-center gap-2 rounded-lg border border-slate-800 bg-[#0b1220] px-3 py-2">
          <FiSearch className="h-4 w-4 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects by title or memory summary..."
            className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-500 focus:outline-none"
          />
        </div>

        {!hydrated ? (
          <p className="text-xs text-slate-400">Loading projects…</p>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 py-16 text-center">
            <FiFolder className="h-8 w-8 text-slate-600" />
            <p className="mt-2 text-sm font-medium text-slate-300">No matching projects</p>
            <button
              type="button"
              onClick={handleNew}
              className="mt-3 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
            >
              Create New Blueprint
            </button>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((proj) => {
              const entityCount = proj.doc.floors.reduce((a, f) => a + f.entities.length, 0);
              const area = proj.doc.floors.reduce((a, f) => a + f.width * f.height, 0);
              return (
                <article
                  key={proj.id}
                  className={`flex flex-col rounded-xl border bg-[#0b1220] p-3 transition hover:border-sky-500/50 ${
                    proj.id === activeId ? "border-sky-500/60" : "border-slate-800"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleOpen(proj.id)}
                    className="w-full text-left"
                  >
                    <CadThumb doc={proj.doc} />
                    <div className="mt-3 flex items-start justify-between gap-2">
                      <h2 className="font-display truncate text-sm font-semibold text-slate-100">
                        {proj.name}
                      </h2>
                      <span className="font-mono-tabular shrink-0 text-[10px] text-slate-400">
                        {formatRelative(proj.updatedAt)}
                      </span>
                    </div>
                    <p className="font-mono-tabular mt-1 text-[11px] text-slate-400">
                      {proj.doc.floors.length} Floor{proj.doc.floors.length > 1 ? "s" : ""} ·{" "}
                      {area.toFixed(0)} m² · {entityCount} entities
                    </p>
                  </button>

                  <div className="mt-3 flex items-center justify-between border-t border-slate-800 pt-2.5">
                    <button
                      type="button"
                      onClick={() => handleOpen(proj.id)}
                      className="text-xs font-semibold text-sky-400 hover:underline"
                    >
                      Open in Studio →
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={entityCount === 0}
                        onClick={() => handleDownloadDxf(proj)}
                        className="rounded border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:border-slate-500 disabled:opacity-35"
                        title="Download DXF"
                      >
                        <FiDownload className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(proj.id)}
                        className="rounded border border-slate-700 bg-slate-900 p-1.5 text-slate-400 hover:border-red-500/60 hover:text-red-400"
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
