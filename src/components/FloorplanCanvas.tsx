"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { compileBuildingPlan } from "@/lib/floorplan/geometry";
import type { BuildingPlan, Room } from "@/lib/floorplan/schema";

export type WorkspaceMode = "home" | "studio" | "cad";
export type UnitSystem = "m" | "ft";

export interface SelectedRoomInfo {
  floorId: string;
  levelName: string;
  room: Room;
}

interface FloorplanCanvasProps {
  building: BuildingPlan;
  workspaceMode: WorkspaceMode;
  unitSystem: UnitSystem;
  onToggleUnit: () => void;
  onCycleMode?: () => void;
  activeFloorId: string;
  onSelectFloor: (floorId: string) => void;
  onDuplicateFloor: (floorId: string) => void;
  onDeleteFloor: (floorId: string) => void;
  selectedRoom: SelectedRoomInfo | null;
  onSelectRoom: (info: SelectedRoomInfo | null) => void;
  onRenameRoom: (floorId: string, roomId: string, newName: string) => void;
  onEditRoomInChat: (info: SelectedRoomInfo) => void;
  svgRef?: React.RefObject<SVGSVGElement | null>;
}

interface LayerVisibility {
  dimensions: boolean;
  furniture: boolean;
  labels: boolean;
  structure: boolean;
}

export function formatLen(meters: number, unit: UnitSystem): string {
  if (unit === "m") return `${meters.toFixed(2)} m`;
  const totalInches = Math.round(meters * 39.3701);
  const feet = Math.floor(totalInches / 12);
  const inches = totalInches % 12;
  return `${feet}' ${inches}"`;
}

export function formatArea(sqm: number, unit: UnitSystem): string {
  if (unit === "m") return `${sqm.toFixed(1)} m²`;
  return `${Math.round(sqm * 10.7639)} sq ft`;
}

export function FloorplanCanvas({
  building,
  workspaceMode,
  unitSystem,
  onToggleUnit,
  onCycleMode,
  activeFloorId,
  onSelectFloor,
  onDuplicateFloor,
  onDeleteFloor,
  selectedRoom,
  onSelectRoom,
  onRenameRoom,
  onEditRoomInChat,
  svgRef,
}: FloorplanCanvasProps) {
  const compiledBuilding = useMemo(() => compileBuildingPlan(building), [building]);
  const [layers, setLayers] = useState<LayerVisibility>({
    dimensions: true,
    furniture: true,
    labels: true,
    structure: true,
  });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({
    active: false,
    x: 0,
    y: 0,
  });

  useEffect(() => {
    setIsRenaming(false);
    setRenameDraft(selectedRoom?.room.name ?? "");
  }, [selectedRoom?.floorId, selectedRoom?.room.id, selectedRoom?.room.name]);

  const visibleFloors = useMemo(() => {
    if (activeFloorId === "all") return compiledBuilding.floors;
    const match = compiledBuilding.floors.filter((f) => f.floorId === activeFloorId);
    return match.length > 0 ? match : compiledBuilding.floors;
  }, [compiledBuilding.floors, activeFloorId]);

  const bounds = useMemo(() => {
    if (activeFloorId === "all" || visibleFloors.length > 1) {
      return compiledBuilding.bounds;
    }
    const f = visibleFloors[0];
    return {
      minX: f.offsetX - 2.4,
      maxX: f.offsetX + f.compiled.width + 1.2,
      minY: -2.2,
      maxY: f.compiled.height + 2.9,
    };
  }, [activeFloorId, compiledBuilding.bounds, visibleFloors]);

  const baseWidth = bounds.maxX - bounds.minX;
  const baseHeight = bounds.maxY - bounds.minY;
  const viewWidth = baseWidth / zoom;
  const viewHeight = baseHeight / zoom;
  const centerX = (bounds.minX + bounds.maxX) / 2 - pan.x;
  const centerY = -((bounds.minY + bounds.maxY) / 2) - pan.y;
  const viewBox = `${centerX - viewWidth / 2} ${centerY - viewHeight / 2} ${viewWidth} ${viewHeight}`;

  const isCad = workspaceMode === "cad";
  const palette = isCad
    ? {
        stageBg: "#091526",
        stageBorder: "#1f3352",
        gridMinor: "#0f2038",
        gridMajor: "#173052",
        structGrid: "#4b6484",
        bubble: "#facc15",
        beam: "#d946ef",
        col: "#ef4444",
        colFill: "rgba(239, 68, 68, 0.16)",
        wallStroke: "#e2e8f0",
        wallFill: "#132946",
        wallHatch: "#64748b",
        door: "#4ade80",
        glaz: "#38bdf8",
        furn: "#6b84a6",
        stair: "#facc15",
        plmb: "#38bdf8",
        dim: "#f59e0b",
        labelTitle: "#fde047",
        labelSub: "#cbd5e1",
        roomFill: "transparent",
        roomSelectedFill: "rgba(14, 165, 233, 0.14)",
        roomSelectedStroke: "#0ea5e9",
      }
    : {
        stageBg: "#ffffff",
        stageBorder: "#c4c5d7",
        gridMinor: "#f3f2fe",
        gridMajor: "#e8e7f3",
        structGrid: "#cbd5e1",
        bubble: "#0037b0",
        beam: "#94a3b8",
        col: "#dc2626",
        colFill: "rgba(220, 38, 38, 0.12)",
        wallStroke: "#1a1b23",
        wallFill: "#e2e8f0",
        wallHatch: "#94a3b8",
        door: "#15803d",
        glaz: "#0ea5e9",
        furn: "#64748b",
        stair: "#ca8a04",
        plmb: "#0284c7",
        dim: "#434655",
        labelTitle: "#1a1b23",
        labelSub: "#434655",
        roomFill: "#ffffff",
        roomSelectedFill: "rgba(14, 165, 233, 0.10)",
        roomSelectedStroke: "#0037b0",
      };

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleWheel = useCallback((e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Math.min(5, Math.max(0.45, Number((z * factor).toFixed(3)))));
  }, []);

  const handlePointerDown = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as HTMLElement).closest("[data-room-zone='true']")) return;
    dragRef.current = { active: true, x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, []);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!dragRef.current.active) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const dx = ((e.clientX - dragRef.current.x) / rect.width) * viewWidth;
      const dy = ((e.clientY - dragRef.current.y) / rect.height) * viewHeight;
      dragRef.current.x = e.clientX;
      dragRef.current.y = e.clientY;
      setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
    },
    [viewWidth, viewHeight]
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    dragRef.current.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }, []);

  const toggleLayer = (key: keyof LayerVisibility) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const singleFloorActive =
    activeFloorId !== "all"
      ? compiledBuilding.floors.find((f) => f.floorId === activeFloorId)
      : compiledBuilding.floors.length === 1
        ? compiledBuilding.floors[0]
        : undefined;

  function submitRename(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRoom) return;
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onRenameRoom(selectedRoom.floorId, selectedRoom.room.id, trimmed);
    }
    setIsRenaming(false);
  }

  return (
    <div
      className={`relative flex h-full w-full min-w-0 flex-col justify-between overflow-hidden p-3 sm:p-4 ${
        isCad ? "" : "canvas-dot-grid"
      }`}
      style={isCad ? { backgroundColor: "#060e1a" } : undefined}
    >
      {/* Top Floating Canvas Toolbar (Stitch PlanCraft Pill Dock) */}
      <div className="z-10 flex items-center justify-between gap-2 overflow-x-auto pb-0.5">
        <div className="flex shrink-0 items-center gap-2">
          <div className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-1 shadow-xs">
            {(
              [
                ["dimensions", "Dimensions"],
                ["furniture", "Furniture"],
                ["labels", "Room labels"],
                ["structure", "Structure"],
              ] as const
            ).map(([key, label]) => {
              const active = layers[key];
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleLayer(key)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-[var(--pc-secondary-container)] text-[var(--pc-on-secondary-container)]"
                      : "text-[var(--pc-on-surface-variant)] hover:bg-[var(--pc-surface-low)]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* Floor Switcher Pills + Duplicate / Delete Floor Controls */}
          <div className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-1 shadow-xs">
            {compiledBuilding.floors.length > 1 && (
              <button
                type="button"
                aria-pressed={activeFloorId === "all"}
                onClick={() => {
                  onSelectFloor("all");
                  resetView();
                }}
                className={`rounded-full px-2.5 py-1 text-xs font-semibold transition-colors ${
                  activeFloorId === "all"
                    ? "bg-[#1d4ed8] text-white"
                    : "text-[var(--pc-on-surface-variant)] hover:bg-[var(--pc-surface-low)]"
                }`}
              >
                All ({compiledBuilding.floors.length})
              </button>
            )}
            {compiledBuilding.floors.map((f, idx) => {
              const active = activeFloorId === f.floorId;
              return (
                <button
                  key={f.floorId}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    onSelectFloor(f.floorId);
                    resetView();
                  }}
                  className={`rounded-full px-2.5 py-1 font-mono-tabular text-xs font-semibold transition-colors ${
                    active
                      ? "bg-[#1d4ed8] text-white"
                      : "text-[var(--pc-on-surface-variant)] hover:bg-[var(--pc-surface-low)]"
                  }`}
                >
                  {idx + 1}F
                </button>
              );
            })}
            {singleFloorActive && (
              <>
                <span className="mx-0.5 h-3.5 w-px bg-[var(--pc-outline-variant)]" aria-hidden="true" />
                <button
                  type="button"
                  title="Duplicate this floor"
                  onClick={() => onDuplicateFloor(singleFloorActive.floorId)}
                  className="rounded-full px-2 py-1 text-[11px] font-semibold text-[var(--pc-on-surface-variant)] hover:bg-[var(--pc-surface-low)]"
                >
                  + Copy
                </button>
                {compiledBuilding.floors.length > 1 && (
                  <button
                    type="button"
                    title="Delete this floor"
                    aria-label="Delete floor"
                    onClick={() => onDeleteFloor(singleFloorActive.floorId)}
                    className="rounded-full px-2 py-1 text-[11px] font-semibold text-[#dc2626] hover:bg-[var(--pc-surface-low)]"
                  >
                    Delete
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onCycleMode && (
            <button
              type="button"
              onClick={onCycleMode}
              className="inline-flex items-center rounded-full border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-3 py-1.5 text-xs font-semibold text-[var(--pc-on-surface)] shadow-xs sm:hidden"
            >
              {isCad ? "CAD" : "Studio"}
            </button>
          )}
          <button
            type="button"
            onClick={onToggleUnit}
            aria-label="Toggle measurement units"
            className="inline-flex items-center rounded-full border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-3 py-1.5 font-mono-tabular text-xs font-semibold text-[var(--pc-on-surface)] shadow-xs hover:bg-[var(--pc-surface-low)]"
          >
            {unitSystem === "m" ? "Metric (m)" : "Imperial (ft)"}
          </button>
          <div className="hidden items-center gap-2 rounded-full border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-3 py-1.5 shadow-xs xl:inline-flex">
            <span className="font-mono-tabular text-[11px] font-medium text-[var(--pc-on-surface-variant)]">
              N ↑ · Click any room to inspect
            </span>
          </div>
        </div>
      </div>

      {/* Center Architectural Floorplan Sheet */}
      <div className="my-2 flex min-h-0 flex-1 items-center justify-center">
        <div
          className="h-full w-full overflow-hidden rounded-lg border shadow-xs"
          style={{
            backgroundColor: palette.stageBg,
            borderColor: palette.stageBorder,
          }}
        >
          <svg
            ref={svgRef}
            viewBox={viewBox}
            onWheel={handleWheel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            role="img"
            aria-label={`${compiledBuilding.title} interactive architectural floorplan`}
            className="h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
            style={{ fontFamily: "var(--font-fira-code), ui-monospace, monospace" }}
          >
            <defs>
              <pattern id="pc-grid-minor" width="0.5" height="0.5" patternUnits="userSpaceOnUse">
                <path
                  d="M 0.5 0 L 0 0 0 0.5"
                  fill="none"
                  stroke={palette.gridMinor}
                  strokeWidth={0.012}
                />
              </pattern>
              <pattern id="pc-grid-major" width="2" height="2" patternUnits="userSpaceOnUse">
                <rect width="2" height="2" fill="url(#pc-grid-minor)" />
                <path
                  d="M 2 0 L 0 0 0 2"
                  fill="none"
                  stroke={palette.gridMajor}
                  strokeWidth={0.02}
                />
              </pattern>
            </defs>

            <rect x={-40} y={-40} width={160} height={120} fill="url(#pc-grid-major)" />

            {/* Master Sheet Header when showing multiple floors */}
            {visibleFloors.length > 1 && (
              <g textAnchor="middle" dominantBaseline="central">
                <text
                  x={(bounds.minX + 2.4 + bounds.maxX - 1.2) / 2}
                  y={-(bounds.maxY - 0.35)}
                  fontSize={0.34}
                  fontWeight={700}
                  fill={palette.labelTitle}
                >
                  {`${compiledBuilding.title.toUpperCase()} — ${compiledBuilding.floors.length} FLOORS (${formatArea(compiledBuilding.totalAreaSqm, unitSystem)})`}
                </text>
              </g>
            )}

            {visibleFloors.map((entry) => {
              const { compiled, offsetX, floorId, levelName, rooms } = entry;
              return (
                <g key={floorId} transform={`translate(${offsetX}, 0)`}>
                  {/* Y-up CAD Geometry */}
                  <g transform="scale(1, -1)">
                    {/* Clickable Room Zones */}
                    {rooms.map((room) => {
                      const isSel =
                        selectedRoom?.floorId === floorId &&
                        selectedRoom?.room.id === room.id;
                      return (
                        <rect
                          key={room.id}
                          data-room-zone="true"
                          x={room.x}
                          y={room.y}
                          width={room.width}
                          height={room.height}
                          fill={isSel ? palette.roomSelectedFill : palette.roomFill}
                          stroke={isSel ? palette.roomSelectedStroke : "transparent"}
                          strokeWidth={isSel ? 0.05 : 0}
                          className="cursor-pointer transition-colors"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectRoom({ floorId, levelName, room });
                          }}
                        />
                      );
                    })}

                    {/* Structural Grid */}
                    {layers.structure &&
                      compiled.gridLines.map((g) => (
                        <g key={`grid-${g.axis}-${g.label}`}>
                          <line
                            x1={g.line.x1}
                            y1={g.line.y1}
                            x2={g.line.x2}
                            y2={g.line.y2}
                            stroke={palette.structGrid}
                            strokeWidth={0.016}
                            strokeDasharray="0.18 0.08 0.04 0.08"
                          />
                          <circle
                            cx={g.bubble.cx}
                            cy={g.bubble.cy}
                            r={g.bubble.r}
                            fill={palette.stageBg}
                            stroke={palette.bubble}
                            strokeWidth={0.024}
                          />
                        </g>
                      ))}

                    {/* Structural Slabs */}
                    {layers.structure &&
                      compiled.slabs.map((slab) => (
                        <polygon
                          key={slab.id}
                          points={slab.points.map(([x, y]) => `${x},${y}`).join(" ")}
                          fill={isCad ? "rgba(56, 189, 248, 0.04)" : "rgba(148, 163, 184, 0.06)"}
                          stroke={palette.structGrid}
                          strokeWidth={0.014}
                          strokeDasharray="0.12 0.06"
                          pointerEvents="none"
                        />
                      ))}

                    {/* Tie Beams (solid double lines) */}
                    {layers.structure &&
                      compiled.beams.map((beam) => (
                        <g
                          key={beam.id}
                          stroke={palette.beam}
                          strokeWidth={0.016}
                        >
                          <line x1={beam.line1.x1} y1={beam.line1.y1} x2={beam.line1.x2} y2={beam.line1.y2} />
                          <line x1={beam.line2.x1} y1={beam.line2.y1} x2={beam.line2.x2} y2={beam.line2.y2} />
                        </g>
                      ))}

                    {/* Furniture (A-FURN), Plumbing (A-PLMB), & Stairs (A-STAIR under Structure) */}
                    {compiled.fixtures
                      .filter((fx) =>
                        fx.layer === "A-STAIR" ? layers.structure : layers.furniture
                      )
                      .map((fx) => {
                        const stroke =
                          fx.layer === "A-STAIR"
                            ? palette.stair
                            : fx.layer === "A-PLMB"
                              ? palette.plmb
                              : palette.furn;
                        return (
                          <g key={fx.id} stroke={stroke} strokeWidth={0.018} fill="none" pointerEvents="none">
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
                        );
                      })}

                    {/* Walls & Diagonal Cut Slashes */}
                    {compiled.wallPolygons.map((poly, idx) => (
                      <polygon
                        key={`${poly.wallId}-${idx}`}
                        points={poly.points.map(([x, y]) => `${x},${y}`).join(" ")}
                        fill={palette.wallFill}
                        stroke={palette.wallStroke}
                        strokeWidth={0.03}
                        strokeLinejoin="miter"
                        pointerEvents="none"
                      />
                    ))}
                    <g stroke={palette.wallHatch} strokeWidth={0.012} pointerEvents="none">
                      {compiled.wallHatches.map((h, idx) => (
                        <line key={`wh-${idx}`} x1={h.x1} y1={h.y1} x2={h.x2} y2={h.y2} />
                      ))}
                    </g>

                    {/* Structural Columns */}
                    {layers.structure &&
                      compiled.columns.map((col) => (
                        <g key={col.id} pointerEvents="none">
                          <polygon
                            points={col.points.map(([x, y]) => `${x},${y}`).join(" ")}
                            fill={palette.colFill}
                            stroke={palette.col}
                            strokeWidth={0.026}
                          />
                          <line x1={col.diag1.x1} y1={col.diag1.y1} x2={col.diag1.x2} y2={col.diag1.y2} stroke={palette.col} strokeWidth={0.016} />
                          <line x1={col.diag2.x1} y1={col.diag2.y1} x2={col.diag2.x2} y2={col.diag2.y2} stroke={palette.col} strokeWidth={0.016} />
                        </g>
                      ))}

                    {/* Windows */}
                    {compiled.windows.map((win) => (
                      <g key={win.openingId} stroke={palette.glaz} strokeWidth={0.024} pointerEvents="none">
                        {win.lines.map((seg, i) => (
                          <line key={i} x1={seg.x1} y1={seg.y1} x2={seg.x2} y2={seg.y2} />
                        ))}
                      </g>
                    ))}

                    {/* Doors */}
                    {compiled.doors.map((door) => {
                      const { startPoint, endPoint, r } = door.arc;
                      const arcPath = `M ${startPoint[0]} ${startPoint[1]} A ${r} ${r} 0 0 1 ${endPoint[0]} ${endPoint[1]}`;
                      return (
                        <g key={door.openingId} stroke={palette.door} strokeWidth={0.022} pointerEvents="none">
                          <polygon points={door.leaf.map(([x, y]) => `${x},${y}`).join(" ")} fill="none" />
                          <path d={arcPath} fill="none" strokeDasharray="0.08 0.05" />
                        </g>
                      );
                    })}

                    {/* Dimensions */}
                    {layers.dimensions &&
                      compiled.dimensions.map((dim, idx) => {
                        if (dim.orientation === "horizontal") {
                          const yDim = dim.offsetPoint[1];
                          const extDir = yDim < dim.p1[1] ? -1 : 1;
                          return (
                            <g key={`dim-${idx}`} stroke={palette.dim} strokeWidth={0.018}>
                              <line x1={dim.p1[0]} y1={dim.p1[1] + extDir * 0.1} x2={dim.p1[0]} y2={yDim + extDir * 0.14} />
                              <line x1={dim.p2[0]} y1={dim.p2[1] + extDir * 0.1} x2={dim.p2[0]} y2={yDim + extDir * 0.14} />
                              <line x1={dim.p1[0]} y1={yDim} x2={dim.p2[0]} y2={yDim} />
                              <line x1={dim.p1[0] - 0.07} y1={yDim - 0.07} x2={dim.p1[0] + 0.07} y2={yDim + 0.07} />
                              <line x1={dim.p2[0] - 0.07} y1={yDim - 0.07} x2={dim.p2[0] + 0.07} y2={yDim + 0.07} />
                            </g>
                          );
                        }
                        const xDim = dim.offsetPoint[0];
                        const extDir = xDim < dim.p1[0] ? -1 : 1;
                        return (
                          <g key={`dim-${idx}`} stroke={palette.dim} strokeWidth={0.018}>
                            <line x1={dim.p1[0] + extDir * 0.1} y1={dim.p1[1]} x2={xDim + extDir * 0.14} y2={dim.p1[1]} />
                            <line x1={dim.p2[0] + extDir * 0.1} y1={dim.p2[1]} x2={xDim + extDir * 0.14} y2={dim.p2[1]} />
                            <line x1={xDim} y1={dim.p1[1]} x2={xDim} y2={dim.p2[1]} />
                            <line x1={xDim - 0.07} y1={dim.p1[1] - 0.07} x2={xDim + 0.07} y2={dim.p1[1] + 0.07} />
                            <line x1={xDim - 0.07} y1={dim.p2[1] - 0.07} x2={xDim + 0.07} y2={dim.p2[1] + 0.07} />
                          </g>
                        );
                      })}
                  </g>

                  {/* Grid Bubble Text */}
                  {layers.structure &&
                    compiled.gridLines.map((g) => (
                      <text
                        key={`grid-lbl-${g.axis}-${g.label}`}
                        x={g.bubble.cx}
                        y={-g.bubble.cy}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={0.21}
                        fontWeight={700}
                        fill={palette.bubble}
                        pointerEvents="none"
                      >
                        {g.label}
                      </text>
                    ))}

                  {/* Slab Labels */}
                  {layers.structure &&
                    compiled.slabs.map((slab) => (
                      <text
                        key={`${slab.id}-lbl`}
                        x={slab.cx}
                        y={-slab.cy}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={0.14}
                        fontWeight={600}
                        fill={palette.structGrid}
                        pointerEvents="none"
                      >
                        {slab.label}
                      </text>
                    ))}

                  {/* Stair (Structure) & Fixture (Furniture) Labels */}
                  {compiled.fixtures
                    .filter((fx) =>
                      fx.layer === "A-STAIR" ? layers.structure : layers.furniture
                    )
                    .flatMap((fx) =>
                      fx.labels.map((lbl, i) => (
                        <text
                          key={`${fx.id}-lbl-${i}`}
                          x={lbl.cx}
                          y={-lbl.cy}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize={lbl.size ?? 0.12}
                          fontWeight={700}
                          fill={fx.layer === "A-STAIR" ? palette.stair : palette.furn}
                          pointerEvents="none"
                        >
                          {lbl.text}
                        </text>
                      ))
                    )}

                  {/* Room Labels with subtle halo for legibility over fixtures */}
                  {layers.labels &&
                    rooms.map((room) => {
                      const cx = room.x + room.width / 2;
                      const cy = room.y + room.height / 2;
                      const area = room.width * room.height;
                      const sizeText =
                        room.width < 2.3
                          ? `${formatLen(room.width, unitSystem)} × ${formatLen(room.height, unitSystem)}`
                          : `${formatLen(room.width, unitSystem)} × ${formatLen(room.height, unitSystem)} (${formatArea(area, unitSystem)})`;
                      const isSel =
                        selectedRoom?.floorId === floorId &&
                        selectedRoom?.room.id === room.id;
                      return (
                        <g key={room.id} textAnchor="middle" dominantBaseline="central" pointerEvents="none">
                          <text
                            x={cx}
                            y={-(cy + 0.14)}
                            fontSize={0.21}
                            fontWeight={700}
                            fill={isSel ? palette.roomSelectedStroke : palette.labelTitle}
                            stroke={palette.stageBg}
                            strokeWidth={0.08}
                            paintOrder="stroke"
                          >
                            {room.name}
                          </text>
                          <text
                            x={cx}
                            y={-(cy - 0.14)}
                            fontSize={0.125}
                            fill={isSel ? palette.roomSelectedStroke : palette.labelSub}
                            stroke={palette.stageBg}
                            strokeWidth={0.06}
                            paintOrder="stroke"
                          >
                            {sizeText}
                          </text>
                        </g>
                      );
                    })}

                  {/* Per-Floor Footer */}
                  {layers.labels && (
                    <g textAnchor="middle" dominantBaseline="central" pointerEvents="none">
                      <text
                        x={compiled.width / 2}
                        y={1.38}
                        fontSize={0.24}
                        fontWeight={700}
                        fill={palette.labelTitle}
                      >
                        {levelName.toUpperCase()}
                      </text>
                      <text
                        x={compiled.width / 2}
                        y={1.68}
                        fontSize={0.14}
                        fill={palette.labelSub}
                      >
                        {`${formatLen(compiled.width, unitSystem)} × ${formatLen(compiled.height, unitSystem)} (${formatArea(compiled.areaSqm, unitSystem)}) | ${compiled.columns.length} COLS`}
                      </text>
                    </g>
                  )}

                  {/* Dimension Text */}
                  {layers.dimensions &&
                    compiled.dimensions.map((dim, idx) => {
                      const span = Math.hypot(dim.p2[0] - dim.p1[0], dim.p2[1] - dim.p1[1]);
                      const labelText = formatLen(span, unitSystem);
                      return dim.orientation === "horizontal" ? (
                        <text
                          key={`dim-txt-${idx}`}
                          x={(dim.p1[0] + dim.p2[0]) / 2}
                          y={-(dim.offsetPoint[1] + 0.17)}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize={0.16}
                          fontWeight={600}
                          fill={palette.dim}
                          pointerEvents="none"
                        >
                          {labelText}
                        </text>
                      ) : (
                        <text
                          key={`dim-txt-${idx}`}
                          x={dim.offsetPoint[0] - 0.18}
                          y={-((dim.p1[1] + dim.p2[1]) / 2)}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize={0.16}
                          fontWeight={600}
                          fill={palette.dim}
                          transform={`rotate(-90 ${dim.offsetPoint[0] - 0.18} ${-((dim.p1[1] + dim.p2[1]) / 2)})`}
                          pointerEvents="none"
                        >
                          {labelText}
                        </text>
                      );
                    })}
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Bottom Row: Selected Room Inspector Card + Floating Zoom Dock */}
      <div className="z-10 flex flex-wrap items-end justify-between gap-2">
        <article className="flex w-full items-center justify-between gap-3 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-3 shadow-xs sm:w-[420px]">
          {selectedRoom ? (
            isRenaming ? (
              <form onSubmit={submitRename} className="flex w-full items-center gap-2">
                <label htmlFor="room-rename-input" className="sr-only">
                  Room name
                </label>
                <input
                  id="room-rename-input"
                  type="text"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  autoFocus
                  className="min-w-0 flex-1 rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-2.5 py-1 text-xs font-semibold text-[var(--pc-on-surface)] focus:outline-2 focus:outline-[var(--pc-primary)]"
                />
                <button
                  type="submit"
                  className="rounded bg-[#1d4ed8] px-2.5 py-1 text-xs font-semibold text-white"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setIsRenaming(false)}
                  className="rounded border border-[var(--pc-outline-variant)] px-2 py-1 text-xs font-semibold text-[var(--pc-on-surface-variant)]"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display truncate text-sm font-semibold text-[var(--pc-on-surface)]">
                      {selectedRoom.room.name}
                    </h3>
                    <span className="font-mono-tabular shrink-0 text-xs font-medium text-[var(--pc-primary)]">
                      {formatArea(selectedRoom.room.width * selectedRoom.room.height, unitSystem)}
                    </span>
                  </div>
                  <p className="font-mono-tabular truncate text-xs text-[var(--pc-on-surface-variant)]">
                    {formatLen(selectedRoom.room.width, unitSystem)} × {formatLen(selectedRoom.room.height, unitSystem)} · {selectedRoom.levelName}
                  </p>
                  {selectedRoom.room.notes && (
                    <p className="truncate text-xs text-[var(--pc-on-surface-variant)]">
                      {selectedRoom.room.notes}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsRenaming(true)}
                    className="rounded-md border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2 py-1.5 text-xs font-semibold text-[var(--pc-on-surface)] hover:bg-[var(--pc-surface-low)]"
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditRoomInChat(selectedRoom)}
                    className="rounded-md border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-2.5 py-1.5 text-xs font-semibold text-[var(--pc-primary)] hover:bg-[var(--pc-secondary-container)]"
                  >
                    Edit in chat
                  </button>
                </div>
              </>
            )
          ) : (
            <div className="min-w-0">
              <p className="font-display text-xs font-semibold text-[var(--pc-on-surface)]">
                Room Inspector
              </p>
              <p className="text-xs text-[var(--pc-on-surface-variant)]">
                Click any room on the floorplan to inspect dimensions, rename, or edit in chat.
              </p>
            </div>
          )}
        </article>

        {/* Floating Zoom Dock */}
        <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-1 shadow-xs">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.45, Number((z * 0.85).toFixed(2))))}
            aria-label="Zoom out"
            className="inline-flex h-7 w-7 items-center justify-center rounded text-sm hover:bg-[var(--pc-surface-low)]"
          >
            −
          </button>
          <span className="font-mono-tabular min-w-12 text-center text-xs font-medium text-[var(--pc-on-surface)]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(5, Number((z * 1.18).toFixed(2))))}
            aria-label="Zoom in"
            className="inline-flex h-7 w-7 items-center justify-center rounded text-sm hover:bg-[var(--pc-surface-low)]"
          >
            +
          </button>
          <div className="mx-0.5 h-4 w-px bg-[var(--pc-outline-variant)]" aria-hidden="true" />
          <button
            type="button"
            onClick={resetView}
            className="rounded px-2 py-1 text-xs font-semibold hover:bg-[var(--pc-surface-low)]"
          >
            Fit
          </button>
        </div>
      </div>
    </div>
  );
}
