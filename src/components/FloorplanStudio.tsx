"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FiArrowUp,
  FiCheck,
  FiClipboard,
  FiImage,
  FiLayers,
  FiPaperclip,
  FiSquare,
  FiX,
} from "react-icons/fi";
import {
  FloorplanCanvas,
  formatArea,
  type SelectedRoomInfo,
  type UnitSystem,
  type WorkspaceMode,
} from "@/components/FloorplanCanvas";
import { compileBuildingPlan } from "@/lib/floorplan/geometry";
import type {
  ArchitecturalSpec,
  BuildingDesignPlan,
} from "@/lib/floorplan/parametric";
import type { ChatJob } from "@/lib/chat-jobs";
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

const MAX_ATTACHMENTS = 4;

async function compressImageFile(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Read failed"));
    reader.onerror = () => reject(new Error("Read failed"));
    reader.readAsDataURL(file);
  });

  if (typeof document === "undefined") return rawDataUrl;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Decode failed"));
      el.src = rawDataUrl;
    });

    const maxDim = Math.max(img.width, img.height);
    if (maxDim <= 1024 && rawDataUrl.length <= 350_000) {
      return rawDataUrl;
    }

    const scale = maxDim > 1024 ? 1024 / maxDim : 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return rawDataUrl;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  } catch {
    return rawDataUrl;
  }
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
  const [attachments, setAttachments] = useState<string[]>([]);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [planFirst, setPlanFirst] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [activeJob, setActiveJob] = useState<ChatJob | null>(null);
  const [stepsExpanded, setStepsExpanded] = useState(true);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const projectsMenuRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sendingStartRef = useRef<number>(0);
  const handledJobsRef = useRef<Set<string>>(new Set());
  const didHydrateRef = useRef(false);
  const pendingAutoPromptRef = useRef("");
  const didAutoRunRef = useRef(false);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId]
  );

  const isGenerating = isSending || Boolean(activeProject?.activeJobId);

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
  }, [messages.length, isGenerating, activeJob?.currentStage]);

  // Live elapsed timer while a server generation job is running
  useEffect(() => {
    if (!isGenerating) {
      setElapsedMs(0);
      return;
    }
    const start = activeJob?.startedAt ?? (sendingStartRef.current || Date.now());
    setElapsedMs(Math.max(0, Date.now() - start));
    const tick = window.setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - start));
    }, 250);
    return () => window.clearInterval(tick);
  }, [isGenerating, activeJob?.startedAt]);

  // Poll active server job (survives full browser page refreshes!)
  useEffect(() => {
    const jobId = activeProject?.activeJobId;
    const targetProjectId = activeProject?.id;
    if (!hydrated || !jobId || !targetProjectId) {
      setActiveJob(null);
      return;
    }

    let cancelled = false;
    let timer: number | undefined;

    async function poll() {
      if (cancelled || !jobId || !targetProjectId) return;
      try {
        const res = await fetch(`/api/chat/jobs/${encodeURIComponent(jobId)}`, {
          cache: "no-store",
        });

        if (res.status === 404) {
          if (cancelled || handledJobsRef.current.has(jobId)) return;
          handledJobsRef.current.add(jobId);
          setActiveJob(null);
          setProjects((prev) =>
            prev.map((p) => {
              if (p.id !== targetProjectId) return p;
              const msgId = `a-${jobId}`;
              const alreadyHas = p.messages.some((m) => m.id === msgId);
              return {
                ...p,
                activeJobId: undefined,
                updatedAt: Date.now(),
                messages: alreadyHas
                  ? p.messages
                  : [
                      ...p.messages,
                      {
                        id: msgId,
                        role: "assistant" as const,
                        text: "Drafting job is no longer active on the server. Please send your request again.",
                      },
                    ],
              };
            })
          );
          return;
        }

        if (!res.ok) {
          if (!cancelled) timer = window.setTimeout(poll, 1000);
          return;
        }

        const data = (await res.json()) as { job?: ChatJob };
        const job = data.job;
        if (!job || cancelled) return;

        if (job.status === "running") {
          setActiveJob(job);
          timer = window.setTimeout(poll, 750);
          return;
        }

        if (handledJobsRef.current.has(jobId)) return;
        handledJobsRef.current.add(jobId);
        setActiveJob(null);

        if (job.status === "done" && job.result) {
          const resData = job.result;
          const nextBuilding = resData.building;
          if (nextBuilding && targetProjectId === activeProjectId) {
            commitBuilding(nextBuilding);
            if (resData.action === "add_floor" || building === null) {
              setActiveFloorId("all");
            }
            const f0 = nextBuilding.floors[0];
            if (!selectedRoom && f0?.rooms[0]) {
              setSelectedRoom({
                floorId: f0.id,
                levelName: f0.levelName,
                room: f0.rooms[0],
              });
            }
          }

          setProjects((prev) =>
            prev.map((p) => {
              if (p.id !== targetProjectId) return p;
              const msgId = `a-${job.id}`;
              const alreadyHas = p.messages.some((m) => m.id === msgId);
              const nextCloned = nextBuilding ? structuredClone(nextBuilding) : null;
              return {
                ...p,
                activeJobId: undefined,
                updatedAt: Date.now(),
                ...(nextCloned && targetProjectId !== activeProjectId
                  ? {
                      name:
                        p.name === "Untitled Floorplan" || p.building === null
                          ? nextCloned.title
                          : p.name,
                      building: nextCloned,
                      dxfCached: cacheDxfForBuilding(nextCloned),
                    }
                  : {}),
                messages: alreadyHas
                  ? p.messages
                  : [
                      ...p.messages,
                      {
                        id: msgId,
                        role: "assistant" as const,
                        text:
                          resData.reply ||
                          (nextBuilding
                            ? "Built floorplan."
                            : "Unable to update floorplan."),
                        ...(resData.plan ? { plan: resData.plan } : {}),
                        mode: resData.mode,
                        ...(nextBuilding ? { snapshot: nextBuilding } : {}),
                      },
                    ],
              };
            })
          );
          return;
        }

        setProjects((prev) =>
          prev.map((p) => {
            if (p.id !== targetProjectId) return p;
            const msgId = `a-${job.id}`;
            const alreadyHas = p.messages.some((m) => m.id === msgId);
            return {
              ...p,
              activeJobId: undefined,
              updatedAt: Date.now(),
              messages: alreadyHas
                ? p.messages
                : [
                    ...p.messages,
                    {
                      id: msgId,
                      role: "assistant" as const,
                      text:
                        job.status === "cancelled"
                          ? "Generation stopped."
                          : job.error ?? "Floorplan generation failed.",
                    },
                  ],
            };
          })
        );
      } catch {
        if (!cancelled) timer = window.setTimeout(poll, 1000);
      }
    }

    void poll();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [
    hydrated,
    activeProject?.id,
    activeProject?.activeJobId,
    activeProjectId,
    building,
    commitBuilding,
    selectedRoom,
  ]);

  // Close image preview lightbox on Escape
  useEffect(() => {
    if (!previewImage) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setPreviewImage(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewImage]);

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

  const handleAttachFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return;

    const encoded = await Promise.all(
      files.slice(0, MAX_ATTACHMENTS).map((f) => compressImageFile(f))
    );
    setAttachments((prev) => [...prev, ...encoded].slice(0, MAX_ATTACHMENTS));
  }, []);

  const sendMessage = useCallback(
    async (
      text: string,
      images: string[] = [],
      opts?: { phase?: "plan" | "build"; approvedSpec?: Partial<ArchitecturalSpec> }
    ) => {
      const trimmed =
        text.trim() ||
        (images.length > 0
          ? "Analyze the attached reference image(s) and draft a matching CAD floorplan."
          : "");
      if (!trimmed || isGenerating) return;

      const phase: "plan" | "build" =
        opts?.phase ??
        (planFirst &&
        (building === null ||
          /\b(floors?|storeys?|stories|redesign|start over|replace|new office|new house|office with|house with)\b/i.test(
            trimmed
          ))
          ? "plan"
          : "build");

      const userMsg: StoredChatMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        text: trimmed,
        ...(images.length > 0 ? { images } : {}),
      };
      updateActiveProject((p) => ({
        ...p,
        updatedAt: Date.now(),
        messages: [...p.messages, userMsg],
      }));
      setInput("");
      if (images.length > 0) setAttachments([]);
      sendingStartRef.current = Date.now();
      setIsSending(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch("/api/chat/jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            message: trimmed,
            ...(images.length > 0 ? { images } : {}),
            phase,
            ...(opts?.approvedSpec ? { approvedSpec: opts.approvedSpec } : {}),
            building,
            activeFloorId,
          }),
        });
        const data = (await res.json()) as {
          job?: ChatJob;
          error?: string;
        };

        if (!res.ok || !data.job) {
          updateActiveProject((p) => ({
            ...p,
            updatedAt: Date.now(),
            messages: [
              ...p.messages,
              {
                id: `a-${Date.now()}`,
                role: "assistant",
                text: data.error ?? "Unable to start floorplan generation.",
              },
            ],
          }));
          return;
        }

        const startedJob = data.job;
        setActiveJob(startedJob);
        setStepsExpanded(true);
        updateActiveProject((p) => ({
          ...p,
          activeJobId: startedJob.id,
          updatedAt: Date.now(),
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
                : "Network error while contacting /api/chat/jobs.",
            },
          ],
        }));
      } finally {
        abortRef.current = null;
        setIsSending(false);
      }
    },
    [isGenerating, updateActiveProject, building, activeFloorId]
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
    const jobId = activeProject?.activeJobId;
    if (jobId) {
      handledJobsRef.current.add(jobId);
      setActiveJob(null);
      updateActiveProject((p) => {
        const msgId = `a-${jobId}`;
        const alreadyHas = p.messages.some((m) => m.id === msgId);
        return {
          ...p,
          activeJobId: undefined,
          updatedAt: Date.now(),
          messages: alreadyHas
            ? p.messages
            : [
                ...p.messages,
                {
                  id: msgId,
                  role: "assistant",
                  text: "Generation stopped.",
                },
              ],
        };
      });
      void fetch(`/api/chat/jobs/${encodeURIComponent(jobId)}`, {
        method: "DELETE",
      }).catch(() => null);
    }
  }

  function handleFormSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void sendMessage(input, attachments);
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imageFiles = items
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((f): f is File => f !== null);
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleAttachFiles(imageFiles);
    }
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
                      disabled={isGenerating}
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
                    <div className="max-w-[88%] space-y-2 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-3.5 py-2.5 text-sm leading-relaxed">
                      {msg.images && msg.images.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {msg.images.map((src, idx) => (
                            <button
                              key={`${msg.id}-img-${idx}`}
                              type="button"
                              onClick={() => setPreviewImage(src)}
                              className="group relative overflow-hidden rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] focus:outline-none"
                              title="Click to enlarge"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={src}
                                alt={`Attachment ${idx + 1}`}
                                className="h-20 w-24 object-cover transition-transform duration-150 group-hover:scale-105"
                              />
                            </button>
                          ))}
                        </div>
                      )}
                      <p>{msg.text}</p>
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

                      {msg.plan && (
                        <article className="animate-surface-enter space-y-3 rounded-lg border border-[#0ea5e9]/45 bg-[var(--pc-surface-low)] p-3">
                          <header className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <FiClipboard className="h-3.5 w-3.5 shrink-0 text-[#0ea5e9]" aria-hidden="true" />
                                <h3 className="font-display truncate text-sm font-semibold">
                                  {msg.plan.title}
                                </h3>
                              </div>
                              <p className="font-mono-tabular mt-0.5 text-[11px] text-[var(--pc-on-surface-variant)]">
                                {msg.plan.spec.width.toFixed(1)}m × {msg.plan.spec.height.toFixed(1)}m · {msg.plan.floors.length} Floor{msg.plan.floors.length > 1 ? "s" : ""} · {msg.plan.totalAreaSqm} m²
                              </p>
                            </div>
                            <span className="shrink-0 rounded-full bg-[#0ea5e9]/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--pc-primary)]">
                              Plan
                            </span>
                          </header>

                          <p className="font-mono-tabular text-[11px] text-[var(--pc-on-surface-variant)]">
                            {msg.plan.structuralNote}
                          </p>

                          <div className="space-y-2">
                            {msg.plan.floors.map((fl) => (
                              <div
                                key={`${msg.id}-plan-f-${fl.floorNumber}`}
                                className="rounded-md border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-2.5 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-display flex items-center gap-1 font-semibold text-[var(--pc-on-surface)]">
                                    <FiLayers className="h-3 w-3 text-[#0ea5e9]" aria-hidden="true" />
                                    Floor {fl.floorNumber}
                                  </span>
                                  <span className="font-mono-tabular text-[10px] text-[var(--pc-on-surface-variant)]">
                                    {fl.doorsCount} doors · {fl.windowsCount} windows
                                  </span>
                                </div>
                                <p className="mt-1 text-[11px] font-medium text-[var(--pc-on-surface)]">
                                  Rooms: {fl.rooms.join(", ")}
                                </p>
                                <p className="mt-0.5 text-[11px] text-[var(--pc-on-surface-variant)]">
                                  Furniture & fixtures:{" "}
                                  {[...fl.furniture, ...fl.plumbing].join(", ") || "none"}
                                  {fl.stairNote ? ` · Stairs: ${fl.stairNote}` : ""}
                                </p>
                              </div>
                            ))}
                          </div>

                          <footer className="flex flex-wrap items-center gap-2 border-t border-[var(--pc-outline-variant)] pt-2">
                            <button
                              type="button"
                              disabled={isGenerating}
                              onClick={() =>
                                void sendMessage(
                                  `Approve architectural plan and build ${msg.plan?.title ?? "CAD blueprint"}.`,
                                  [],
                                  { phase: "build", approvedSpec: msg.plan?.spec }
                                )
                              }
                              className="inline-flex items-center gap-1 rounded bg-[#1d4ed8] px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                            >
                              <FiCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Approve & Build CAD</span>
                            </button>
                            <button
                              type="button"
                              disabled={isGenerating}
                              onClick={() => {
                                setInput("Revise the plan: ");
                                setTimeout(() => inputRef.current?.focus(), 20);
                              }}
                              className="rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1.5 text-xs font-semibold text-[var(--pc-on-surface)] hover:bg-[var(--pc-surface-high)] disabled:opacity-50"
                            >
                              Revise plan
                            </button>
                          </footer>
                        </article>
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
                              disabled={isGenerating}
                              onClick={() =>
                                void sendMessage("Add a 2nd floor with 3 bedrooms", [], {
                                  phase: "build",
                                })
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

            {isGenerating && (
              <div className="animate-surface-enter flex items-start gap-2.5">
                <div className="mt-0.5 flex h-7 w-7 shrink-0 animate-pulse items-center justify-center rounded-full bg-[#0037b0] text-[11px] font-bold text-white shadow-xs">
                  AI
                </div>
                <div className="relative min-w-0 flex-1 overflow-hidden rounded-xl border border-[#0ea5e9]/45 bg-[var(--pc-surface-low)] p-3 shadow-xs">
                  <div className="animate-draft-scan pointer-events-none absolute inset-x-0 top-0 h-0.5 w-1/2 bg-gradient-to-r from-transparent via-[#0ea5e9] to-transparent" />
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-[#0ea5e9] border-t-transparent"
                        aria-hidden="true"
                      />
                      <span className="truncate text-xs font-semibold text-[var(--pc-on-surface)]">
                        {activeJob?.currentStage ?? "Connecting to drafting server..."}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="font-mono-tabular rounded bg-[var(--pc-surface-lowest)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--pc-on-surface-variant)]">
                        {(elapsedMs / 1000).toFixed(1)}s
                      </span>
                      {activeJob && activeJob.steps.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setStepsExpanded((v) => !v)}
                          className="rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2 py-0.5 text-[11px] font-medium text-[var(--pc-on-surface-variant)] hover:text-[var(--pc-on-surface)]"
                        >
                          {stepsExpanded ? "Hide" : "Steps"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleCancelGeneration}
                        className="inline-flex items-center gap-1 rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2 py-0.5 text-[11px] font-semibold text-[#dc2626] hover:bg-[var(--pc-surface-high)]"
                      >
                        <FiSquare className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                        <span>Stop</span>
                      </button>
                    </div>
                  </div>

                  {stepsExpanded && activeJob && activeJob.steps.length > 0 && (
                    <ol className="mt-2.5 space-y-1.5 border-t border-[var(--pc-outline-variant)] pt-2.5">
                      {activeJob.steps.map((step) => (
                        <li key={step.id} className="flex items-start gap-2 text-xs">
                          <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                            {step.status === "done" ? (
                              <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-emerald-600 text-[9px] font-bold text-white">
                                ✓
                              </span>
                            ) : step.status === "active" ? (
                              <span className="h-3 w-3 animate-spin rounded-full border-2 border-[#0ea5e9] border-t-transparent" />
                            ) : step.status === "error" ? (
                              <span className="h-2.5 w-2.5 rounded-full bg-[#dc2626]" />
                            ) : (
                              <span className="h-2 w-2 rounded-full bg-[var(--pc-outline-variant)]" />
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p
                              className={`leading-snug ${
                                step.status === "active"
                                  ? "font-semibold text-[var(--pc-on-surface)]"
                                  : step.status === "done"
                                    ? "text-[var(--pc-on-surface-variant)]"
                                    : "text-[var(--pc-on-surface-variant)] opacity-60"
                              }`}
                            >
                              {step.label}
                            </p>
                            {step.status === "active" && step.detail && (
                              <p className="mt-0.5 text-[11px] text-[var(--pc-on-surface-variant)]">
                                {step.detail}
                              </p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}

                  <p className="mt-2 text-[10px] text-[var(--pc-on-surface-variant)]">
                    Running on server — safe to refresh and resume progress.
                  </p>
                </div>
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
                    disabled={isGenerating}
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
              onDragOver={(e) => {
                if (e.dataTransfer?.types?.includes("Files")) {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingFile(false);
                if (e.dataTransfer?.files?.length) {
                  void handleAttachFiles(e.dataTransfer.files);
                }
              }}
              className={`space-y-2 rounded-xl border bg-[var(--pc-surface-low)] p-3 transition-colors focus-within:border-[var(--pc-primary)] ${
                isDraggingFile
                  ? "border-[#0ea5e9] ring-2 ring-[#0ea5e9]/30"
                  : "border-[var(--pc-outline-variant)]"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    void handleAttachFiles(e.target.files);
                  }
                  e.target.value = "";
                }}
              />

              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-2 pb-1">
                  {attachments.map((src, idx) => (
                    <div
                      key={`draft-att-${idx}`}
                      className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)]"
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewImage(src)}
                        className="h-full w-full focus:outline-none"
                        title="Preview attachment"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={src}
                          alt={`Attached image ${idx + 1}`}
                          className="h-full w-full object-cover"
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setAttachments((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label={`Remove attachment ${idx + 1}`}
                        className="absolute top-0.5 right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/75 text-white transition-transform hover:scale-110"
                      >
                        <FiX className="h-2.5 w-2.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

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
                onPaste={handlePaste}
                placeholder={
                  isDraggingFile
                    ? "Drop floorplan image or sketch here..."
                    : building
                      ? "Ask for edits or attach a sketch/reference photo..."
                      : "Describe a floorplan or attach a sketch/photo..."
                }
                className="w-full resize-none border-0 bg-transparent p-0 text-sm text-[var(--pc-on-surface)] placeholder:text-[var(--pc-on-surface-variant)] focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={isGenerating || attachments.length >= MAX_ATTACHMENTS}
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach reference image or sketch (max 4)"
                    aria-label="Attach image"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] text-[var(--pc-on-surface-variant)] transition-colors hover:border-[var(--pc-primary)] hover:text-[var(--pc-on-surface)] disabled:opacity-40"
                  >
                    <FiPaperclip className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={isGenerating || attachments.length >= MAX_ATTACHMENTS}
                    onClick={() => fileInputRef.current?.click()}
                    title="Upload floorplan photo"
                    aria-label="Upload photo"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] text-[var(--pc-on-surface-variant)] transition-colors hover:border-[var(--pc-primary)] hover:text-[var(--pc-on-surface)] disabled:opacity-40 sm:hidden"
                  >
                    <FiImage className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() => setPlanFirst((v) => !v)}
                    aria-pressed={planFirst}
                    title="Plan rooms, doors, windows, and furniture before building CAD"
                    className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                      planFirst
                        ? "border-[#0ea5e9] bg-[#0ea5e9]/15 text-[var(--pc-primary)]"
                        : "border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] text-[var(--pc-on-surface-variant)] hover:text-[var(--pc-on-surface)]"
                    }`}
                  >
                    <FiClipboard className="h-3 w-3" aria-hidden="true" />
                    <span className="hidden sm:inline">Plan first</span>
                  </button>
                  <span className="font-mono-tabular hidden pl-1 text-[11px] font-medium text-[var(--pc-on-surface-variant)] sm:inline">
                    {unitSystem === "m" ? "Metric (m)" : "Imperial (ft)"}
                  </span>
                </div>
                <button
                  type="submit"
                  disabled={isGenerating || (!input.trim() && attachments.length === 0)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1d4ed8] px-3.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  <span>{isGenerating ? "Drafting…" : "Generate"}</span>
                  {!isGenerating && <FiArrowUp className="h-3.5 w-3.5" aria-hidden="true" />}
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
                      disabled={isGenerating}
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
          {isGenerating && (
            <div className="animate-surface-enter pointer-events-none absolute inset-x-0 top-14 z-20 mx-auto flex max-w-md items-center justify-between gap-3 overflow-hidden rounded-full border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-4 py-2 shadow-md">
              <div className="animate-draft-scan pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-[#0ea5e9]/15 to-transparent" />
              <span className="font-mono-tabular relative truncate text-xs font-semibold text-[var(--pc-on-surface)]">
                {activeJob?.currentStage ?? "AI is drafting CAD geometry…"}
              </span>
              <button
                type="button"
                onClick={handleCancelGeneration}
                className="pointer-events-auto relative inline-flex shrink-0 items-center gap-1 rounded-full bg-[#fef2f2] px-2.5 py-0.5 text-[11px] font-semibold text-[#dc2626]"
              >
                <FiSquare className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                <span>Stop</span>
              </button>
            </div>
          )}
        </main>
      </div>

      {/* Attachment Lightbox Modal */}
      {previewImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Image attachment preview"
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-surface-enter relative max-h-[90dvh] max-w-4xl overflow-hidden rounded-xl border border-white/15 bg-[#090d16] shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setPreviewImage(null)}
              aria-label="Close image preview"
              className="absolute top-3 right-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-white transition-colors hover:bg-black"
            >
              <FiX className="h-4 w-4" aria-hidden="true" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewImage}
              alt="Full-size attachment preview"
              className="max-h-[88dvh] w-auto object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
