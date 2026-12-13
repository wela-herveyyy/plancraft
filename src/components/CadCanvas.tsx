"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import {
  FiLayers,
  FiMaximize2,
  FiMinus,
  FiPlus,
  FiTerminal,
  FiTrash2,
} from "react-icons/fi";
import { compileDocument } from "@/lib/cad/render";
import type { CadDocument, CadLayerName } from "@/lib/cad/types";

export interface SelectedEntityInfo {
  floorId: string;
  handle: string;
  type: string;
  layer: CadLayerName;
  summary: string;
}

interface CadCanvasProps {
  doc: CadDocument;
  floorView: string; // "all" or floorId
  onChangeFloorView: (floorView: string) => void;
  selected: SelectedEntityInfo | null;
  onSelect: (info: SelectedEntityInfo | null) => void;
  onRunCli: (line: string) => { ok: boolean; message: string };
  onDeleteSelected: (info: SelectedEntityInfo) => void;
  onAskAiAboutEntity: (info: SelectedEntityInfo) => void;
  isLiveDrawing?: boolean;
}

const LAYER_GROUPS: { label: string; layers: CadLayerName[] }[] = [
  { label: "Walls", layers: ["A-WALL", "A-WALL-HATCH"] },
  { label: "Doors", layers: ["A-DOOR"] },
  { label: "Windows", layers: ["A-WIND"] },
  { label: "Stairs", layers: ["A-STAIR"] },
  { label: "Plumbing", layers: ["A-PLMB"] },
  { label: "Furniture", layers: ["A-FURN"] },
  { label: "Cols", layers: ["S-COLS"] },
  { label: "Beams", layers: ["S-BEAM"] },
  { label: "Slabs", layers: ["S-SLAB"] },
  { label: "Grid", layers: ["S-GRID"] },
  { label: "Dims", layers: ["A-DIM"] },
  { label: "Labels", layers: ["A-ANNO"] },
];

function arcPathD(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const sRad = (startDeg * Math.PI) / 180;
  const eRad = (endDeg * Math.PI) / 180;
  const x1 = cx + r * Math.cos(sRad);
  const y1 = cy + r * Math.sin(sRad);
  const x2 = cx + r * Math.cos(eRad);
  const y2 = cy + r * Math.sin(eRad);
  const span = ((endDeg - startDeg) % 360 + 360) % 360;
  const largeArc = span > 180 ? 1 : 0;
  return `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2}`;
}

export function CadCanvas({
  doc,
  floorView,
  onChangeFloorView,
  selected,
  onSelect,
  onRunCli,
  onDeleteSelected,
  onAskAiAboutEntity,
  isLiveDrawing = false,
}: CadCanvasProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [hiddenLayers, setHiddenLayers] = useState<Set<string>>(() => new Set());
  const [showLayersPopover, setShowLayersPopover] = useState(false);
  const [cliInput, setCliInput] = useState("");
  const [cliFeedback, setCliFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [cliHistory, setCliHistory] = useState<string[]>([]);
  const [cliHistIdx, setCliHistIdx] = useState(-1);

  const dragRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);

  const compiled = useMemo(() => compileDocument(doc, floorView), [doc, floorView]);
  const layerColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of doc.layers) map.set(l.name, l.color);
    return map;
  }, [doc.layers]);

  const hasEntities = doc.floors.some((f) => f.entities.length > 0);

  const handleFit = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const toggleGroup = (layers: CadLayerName[]) => {
    setHiddenLayers((prev) => {
      const next = new Set(prev);
      const allHidden = layers.every((l) => next.has(l));
      for (const l of layers) {
        if (allHidden) next.delete(l);
        else next.add(l);
      }
      return next;
    });
  };

  const submitCli = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = cliInput.trim();
    if (!raw) return;
    setCliHistory((h) => [raw, ...h.slice(0, 29)]);
    setCliHistIdx(-1);
    setCliInput("");

    const lower = raw.toLowerCase();
    if (lower === "zoom e" || lower === "ze" || lower === "fit") {
      handleFit();
      setCliFeedback({ ok: true, text: "Zoom extents applied." });
      return;
    }
    if (lower === "help" || lower === "?") {
      setCliFeedback({
        ok: true,
        text: "Commands: WALL x1,y1 x2,y2 | DOOR #W1 off w | WINDOW #W1 off w | ROOM \"NAME\" x,y w,h | COLUMN x,y | STAIR x,y w,h | LINE x1,y1 x2,y2 | RECT x,y w,h | MOVE #H dx,dy | ERASE #H | ZOOM E",
      });
      return;
    }

    const res = onRunCli(raw);
    setCliFeedback({ ok: res.ok, text: res.message });
  };

  const pad = 2.6;
  const vbWidth = Math.max(8, compiled.totalWidth + pad * 2) / zoom;
  const vbHeight = Math.max(6, compiled.totalHeight + pad * 2.2) / zoom;
  const centerX = compiled.totalWidth / 2 - pan.x / zoom;
  const centerY = -(compiled.totalHeight / 2) - pan.y / zoom;
  const viewBox = `${centerX - vbWidth / 2} ${centerY - vbHeight / 2} ${vbWidth} ${vbHeight}`;

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#080d18] text-slate-100">
      {/* Top CAD Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-[#0b1220] px-3 py-2">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => onChangeFloorView("all")}
            className={`rounded px-2.5 py-1 text-xs font-medium transition ${
              floorView === "all"
                ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/50"
                : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            }`}
          >
            All ({doc.floors.length})
          </button>
          {doc.floors.map((f, idx) => (
            <button
              key={f.id}
              type="button"
              onClick={() => onChangeFloorView(f.id)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                floorView === f.id
                  ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/50"
                  : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              }`}
            >
              F{idx + 1} · {f.levelName.replace(/\s*PLAN$/i, "")}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {isLiveDrawing && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-300 ring-1 ring-sky-500/40">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
              Drawing live…
            </span>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowLayersPopover((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-xs text-slate-300 hover:border-slate-500"
            >
              <FiLayers className="h-3.5 w-3.5" />
              <span>Layers</span>
            </button>
            {showLayersPopover && (
              <div className="absolute right-0 top-9 z-30 w-56 rounded-lg border border-slate-700 bg-[#0d1526] p-2.5 shadow-2xl">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <span>CAD Layers</span>
                  <button
                    type="button"
                    onClick={() => setHiddenLayers(new Set())}
                    className="text-sky-400 hover:underline"
                  >
                    Show all
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {LAYER_GROUPS.map((g) => {
                    const visible = !g.layers.every((l) => hiddenLayers.has(l));
                    return (
                      <button
                        key={g.label}
                        type="button"
                        onClick={() => toggleGroup(g.layers)}
                        className={`flex items-center gap-1.5 rounded px-2 py-1 text-left text-xs transition ${
                          visible
                            ? "bg-slate-800/80 text-slate-100"
                            : "bg-slate-900/40 text-slate-500 line-through"
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{
                            backgroundColor: visible
                              ? layerColorMap.get(g.layers[0]) ?? "#94a3b8"
                              : "#334155",
                          }}
                        />
                        {g.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center rounded border border-slate-700/80 bg-slate-900">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.35, +(z / 1.2).toFixed(2)))}
              className="px-2 py-1 text-slate-300 hover:bg-slate-800"
              aria-label="Zoom out"
            >
              <FiMinus className="h-3.5 w-3.5" />
            </button>
            <span className="font-mono-tabular px-1.5 text-[11px] text-slate-400">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(6, +(z * 1.2).toFixed(2)))}
              className="px-2 py-1 text-slate-300 hover:bg-slate-800"
              aria-label="Zoom in"
            >
              <FiPlus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFit}
              className="border-l border-slate-700/80 px-2 py-1 text-slate-300 hover:bg-slate-800"
              title="Zoom Extents (Fit)"
              aria-label="Fit to screen"
            >
              <FiMaximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Interactive Blueprint Viewport */}
      <div
        className="relative flex-1 overflow-hidden select-none"
        style={{
          backgroundImage:
            "radial-gradient(rgba(56,189,248,0.12) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
        }}
        onWheel={(e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
          setZoom((z) => Math.max(0.35, Math.min(6, +(z * factor).toFixed(3))));
        }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("[data-cad-interactive]")) return;
          dragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            panX: pan.x,
            panY: pan.y,
          };
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          const dx = (e.clientX - dragRef.current.startX) * 0.025;
          const dy = (e.clientY - dragRef.current.startY) * 0.025;
          setPan({ x: dragRef.current.panX + dx, y: dragRef.current.panY + dy });
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerLeave={() => {
          dragRef.current = null;
        }}
      >
        {!hasEntities ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="rounded-xl border border-slate-800 bg-[#0b1220]/90 px-6 py-5 shadow-xl">
              <p className="font-display text-sm font-semibold text-slate-200">
                Blank CAD Blueprint
              </p>
              <p className="mt-1 max-w-xs text-xs text-slate-400">
                Describe any floorplan in the chat on the left—or type a CAD command below (e.g.{" "}
                <code className="text-sky-300">WALL 0,0 10,0</code>)—and watch it draw live.
              </p>
            </div>
          </div>
        ) : (
          <svg
            viewBox={viewBox}
            className="h-full w-full cursor-grab active:cursor-grabbing"
            onClick={(e) => {
              if (e.target === e.currentTarget) onSelect(null);
            }}
          >
            <g transform="scale(1, -1)">
              {compiled.floors.map((floor) => (
                <g key={floor.id} transform={`translate(${floor.offsetX}, 0)`}>
                  {/* Subtle 1m blueprint grid inside floor bounds */}
                  <rect
                    x={0}
                    y={0}
                    width={floor.width}
                    height={floor.height}
                    fill="rgba(15,23,42,0.45)"
                    stroke="rgba(51,65,85,0.45)"
                    strokeWidth={0.02}
                  />

                  {/* Polygons */}
                  {floor.polys.map((poly, idx) => {
                    if (hiddenLayers.has(poly.layer)) return null;
                    const isSel = selected?.floorId === floor.id && selected?.handle === poly.handle;
                    const stroke = isSel
                      ? "#38bdf8"
                      : poly.color || layerColorMap.get(poly.layer) || "#cbd5e1";
                    const pts = poly.points.map(([x, y]) => `${x},${y}`).join(" ");
                    return poly.closed ? (
                      <polygon
                        key={`p-${idx}`}
                        points={pts}
                        fill={isSel ? "rgba(56,189,248,0.2)" : poly.fill || "none"}
                        stroke={stroke}
                        strokeWidth={isSel ? 0.06 : poly.layer === "A-WALL" ? 0.035 : 0.022}
                        strokeDasharray={poly.dashed ? "0.14 0.1" : undefined}
                      />
                    ) : (
                      <polyline
                        key={`p-${idx}`}
                        points={pts}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={isSel ? 0.06 : 0.025}
                        strokeDasharray={poly.dashed ? "0.14 0.1" : undefined}
                      />
                    );
                  })}

                  {/* Lines */}
                  {floor.lines.map((ln, idx) => {
                    if (hiddenLayers.has(ln.layer)) return null;
                    const isSel = selected?.floorId === floor.id && selected?.handle === ln.handle;
                    const stroke = isSel
                      ? "#38bdf8"
                      : ln.color || layerColorMap.get(ln.layer) || "#cbd5e1";
                    return (
                      <line
                        key={`l-${idx}`}
                        x1={ln.x1}
                        y1={ln.y1}
                        x2={ln.x2}
                        y2={ln.y2}
                        stroke={stroke}
                        strokeWidth={
                          isSel
                            ? 0.06
                            : ln.layer === "A-WALL-HATCH" || ln.layer === "S-GRID"
                              ? 0.014
                              : 0.024
                        }
                        strokeDasharray={ln.dashed ? "0.14 0.1" : undefined}
                      />
                    );
                  })}

                  {/* Circles */}
                  {floor.circles.map((c, idx) => {
                    if (hiddenLayers.has(c.layer)) return null;
                    const isSel = selected?.floorId === floor.id && selected?.handle === c.handle;
                    const stroke = isSel
                      ? "#38bdf8"
                      : c.color || layerColorMap.get(c.layer) || "#cbd5e1";
                    return (
                      <circle
                        key={`c-${idx}`}
                        cx={c.cx}
                        cy={c.cy}
                        r={c.r}
                        fill={c.layer === "S-GRID" ? "#0b1220" : "none"}
                        stroke={stroke}
                        strokeWidth={isSel ? 0.05 : 0.022}
                        strokeDasharray={c.dashed ? "0.12 0.08" : undefined}
                      />
                    );
                  })}

                  {/* Arcs */}
                  {floor.arcs.map((a, idx) => {
                    if (hiddenLayers.has(a.layer)) return null;
                    const isSel = selected?.floorId === floor.id && selected?.handle === a.handle;
                    const stroke = isSel
                      ? "#38bdf8"
                      : a.color || layerColorMap.get(a.layer) || "#4ade80";
                    return (
                      <path
                        key={`a-${idx}`}
                        d={arcPathD(a.cx, a.cy, a.r, a.startAngle, a.endAngle)}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={isSel ? 0.05 : 0.02}
                        strokeDasharray={a.dashed ? "0.1 0.08" : undefined}
                      />
                    );
                  })}

                  {/* Texts (un-flipped locally so text reads right-side up) */}
                  {floor.texts.map((t, idx) => {
                    if (hiddenLayers.has(t.layer)) return null;
                    const fill = t.color || layerColorMap.get(t.layer) || "#fde047";
                    const anchor =
                      t.align === "left" ? "start" : t.align === "right" ? "end" : "middle";
                    return (
                      <g key={`t-${idx}`} transform={`translate(${t.x}, ${t.y}) scale(1, -1)`}>
                        <text
                          x={0}
                          y={0}
                          fill={fill}
                          fontSize={t.size}
                          textAnchor={anchor}
                          dominantBaseline="middle"
                          style={{
                            fontFamily: "var(--font-fira-code), ui-monospace, monospace",
                            pointerEvents: "none",
                          }}
                        >
                          {t.text}
                        </text>
                      </g>
                    );
                  })}

                  {/* Click-to-inspect HitBoxes */}
                  {floor.hitBoxes.map((hb) => {
                    if (hiddenLayers.has(hb.layer)) return null;
                    return (
                      <rect
                        key={`hb-${hb.handle}`}
                        data-cad-interactive="true"
                        x={hb.x}
                        y={hb.y}
                        width={Math.max(0.15, hb.width)}
                        height={Math.max(0.15, hb.height)}
                        fill="transparent"
                        className="cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect({
                            floorId: floor.id,
                            handle: hb.handle,
                            type: hb.type,
                            layer: hb.layer,
                            summary: hb.summary,
                          });
                        }}
                      />
                    );
                  })}
                </g>
              ))}
            </g>
          </svg>
        )}

        {/* Selected Entity Inspector Pill */}
        {selected && (
          <div
            data-cad-interactive="true"
            className="absolute left-3 top-3 z-20 flex flex-wrap items-center gap-2 rounded-lg border border-sky-500/40 bg-[#0b1220]/95 px-3 py-2 text-xs shadow-xl backdrop-blur"
          >
            <span className="font-mono-tabular rounded bg-sky-500/20 px-1.5 py-0.5 font-semibold text-sky-300">
              #{selected.handle}
            </span>
            <span className="font-mono-tabular text-[11px] text-slate-400">{selected.layer}</span>
            <span className="text-slate-200">{selected.summary}</span>
            <button
              type="button"
              onClick={() => onAskAiAboutEntity(selected)}
              className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-sky-300 hover:bg-slate-700"
            >
              Ask AI
            </button>
            <button
              type="button"
              onClick={() => onDeleteSelected(selected)}
              className="inline-flex items-center gap-1 rounded bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-300 hover:bg-red-500/25"
            >
              <FiTrash2 className="h-3 w-3" />
              Delete
            </button>
          </div>
        )}
      </div>

      {/* Live CADcraft-Style Command Line Bar */}
      <form
        onSubmit={submitCli}
        className="flex flex-col border-t border-slate-800/90 bg-[#070b14] px-3 py-1.5"
      >
        {cliFeedback && (
          <div
            className={`font-mono-tabular mb-1 truncate text-[11px] ${
              cliFeedback.ok ? "text-emerald-400" : "text-amber-400"
            }`}
          >
            {cliFeedback.text}
          </div>
        )}
        <div className="flex items-center gap-2">
          <FiTerminal className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          <input
            type="text"
            value={cliInput}
            onChange={(e) => setCliInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp" && cliHistory.length > 0) {
                e.preventDefault();
                const next = Math.min(cliHistory.length - 1, cliHistIdx + 1);
                setCliHistIdx(next);
                setCliInput(cliHistory[next]);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                const next = cliHistIdx - 1;
                if (next < 0) {
                  setCliHistIdx(-1);
                  setCliInput("");
                } else {
                  setCliHistIdx(next);
                  setCliInput(cliHistory[next]);
                }
              }
            }}
            placeholder='CAD Command: WALL 0,0 10,0 | DOOR #W1 2 0.9 | MOVE #F2 1,0 | ERASE #C3 | ZOOM E | HELP'
            className="font-mono-tabular w-full bg-transparent text-xs text-slate-100 placeholder-slate-500 focus:outline-none"
          />
        </div>
      </form>
    </div>
  );
}
