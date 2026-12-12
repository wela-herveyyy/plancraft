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
import {
  BUILDING_PRESETS,
  PRESET_2BR_BUILDING,
  PRESET_2STOREY_BUILDING,
} from "@/lib/floorplan/presets";
import { validateBuildingPlan, type BuildingPlan } from "@/lib/floorplan/schema";

interface ChatMessage {
  id: string;
  role: "assistant" | "user";
  text: string;
  mode?: "openai" | "local";
  snapshot?: BuildingPlan;
}

const STORAGE_KEY = "plancraft-studio-v1";
const MAX_HISTORY = 25;

const EXAMPLE_PROMPTS = [
  "Add a 2nd floor with 3 bedrooms",
  "Surprise me with furniture",
  "Add structural columns",
  "Rename Bedroom 2 to Study",
];

function createWelcomeMessage(): ChatMessage {
  return {
    id: "welcome",
    role: "assistant",
    text: "Drafted your architectural & structural plan with grid bubbles, RC columns, tie beams, and fixtures. Ask to add a 2nd floor, edit rooms, or export a multi-layer .dxf.",
    snapshot: structuredClone(PRESET_2BR_BUILDING),
  };
}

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
  const initialPlan = useMemo(() => {
    const found = BUILDING_PRESETS.find((p) => p.id === initialPreset);
    return structuredClone(found ? found.plan : PRESET_2BR_BUILDING);
  }, [initialPreset]);

  const [history, setHistory] = useState<BuildingPlan[]>(() => [initialPlan]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const building = history[historyIndex];

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("cad");
  const [unitSystem, setUnitSystem] = useState<UnitSystem>("m");
  const [mobileTab, setMobileTab] = useState<"chat" | "canvas">("chat");
  const [activeFloorId, setActiveFloorId] = useState<string>("all");
  const [selectedRoom, setSelectedRoom] = useState<SelectedRoomInfo | null>(() => {
    const first = initialPlan.floors[0];
    return first.rooms[0]
      ? { floorId: first.id, levelName: first.levelName, room: first.rooms[0] }
      : null;
  });
  const [showPresetMenu, setShowPresetMenu] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [createWelcomeMessage()]);
  const [input, setInput] = useState(initialPrompt ?? "");
  const [isSending, setIsSending] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const presetMenuRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;

  const commitBuilding = useCallback(
    (next: BuildingPlan) => {
      const cloned = structuredClone(next);
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        const appended = [...sliced, cloned];
        return appended.length > MAX_HISTORY
          ? appended.slice(appended.length - MAX_HISTORY)
          : appended;
      });
      setHistoryIndex((prev) => Math.min(prev + 1, MAX_HISTORY - 1));
    },
    [historyIndex]
  );

  const handleUndo = useCallback(() => {
    setHistoryIndex((i) => Math.max(0, i - 1));
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryIndex((i) => Math.min(history.length - 1, i + 1));
  }, [history.length]);

  // Hydrate workspace from localStorage after mount (unless landing preset/prompt passed)
  useEffect(() => {
    if (initialPreset || initialPrompt) {
      setHydrated(true);
      return;
    }
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          building?: unknown;
          messages?: ChatMessage[];
          workspaceMode?: WorkspaceMode;
          unitSystem?: UnitSystem;
        };
        const valid = validateBuildingPlan(parsed.building);
        if (valid.ok) {
          setHistory([valid.data]);
          setHistoryIndex(0);
          const first = valid.data.floors[0];
          setSelectedRoom(
            first?.rooms[0]
              ? { floorId: first.id, levelName: first.levelName, room: first.rooms[0] }
              : null
          );
        }
        if (Array.isArray(parsed.messages) && parsed.messages.length > 0) {
          setMessages(parsed.messages);
        }
        if (
          parsed.workspaceMode === "home" ||
          parsed.workspaceMode === "studio" ||
          parsed.workspaceMode === "cad"
        ) {
          setWorkspaceMode(parsed.workspaceMode);
        }
        if (parsed.unitSystem === "m" || parsed.unitSystem === "ft") {
          setUnitSystem(parsed.unitSystem);
        }
      }
    } catch {
      // Ignore malformed storage
    } finally {
      setHydrated(true);
    }
  }, []);

  // Persist workspace to localStorage
  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          building,
          messages: messages.slice(-20),
          workspaceMode,
          unitSystem,
        })
      );
    } catch {
      // Ignore quota errors
    }
  }, [hydrated, building, messages, workspaceMode, unitSystem]);

  // Auto-scroll chat thread on new messages or loading state
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, isSending]);

  // Close preset dropdown on outside click or Escape
  useEffect(() => {
    if (!showPresetMenu) return;
    function onPointerDown(e: PointerEvent) {
      if (presetMenuRef.current && !presetMenuRef.current.contains(e.target as Node)) {
        setShowPresetMenu(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setShowPresetMenu(false);
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [showPresetMenu]);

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

  const totalAreaSqm = building.floors.reduce(
    (sum, f) => sum + f.width * f.height,
    0
  );

  function loadPreset(presetPlan: BuildingPlan, label: string) {
    const cloned = structuredClone(presetPlan);
    commitBuilding(cloned);
    setActiveFloorId("all");
    setSelectedRoom(
      cloned.floors[0]?.rooms[0]
        ? {
            floorId: cloned.floors[0].id,
            levelName: cloned.floors[0].levelName,
            room: cloned.floors[0].rooms[0],
          }
        : null
    );
    setShowPresetMenu(false);
    setMessages((prev) => [
      ...prev,
      {
        id: `preset-${Date.now()}`,
        role: "assistant",
        text: `Loaded ${label} (${cloned.floors.length} floor${cloned.floors.length > 1 ? "s" : ""}, ${formatArea(cloned.floors.reduce((s, f) => s + f.width * f.height, 0), unitSystem)} total).`,
        snapshot: cloned,
      },
    ]);
  }

  function handleResetWorkspace() {
    const fresh = structuredClone(PRESET_2BR_BUILDING);
    setHistory([fresh]);
    setHistoryIndex(0);
    setActiveFloorId("all");
    setSelectedRoom(
      fresh.floors[0]?.rooms[0]
        ? {
            floorId: fresh.floors[0].id,
            levelName: fresh.floors[0].levelName,
            room: fresh.floors[0].rooms[0],
          }
        : null
    );
    setMessages([createWelcomeMessage()]);
    setShowPresetMenu(false);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
  }

  function handleRenameRoom(floorId: string, roomId: string, newName: string) {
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
    const source = building.floors.find((f) => f.id === floorId);
    if (!source) return;
    const nextNum = building.floors.length + 1;
    const copy = structuredClone(source);
    copy.id = `floor-${Date.now().toString(36)}`;
    copy.levelName = `FLOOR ${nextNum} PLAN`;
    copy.elevation = (nextNum - 1) * 3.0;
    const next: BuildingPlan = {
      ...building,
      floors: [...building.floors, copy],
    };
    commitBuilding(next);
    setActiveFloorId("all");
  }

  function handleDeleteFloor(floorId: string) {
    if (building.floors.length <= 1) return;
    const remaining = building.floors.filter((f) => f.id !== floorId);
    const next: BuildingPlan = { ...building, floors: remaining };
    commitBuilding(next);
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

  function handleCancelGeneration() {
    abortRef.current?.abort();
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isSending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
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
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            text: data.error ?? "Unable to update floorplan.",
          },
        ]);
        return;
      }

      commitBuilding(data.building);
      if (data.action === "add_floor") {
        setActiveFloorId("all");
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: data.reply ?? "Updated floorplan.",
          mode: data.mode,
          snapshot: data.building,
        },
      ]);
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: isAbort
            ? "Generation stopped. Your floorplan was left unchanged."
            : "Network error while contacting /api/chat.",
        },
      ]);
    } finally {
      abortRef.current = null;
      setIsSending(false);
    }
  }

  async function handleExportDxf() {
    if (isExporting) return;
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
    if (!svgRef.current) return;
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

  function handleFormSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void sendMessage(input);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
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
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1d4ed8] font-display text-xs font-bold text-white hover:opacity-90"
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
                {building.title}
              </h1>
            </div>
            <p className="font-mono-tabular truncate text-[11px] text-[var(--pc-on-surface-variant)] sm:hidden">
              {building.title} · {formatArea(totalAreaSqm, unitSystem)}
            </p>
          </div>
          <span className="font-mono-tabular hidden rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-2 py-0.5 text-[11px] text-[var(--pc-on-surface-variant)] whitespace-nowrap xl:inline-flex">
            {formatArea(totalAreaSqm, unitSystem)} · {building.floors.length} Floor{building.floors.length > 1 ? "s" : ""} · 1:100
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
              className={`rounded-full px-3 py-1 font-semibold transition-colors ${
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
              className={`rounded-full px-3 py-1 font-semibold transition-colors ${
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
              className="rounded px-2 py-1 text-xs font-semibold hover:bg-[var(--pc-surface-low)] disabled:opacity-40"
            >
              ↶
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={!canRedo}
              title="Redo (Ctrl+Shift+Z)"
              aria-label="Redo"
              className="rounded px-2 py-1 text-xs font-semibold hover:bg-[var(--pc-surface-low)] disabled:opacity-40"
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
                className={`rounded-full px-3 py-1 font-semibold transition-colors ${
                  workspaceMode === mode
                    ? "bg-[var(--pc-surface-lowest)] text-[var(--pc-on-surface)] shadow-2xs"
                    : "text-[var(--pc-on-surface-variant)] hover:text-[var(--pc-on-surface)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* New Plan Preset Dropdown */}
          <div className="relative" ref={presetMenuRef}>
            <button
              type="button"
              aria-expanded={showPresetMenu}
              onClick={() => setShowPresetMenu((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--pc-surface-low)] sm:px-3"
            >
              <span>+ New</span>
              <span className="hidden sm:inline">plan</span>
            </button>
            {showPresetMenu && (
              <div className="absolute right-0 z-30 mt-1.5 w-56 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-1 shadow-md">
                {BUILDING_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => loadPreset(preset.plan, preset.label)}
                    className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs hover:bg-[var(--pc-surface-low)]"
                  >
                    <span className="font-semibold">{preset.label}</span>
                    <span className="font-mono-tabular text-[11px] text-[var(--pc-on-surface-variant)]">
                      {preset.plan.floors.length}F
                    </span>
                  </button>
                ))}
                <div className="my-1 h-px bg-[var(--pc-outline-variant)]" />
                <button
                  type="button"
                  onClick={handleResetWorkspace}
                  className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs font-semibold text-[#dc2626] hover:bg-[var(--pc-surface-low)]"
                >
                  <span>Reset workspace</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleExportSvg}
            className="hidden rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--pc-surface-low)] md:inline-flex"
          >
            Export SVG
          </button>

          <button
            type="button"
            onClick={handleExportDxf}
            disabled={isExporting}
            className="rounded-lg bg-[#1d4ed8] px-2.5 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 sm:px-3.5"
          >
            {isExporting ? "…" : "DXF"}
            <span className="hidden sm:inline">{isExporting ? "" : " Export"}</span>
          </button>

          <button
            type="button"
            onClick={handleLockStudio}
            title="Lock studio & sign out"
            className="rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1.5 text-xs font-semibold text-[var(--pc-on-surface-variant)] hover:bg-[var(--pc-surface-low)] hover:text-[var(--pc-on-surface)]"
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
                v2.4 Spatial
              </span>
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {messages.map((msg) => {
              if (msg.role === "user") {
                return (
                  <div key={msg.id} className="flex justify-end">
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
                <div key={msg.id} className="space-y-2.5">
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
                          {msg.mode === "openai" ? "OpenAI SDK · Preserved" : "Local Fallback"}
                        </p>
                      )}

                      {snap && (
                        <article className="space-y-2.5 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-3">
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
                              On canvas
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
                            <button
                              type="button"
                              onClick={() =>
                                loadPreset(PRESET_2STOREY_BUILDING, "2-Storey House")
                              }
                              className="rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1 text-xs font-semibold hover:bg-[var(--pc-surface-high)]"
                            >
                              2-Storey preset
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
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-3 py-2.5 text-xs">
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
            <div className="mb-2 flex flex-wrap gap-1.5">
              {EXAMPLE_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={isSending}
                  onClick={() => void sendMessage(prompt)}
                  className="rounded-full border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-2.5 py-1 text-xs font-semibold text-[var(--pc-on-surface)] hover:border-[var(--pc-primary)] disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>

            <form
              ref={formRef}
              onSubmit={handleFormSubmit}
              className="space-y-2 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-3 focus-within:border-[var(--pc-primary)]"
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
                placeholder="Describe rooms, new floors, columns, or edits..."
                className="w-full resize-none border-0 bg-transparent p-0 text-sm text-[var(--pc-on-surface)] placeholder:text-[var(--pc-on-surface-variant)] focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="font-mono-tabular text-[11px] font-medium text-[var(--pc-on-surface-variant)]">
                  {unitSystem === "m" ? "Metric (m)" : "Imperial (ft)"} · Enter to send
                </span>
                <button
                  type="submit"
                  disabled={isSending || !input.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#1d4ed8] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  <span>{isSending ? "Drafting…" : "Generate ↑"}</span>
                </button>
              </div>
            </form>
          </div>
        </aside>

        {/* Interactive Blueprint Canvas */}
        <main
          className={`${
            mobileTab === "canvas" ? "flex" : "hidden"
          } min-h-0 min-w-0 flex-1 lg:flex`}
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
        </main>
      </div>
    </div>
  );
}
