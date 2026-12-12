"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FloorplanCanvas,
  formatArea,
  type SelectedRoomInfo,
  type UnitSystem,
  type WorkspaceMode,
} from "@/components/FloorplanCanvas";
import { compileBuildingPlan } from "@/lib/floorplan/geometry";
import type { BuildingPlan } from "@/lib/floorplan/schema";
import {
  cacheDxfForBuilding,
  createBlankProject,
  loadProjectStore,
  PRESET_PROMPTS,
  saveProjectStore,
  type StoredChatMessage,
  type StudioProject,
} from "@/lib/projects";

const MAX_HISTORY = 25;

const FOLLOWUP_CHIPS = [
  "Add a 2nd floor with 3 bedrooms",
  "Surprise me with furniture",
  "Add structural columns",
  "Rename Bedroom 2 to Study",
];

function MiniFloorplanThumb({ plan }: { plan: BuildingPlan }) {
  const compiled = useMemo(() => compileBuildingPlan(plan), [plan]);
  const pad = 0.8;
  const minX = -pad;
  const maxX = Math.max(1, ...compiled.floors.map((f) => f.offsetX + f.compiled.width)) + pad;
  const maxY = Math.max(1, ...compiled.floors.map((f) => f.compiled.height)) + pad;
  const viewBox = `${minX} ${-maxY} ${maxX - minX} ${maxY + pad}`;

  return (
    <div className="canvas-dot-grid rounded border border-[var(--pc-outline-variant)] p-2 lg:hidden">
      <svg
        viewBox={viewBox}
        className="h-auto max-h-40 w-full"
        role="img"
        aria-label={`${plan.title} thumbnail preview`}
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

interface FloorplanStudioProps {
  initialPreset?: string;
  initialPrompt?: string;
}

export function FloorplanStudio({
  initialPreset,
  initialPrompt,
}: FloorplanStudioProps = {}) {
  const router = useRouter();

  const [projects, setProjects] = useState<StudioProject[]>(() => [
    createBlankProject("Untitled Floorplan"),
  ]);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => projects[0].id);
  const [history, setHistory] = useState<Array<BuildingPlan | null>>([null]);
  const [historyIndex, setHistoryIndex] = useState(0);

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("cad");
  const [unitSystem, setUnitSystem] = useState<UnitSystem>("m");
  const [mobileTab, setMobileTab] = useState<"chat" | "canvas">("chat");
  const [activeFloorId, setActiveFloorId] = useState<string>("all");
  const [selectedRoom, setSelectedRoom] = useState<SelectedRoomInfo | null>(null);
  const [showProjectsMenu, setShowProjectsMenu] = useState(false);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const projectsMenuRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const didHydrateRef = useRef(false);
  const pendingAutoPromptRef = useRef("");
  const didAutoRunRef = useRef(false);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId]
  );

  const building = activeProject?.building ?? null;
  const messages = useMemo(
    () => activeProject?.messages ?? [],
    [activeProject?.messages]
  );

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;

  const updateActiveProject = useCallback(
    (updater: (prev: StudioProject) => StudioProject) => {
      setProjects((prevList) =>
        prevList.map((p) => (p.id === activeProjectId ? updater(p) : p))
      );
    },
    [activeProjectId]
  );

  const commitBuilding = useCallback(
    (next: BuildingPlan) => {
      const cloned = structuredClone(next);
      const dxf = cacheDxfForBuilding(cloned);
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        const appended = [...sliced, cloned];
        return appended.length > MAX_HISTORY
          ? appended.slice(appended.length - MAX_HISTORY)
          : appended;
      });
      setHistoryIndex((prev) => Math.min(prev + 1, MAX_HISTORY - 1));
      updateActiveProject((p) => ({
        ...p,
        name:
          p.name === "Untitled Floorplan" || p.building === null
            ? cloned.title
            : p.name,
        updatedAt: Date.now(),
        building: cloned,
        dxfCached: dxf,
      }));
    },
    [historyIndex, updateActiveProject]
  );

  const applyHistoryBuilding = useCallback(
    (targetIdx: number) => {
      const target = history[targetIdx] ?? null;
      setHistoryIndex(targetIdx);
      updateActiveProject((p) => ({
        ...p,
        updatedAt: Date.now(),
        building: target ? structuredClone(target) : null,
        dxfCached: cacheDxfForBuilding(target),
      }));
    },
    [history, updateActiveProject]
  );

  const handleUndo = useCallback(() => {
    if (historyIndex > 0) applyHistoryBuilding(historyIndex - 1);
  }, [historyIndex, applyHistoryBuilding]);

  const handleRedo = useCallback(() => {
    if (historyIndex < history.length - 1) applyHistoryBuilding(historyIndex + 1);
  }, [historyIndex, history.length, applyHistoryBuilding]);

  // Hydrate multi-project store from localStorage on mount
  useEffect(() => {
    if (didHydrateRef.current) return;
    didHydrateRef.current = true;

    const store = loadProjectStore();
    let initialList = store.projects;
    let initialActiveId = store.activeProjectId;

    const landingPreset = PRESET_PROMPTS.find((p) => p.id === initialPreset);
    const pendingPrompt =
      initialPrompt?.trim() || landingPreset?.prompt || "";

    if (pendingPrompt) {
      const fresh = createBlankProject(
        landingPreset?.title ?? "Custom Floorplan"
      );
      initialList = [fresh, ...initialList];
      initialActiveId = fresh.id;
      pendingAutoPromptRef.current = pendingPrompt;
      window.history.replaceState(null, "", "/studio");
    }

    const active =
      initialList.find((p) => p.id === initialActiveId) ?? initialList[0];

    setProjects(initialList);
    setActiveProjectId(active.id);
    setHistory([active.building]);
    setHistoryIndex(0);
    if (active.building?.floors[0]?.rooms[0]) {
      const f0 = active.building.floors[0];
      setSelectedRoom({
        floorId: f0.id,
        levelName: f0.levelName,
        room: f0.rooms[0],
      });
    } else {
      setSelectedRoom(null);
    }
    setHydrated(true);
  }, [initialPreset, initialPrompt]);

  // Persist multi-project store to localStorage whenever projects/active change
  useEffect(() => {
    if (!hydrated) return;
    saveProjectStore({ activeProjectId, projects });
  }, [hydrated, activeProjectId, projects]);

  // Auto-scroll chat thread on new messages or drafting state
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, isSending]);

  // Close Projects popover on outside click or Escape
  useEffect(() => {
    if (!showProjectsMenu) return;
    function onPointerDown(e: PointerEvent) {
      if (
        projectsMenuRef.current &&
        !projectsMenuRef.current.contains(e.target as Node)
      ) {
        setShowProjectsMenu(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setShowProjectsMenu(false);
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [showProjectsMenu]);

  // Ctrl+Z / Ctrl+Shift+Z Undo/Redo shortcuts when not typing in inputs
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "TEXTAREA" ||
          target.tagName === "INPUT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleUndo, handleRedo]);

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || isSending) return;

      const userMsg: StoredChatMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        text: trimmed,
      };
      updateActiveProject((p) => ({
        ...p,
        updatedAt: Date.now(),
        messages: [...p.messages, userMsg],
      }));
      setInput("");
      setIsSending(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            message: trimmed,
            building,
            activeFloorId,
          }),
        });
        const data = (await res.json()) as {
          reply?: string;
          building?: BuildingPlan;
          action?: string;
          mode?: "openai" | "local";
          error?: string;
        };

        if (!res.ok || !data.building) {
          updateActiveProject((p) => ({
            ...p,
            updatedAt: Date.now(),
            messages: [
              ...p.messages,
              {
                id: `a-${Date.now()}`,
                role: "assistant",
                text: data.error ?? "Unable to update floorplan.",
              },
            ],
          }));
          return;
        }

        commitBuilding(data.building);
        if (data.action === "add_floor" || building === null) {
          setActiveFloorId("all");
        }
        const f0 = data.building.floors[0];
        if (!selectedRoom && f0?.rooms[0]) {
          setSelectedRoom({
            floorId: f0.id,
            levelName: f0.levelName,
            room: f0.rooms[0],
          });
        }
        updateActiveProject((p) => ({
          ...p,
          updatedAt: Date.now(),
          messages: [
            ...p.messages,
            {
              id: `a-${Date.now()}`,
              role: "assistant",
              text: data.reply ?? "Built floorplan.",
              mode: data.mode,
              snapshot: data.building,
            },
          ],
        }));
      } catch (err) {
        const isAbort = err instanceof Error && err.name === "AbortError";
        updateActiveProject((p) => ({
          ...p,
          updatedAt: Date.now(),
          messages: [
            ...p.messages,
            {
              id: `a-${Date.now()}`,
              role: "assistant",
              text: isAbort
                ? "Generation stopped."
                : "Network error while contacting /api/chat.",
            },
          ],
        }));
      } finally {
        abortRef.current = null;
        setIsSending(false);
      }
    },
    [
      isSending,
      updateActiveProject,
      building,
      activeFloorId,
      commitBuilding,
      selectedRoom,
    ]
  );

  // Auto-build once if launched from Landing Page with ?prompt= or ?preset=
  useEffect(() => {
    if (!hydrated || didAutoRunRef.current) return;
    const pendingPrompt = pendingAutoPromptRef.current;
    if (pendingPrompt && activeProject?.building === null && activeProject.messages.length === 0) {
      pendingAutoPromptRef.current = "";
      didAutoRunRef.current = true;
      void sendMessage(pendingPrompt);
    }
  }, [hydrated, activeProject, sendMessage]);

  const totalAreaSqm = building
    ? building.floors.reduce((sum, f) => sum + f.width * f.height, 0)
    : 0;

  function switchProject(targetId: string) {
    const target = projects.find((p) => p.id === targetId);
    if (!target) return;
    setActiveProjectId(target.id);
    setHistory([target.building]);
    setHistoryIndex(0);
    setActiveFloorId("all");
    const f0 = target.building?.floors[0];
    setSelectedRoom(
      f0?.rooms[0]
        ? { floorId: f0.id, levelName: f0.levelName, room: f0.rooms[0] }
        : null
    );
    setShowProjectsMenu(false);
  }

  function handleNewBlankProject() {
    const blank = createBlankProject(`Project ${projects.length + 1}`);
    setProjects((prev) => [blank, ...prev]);
    setActiveProjectId(blank.id);
    setHistory([null]);
    setHistoryIndex(0);
    setActiveFloorId("all");
    setSelectedRoom(null);
    setShowProjectsMenu(false);
  }

  function handleDeleteProject(targetId: string) {
    if (projects.length <= 1) {
      const blank = createBlankProject("Untitled Floorplan");
      setProjects([blank]);
      setActiveProjectId(blank.id);
      setHistory([null]);
      setHistoryIndex(0);
      setSelectedRoom(null);
      setShowProjectsMenu(false);
      return;
    }
    const remaining = projects.filter((p) => p.id !== targetId);
    setProjects(remaining);
    if (activeProjectId === targetId) {
      const nextProj = remaining[0];
      setActiveProjectId(nextProj.id);
      setHistory([nextProj.building]);
      setHistoryIndex(0);
      setActiveFloorId("all");
      const f0 = nextProj.building?.floors[0];
      setSelectedRoom(
        f0?.rooms[0]
          ? { floorId: f0.id, levelName: f0.levelName, room: f0.rooms[0] }
          : null
      );
    }
  }

  function handleRenameRoom(floorId: string, roomId: string, newName: string) {
    if (!building) return;
    const upper = newName.trim().toUpperCase();
    if (!upper) return;
    const next: BuildingPlan = {
      ...building,
      floors: building.floors.map((f) =>
        f.id === floorId
          ? {
              ...f,
              rooms: f.rooms.map((r) => (r.id === roomId ? { ...r, name: upper } : r)),
            }
          : f
      ),
    };
    commitBuilding(next);
    setSelectedRoom((prev) =>
      prev && prev.floorId === floorId && prev.room.id === roomId
        ? { ...prev, room: { ...prev.room, name: upper } }
        : prev
    );
  }

  function handleDuplicateFloor(floorId: string) {
    if (!building) return;
    const source = building.floors.find((f) => f.id === floorId);
    if (!source) return;
    const nextNum = building.floors.length + 1;
    const copy = structuredClone(source);
    copy.id = `floor-${Date.now().toString(36)}`;
    copy.levelName = `FLOOR ${nextNum} PLAN`;
    copy.elevation = (nextNum - 1) * 3.0;
    commitBuilding({ ...building, floors: [...building.floors, copy] });
    setActiveFloorId("all");
  }

  function handleDeleteFloor(floorId: string) {
    if (!building || building.floors.length <= 1) return;
    const remaining = building.floors.filter((f) => f.id !== floorId);
    commitBuilding({ ...building, floors: remaining });
    setActiveFloorId("all");
    if (selectedRoom?.floorId === floorId) {
      const f0 = remaining[0];
      setSelectedRoom(
        f0?.rooms[0]
          ? { floorId: f0.id, levelName: f0.levelName, room: f0.rooms[0] }
          : null
      );
    }
  }

  async function handleExportDxf() {
    if (!building || isExporting) return;
    setIsExporting(true);
    try {
      const res = await fetch("/api/export-dxf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ building }),
      });
      if (!res.ok) return;

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const slug =
        building.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "floorplan";
      a.href = url;
      a.download = `${slug}.dxf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setIsExporting(false);
    }
  }

  function handleExportSvg() {
    if (!svgRef.current || !building) return;
    const serializer = new XMLSerializer();
    const raw = serializer.serializeToString(svgRef.current);
    const blob = new Blob([raw], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug =
      building.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "floorplan";
    a.href = url;
    a.download = `${slug}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function handleEditRoomInChat(info: SelectedRoomInfo) {
    setActiveFloorId(info.floorId);
    setMobileTab("chat");
    setInput(`Update ${info.room.name} on ${info.levelName}: `);
    setTimeout(() => inputRef.current?.focus(), 20);
  }

  async function handleLockStudio() {
    await fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).catch(() => null);
    router.push("/");
    router.refresh();
  }

  function handleCancelGeneration() {
    abortRef.current?.abort();
  }

  function handleFormSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void sendMessage(input);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      formRef.current?.requestSubmit();
    }
  }

  return (
    <div className="flex h-dvh w-full min-w-0 flex-col overflow-hidden bg-[var(--pc-surface)] text-[var(--pc-on-surface)]">
      {/* Top Studio Header */}
      <header className="z-20 flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-3 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <Link
            href="/"
            title="Back to PlanCraft home"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1d4ed8] font-display text-xs font-bold text-white transition-transform hover:scale-105"
          >
            PC
          </Link>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
              <Link
                href="/"
                className="font-display text-sm font-semibold whitespace-nowrap hover:underline"
              >
                PlanCraft
              </Link>
              <span className="hidden text-[var(--pc-outline-variant)] sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="hidden truncate text-sm font-semibold sm:block">
                {activeProject?.name ?? "Untitled Floorplan"}
              </h1>
            </div>
            <p className="font-mono-tabular truncate text-[11px] text-[var(--pc-on-surface-variant)] sm:hidden">
              {activeProject?.name} · {building ? formatArea(totalAreaSqm, unitSystem) : "Blank"}
            </p>
          </div>
          <span className="font-mono-tabular hidden rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-2 py-0.5 text-[11px] text-[var(--pc-on-surface-variant)] whitespace-nowrap xl:inline-flex">
            {building
              ? `${formatArea(totalAreaSqm, unitSystem)} · ${building.floors.length} Floor${building.floors.length > 1 ? "s" : ""} · 1:100`
              : "Blank Drafting Sheet"}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {/* Mobile Segmented Chat | Canvas Switcher */}
          <div
            className="inline-flex items-center rounded-full border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-0.5 text-xs lg:hidden"
            role="tablist"
            aria-label="Mobile workspace view"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === "chat"}
              onClick={() => setMobileTab("chat")}
              className={`rounded-full px-3 py-1 font-semibold transition-all duration-150 ${
                mobileTab === "chat"
                  ? "bg-[var(--pc-surface-lowest)] text-[var(--pc-on-surface)] shadow-2xs"
                  : "text-[var(--pc-on-surface-variant)]"
              }`}
            >
              Chat
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === "canvas"}
              onClick={() => setMobileTab("canvas")}
              className={`rounded-full px-3 py-1 font-semibold transition-all duration-150 ${
                mobileTab === "canvas"
                  ? "bg-[var(--pc-surface-lowest)] text-[var(--pc-on-surface)] shadow-2xs"
                  : "text-[var(--pc-on-surface-variant)]"
              }`}
            >
              Canvas
            </button>
          </div>

          {/* Undo / Redo */}
          <div className="hidden items-center gap-0.5 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-0.5 sm:inline-flex">
            <button
              type="button"
              onClick={handleUndo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
              className="rounded px-2 py-1 text-xs font-semibold transition-colors hover:bg-[var(--pc-surface-low)] disabled:opacity-40"
            >
              ↶
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={!canRedo}
              title="Redo (Ctrl+Shift+Z)"
              aria-label="Redo"
              className="rounded px-2 py-1 text-xs font-semibold transition-colors hover:bg-[var(--pc-surface-low)] disabled:opacity-40"
            >
              ↷
            </button>
          </div>

          {/* Home | Studio | CAD Switcher */}
          <div
            className="hidden items-center gap-0.5 rounded-full border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-0.5 text-xs sm:flex"
            role="group"
            aria-label="Workspace mode"
          >
            {(
              [
                ["home", "Home"],
                ["studio", "Studio"],
                ["cad", "CAD"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setWorkspaceMode(mode)}
                className={`rounded-full px-3 py-1 font-semibold transition-all duration-150 ${
                  workspaceMode === mode
                    ? "bg-[var(--pc-surface-lowest)] text-[var(--pc-on-surface)] shadow-2xs"
                    : "text-[var(--pc-on-surface-variant)] hover:text-[var(--pc-on-surface)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Projects Switcher Popover (Multi-Project LocalStorage) */}
          <div className="relative" ref={projectsMenuRef}>
            <button
              type="button"
              aria-expanded={showProjectsMenu}
              onClick={() => setShowProjectsMenu((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1.5 text-xs font-semibold transition-colors hover:bg-[var(--pc-surface-low)] sm:px-3"
            >
              <span>Projects</span>
              <span className="font-mono-tabular rounded-full bg-[var(--pc-surface-low)] px-1.5 py-0.2 text-[10px] text-[var(--pc-on-surface-variant)]">
                {projects.length}
              </span>
            </button>
            {showProjectsMenu && (
              <div className="animate-popover-enter absolute right-0 z-30 mt-1.5 w-72 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-2 shadow-lg">
                <button
                  type="button"
                  onClick={handleNewBlankProject}
                  className="mb-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#1d4ed8] px-3 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                >
                  <span>+ New Blank Project</span>
                </button>
                <Link
                  href="/projects"
                  onClick={() => setShowProjectsMenu(false)}
                  className="mb-2 flex w-full items-center justify-between rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-3 py-1.5 text-xs font-semibold text-[var(--pc-on-surface)] transition-colors hover:border-[var(--pc-primary)]"
                >
                  <span>Open Projects Explorer</span>
                  <span aria-hidden="true">→</span>
                </Link>

                <div className="max-h-60 space-y-1 overflow-y-auto">
                  {projects.map((proj) => {
                    const isActive = proj.id === activeProjectId;
                    const area = proj.building
                      ? proj.building.floors.reduce(
                          (s, f) => s + f.width * f.height,
                          0
                        )
                      : 0;
                    return (
                      <div
                        key={proj.id}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                          isActive
                            ? "border-[var(--pc-primary)] bg-[var(--pc-secondary-container)] text-[var(--pc-on-secondary-container)]"
                            : "border-transparent hover:bg-[var(--pc-surface-low)]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => switchProject(proj.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate font-semibold">{proj.name}</p>
                          <p className="font-mono-tabular text-[10px] opacity-80">
                            {proj.building
                              ? `${formatArea(area, unitSystem)} · ${proj.building.floors.length}F`
                              : "Blank sheet"}{" "}
                            · {proj.messages.length} msgs
                          </p>
                        </button>
                        <button
                          type="button"
                          title="Delete project"
                          aria-label={`Delete ${proj.name}`}
                          onClick={() => handleDeleteProject(proj.id)}
                          className="shrink-0 rounded px-1.5 py-0.5 text-xs font-bold opacity-70 hover:opacity-100"
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleExportSvg}
            disabled={!building}
            className="hidden rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-[var(--pc-surface-low)] disabled:opacity-40 md:inline-flex"
          >
            Export SVG
          </button>

          <button
            type="button"
            onClick={handleExportDxf}
            disabled={!building || isExporting}
            className="rounded-lg bg-[#1d4ed8] px-2.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-40 sm:px-3.5"
          >
            {isExporting ? "…" : "DXF"}
            <span className="hidden sm:inline">{isExporting ? "" : " Export"}</span>
          </button>

          <button
            type="button"
            onClick={handleLockStudio}
            title="Lock studio & sign out"
            className="rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1.5 text-xs font-semibold text-[var(--pc-on-surface-variant)] transition-colors hover:bg-[var(--pc-surface-low)] hover:text-[var(--pc-on-surface)]"
          >
            Lock
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 lg:grid-cols-[400px_1fr]">
        {/* AI Chat Rail */}
        <aside
          className={`${
            mobileTab === "chat" ? "flex" : "hidden"
          } min-h-0 min-w-0 flex-col justify-between border-b border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] lg:flex lg:border-r lg:border-b-0`}
        >
          <div className="flex items-center justify-between border-b border-[var(--pc-outline-variant)] px-4 py-2.5">
            <span className="text-xs font-semibold text-[var(--pc-on-surface)]">
              Floorplan Assistant
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleUndo}
                disabled={!canUndo}
                className="text-xs font-semibold text-[var(--pc-primary)] disabled:opacity-40 sm:hidden"
              >
                Undo
              </button>
              <span className="font-mono-tabular text-[11px] text-[var(--pc-on-surface-variant)]">
                Saved locally
              </span>
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {messages.length === 0 && (
              <div className="animate-surface-enter space-y-3 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-4">
                <div className="space-y-1">
                  <h2 className="font-display text-sm font-semibold">
                    Start from a preset prompt
                  </h2>
                  <p className="text-xs leading-relaxed text-[var(--pc-on-surface-variant)]">
                    Nothing is pre-drawn yet—pick a prompt below or describe your own layout so AI drafts the blueprint live.
                  </p>
                </div>
                <div className="space-y-2">
                  {PRESET_PROMPTS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={isSending}
                      onClick={() => void sendMessage(preset.prompt)}
                      className="w-full rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-2.5 text-left transition-all duration-150 hover:border-[var(--pc-primary)] hover:shadow-xs disabled:opacity-50"
                    >
                      <p className="font-display text-xs font-semibold text-[var(--pc-on-surface)]">
                        {preset.title}
                      </p>
                      <p className="font-mono-tabular text-[11px] text-[var(--pc-on-surface-variant)]">
                        {preset.summary}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => {
              if (msg.role === "user") {
                return (
                  <div key={msg.id} className="animate-surface-enter flex justify-end">
                    <div className="max-w-[88%] rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-3.5 py-2.5 text-sm leading-relaxed">
                      {msg.text}
                    </div>
                  </div>
                );
              }

              const snap = msg.snapshot;
              const allRooms = snap ? snap.floors.flatMap((f) => f.rooms) : [];
              const areaSum = snap
                ? snap.floors.reduce((acc, f) => acc + f.width * f.height, 0)
                : 0;

              return (
                <div key={msg.id} className="animate-surface-enter space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--pc-secondary-container)] text-[11px] font-bold text-[var(--pc-on-secondary-container)]">
                      AI
                    </div>
                    <div className="min-w-0 flex-1 space-y-2.5">
                      <p className="text-sm leading-relaxed text-[var(--pc-on-surface)]">
                        {msg.text}
                      </p>
                      {msg.mode && (
                        <p className="font-mono-tabular text-[10px] uppercase tracking-wider text-[var(--pc-on-surface-variant)]">
                          {msg.mode === "openai" ? "OpenAI SDK · Saved" : "Local Fallback · Saved"}
                        </p>
                      )}

                      {snap && (
                        <article className="animate-surface-enter space-y-2.5 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-3">
                          <header className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="font-display truncate text-sm font-semibold">
                                {snap.title}
                              </h3>
                              <p className="font-mono-tabular text-[11px] text-[var(--pc-on-surface-variant)]">
                                {formatArea(areaSum, unitSystem)} · {snap.floors.length} Floor{snap.floors.length > 1 ? "s" : ""} · {allRooms.length} Rooms
                              </p>
                            </div>
                            <span className="shrink-0 rounded-full bg-[var(--pc-secondary-container)] px-2 py-0.5 text-[11px] font-semibold text-[var(--pc-on-secondary-container)]">
                              Built
                            </span>
                          </header>

                          <MiniFloorplanThumb plan={snap} />

                          {allRooms.length > 0 && (
                            <div className="grid grid-cols-3 gap-1.5">
                              {allRooms.slice(0, 3).map((r) => (
                                <div
                                  key={r.id}
                                  className="rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-2"
                                >
                                  <span className="block truncate text-[10px] font-semibold text-[var(--pc-on-surface-variant)]">
                                    {r.name}
                                  </span>
                                  <span className="font-mono-tabular block text-[11px] font-medium">
                                    {formatArea(r.width * r.height, unitSystem)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                          <footer className="flex flex-wrap items-center gap-2 border-t border-[var(--pc-outline-variant)] pt-2">
                            <button
                              type="button"
                              onClick={() => setMobileTab("canvas")}
                              className="rounded bg-[#1d4ed8] px-2.5 py-1 text-xs font-semibold text-white hover:opacity-90 lg:hidden"
                            >
                              Open canvas
                            </button>
                            <button
                              type="button"
                              disabled={isSending}
                              onClick={() =>
                                void sendMessage("Add a 2nd floor with 3 bedrooms")
                              }
                              className="rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1 text-xs font-semibold text-[var(--pc-on-surface)] hover:bg-[var(--pc-surface-high)] disabled:opacity-50 lg:border-0 lg:bg-[#1d4ed8] lg:text-white lg:hover:opacity-90"
                            >
                              + Add 2nd floor
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                commitBuilding(snap);
                                setActiveFloorId("all");
                              }}
                              className="rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1 text-xs font-semibold hover:bg-[var(--pc-surface-high)]"
                            >
                              Restore
                            </button>
                          </footer>
                        </article>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {isSending && (
              <div className="animate-surface-enter flex items-center justify-between gap-2 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-3 py-2.5 text-xs">
                <span className="font-medium text-[var(--pc-on-surface-variant)]">
                  Drafting blueprint changes…
                </span>
                <button
                  type="button"
                  onClick={handleCancelGeneration}
                  className="rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1 font-semibold text-[#dc2626] hover:bg-[var(--pc-surface-high)]"
                >
                  Stop
                </button>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Sticky Bottom Prompt Composer */}
          <div className="sticky bottom-0 border-t border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-3">
            {building && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {FOLLOWUP_CHIPS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={isSending}
                    onClick={() => void sendMessage(prompt)}
                    className="rounded-full border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-2.5 py-1 text-xs font-semibold text-[var(--pc-on-surface)] transition-colors hover:border-[var(--pc-primary)] disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            )}

            <form
              ref={formRef}
              onSubmit={handleFormSubmit}
              className="space-y-2 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-3 transition-colors focus-within:border-[var(--pc-primary)]"
            >
              <label htmlFor="prompt-input" className="sr-only">
                Describe a floorplan or edit
              </label>
              <textarea
                ref={inputRef}
                id="prompt-input"
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  building
                    ? "Ask to add a 2nd floor, columns, rooms, or edits..."
                    : "Describe a floorplan to build from scratch..."
                }
                className="w-full resize-none border-0 bg-transparent p-0 text-sm text-[var(--pc-on-surface)] placeholder:text-[var(--pc-on-surface-variant)] focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="font-mono-tabular text-[11px] font-medium text-[var(--pc-on-surface-variant)]">
                  {unitSystem === "m" ? "Metric (m)" : "Imperial (ft)"} · Enter to send
                </span>
                <button
                  type="submit"
                  disabled={isSending || !input.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#1d4ed8] px-3.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  <span>{isSending ? "Drafting…" : "Generate ↑"}</span>
                </button>
              </div>
            </form>
          </div>
        </aside>

        {/* Right Canvas Area (Blank Drafting Sheet OR Live Interactive Blueprint) */}
        <main
          className={`${
            mobileTab === "canvas" ? "flex" : "hidden"
          } relative min-h-0 min-w-0 flex-1 lg:flex`}
        >
          {building ? (
            <div
              key={activeProjectId}
              className="animate-surface-enter flex h-full w-full min-w-0"
            >
              <FloorplanCanvas
                building={building}
                workspaceMode={workspaceMode}
                unitSystem={unitSystem}
                onToggleUnit={() => setUnitSystem((u) => (u === "m" ? "ft" : "m"))}
                onCycleMode={() =>
                  setWorkspaceMode((m) => (m === "cad" ? "studio" : "cad"))
                }
                activeFloorId={activeFloorId}
                onSelectFloor={setActiveFloorId}
                onDuplicateFloor={handleDuplicateFloor}
                onDeleteFloor={handleDeleteFloor}
                selectedRoom={selectedRoom}
                onSelectRoom={setSelectedRoom}
                onRenameRoom={handleRenameRoom}
                onEditRoomInChat={handleEditRoomInChat}
                svgRef={svgRef}
              />
            </div>
          ) : (
            <div
              className={`animate-surface-enter flex h-full w-full flex-col items-center justify-center p-6 ${
                workspaceMode === "cad" ? "bg-[#060e1a] text-slate-100" : "canvas-dot-grid"
              }`}
            >
              <div
                className={`w-full max-w-xl rounded-2xl border p-6 shadow-sm ${
                  workspaceMode === "cad"
                    ? "border-[#1f3352] bg-[#091526]"
                    : "border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)]"
                }`}
              >
                <span className="font-mono-tabular inline-block rounded-full bg-[var(--pc-secondary-container)] px-3 py-1 text-[11px] font-semibold text-[var(--pc-on-secondary-container)]">
                  Blank Drafting Sheet
                </span>
                <h2 className="font-display mt-3 text-xl font-semibold">
                  Let AI build your CAD floorplan
                </h2>
                <p
                  className={`mt-1 text-sm ${
                    workspaceMode === "cad"
                      ? "text-slate-300"
                      : "text-[var(--pc-on-surface-variant)]"
                  }`}
                >
                  Choose a preset prompt below or type your own requirements in chat. Your conversation and generated DXF are saved automatically in this browser.
                </p>

                <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {PRESET_PROMPTS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={isSending}
                      onClick={() => {
                        setMobileTab("chat");
                        void sendMessage(preset.prompt);
                      }}
                      className={`rounded-xl border p-3 text-left transition-all duration-150 hover:border-[#0ea5e9] disabled:opacity-50 ${
                        workspaceMode === "cad"
                          ? "border-[#1f3352] bg-[#0d1d33] hover:bg-[#132946]"
                          : "border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] hover:bg-[var(--pc-surface-lowest)]"
                      }`}
                    >
                      <p className="font-display text-xs font-semibold">
                        {preset.title}
                      </p>
                      <p
                        className={`font-mono-tabular mt-0.5 text-[11px] ${
                          workspaceMode === "cad"
                            ? "text-slate-400"
                            : "text-[var(--pc-on-surface-variant)]"
                        }`}
                      >
                        {preset.summary}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Live Drafting Scan Overlay while AI generates */}
          {isSending && (
            <div className="animate-surface-enter pointer-events-none absolute inset-x-0 top-14 z-20 mx-auto flex max-w-sm items-center justify-between gap-3 overflow-hidden rounded-full border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-4 py-2 shadow-md">
              <div className="animate-draft-scan pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-[#0ea5e9]/15 to-transparent" />
              <span className="font-mono-tabular relative text-xs font-semibold text-[var(--pc-on-surface)]">
                AI is drafting CAD geometry…
              </span>
              <button
                type="button"
                onClick={handleCancelGeneration}
                className="pointer-events-auto relative rounded-full bg-[#fef2f2] px-2.5 py-0.5 text-[11px] font-semibold text-[#dc2626]"
              >
                Stop
              </button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
