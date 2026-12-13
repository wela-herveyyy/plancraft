"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FiArrowUp,
  FiBookmark,
  FiCheck,
  FiClipboard,
  FiDownload,
  FiFolder,
  FiLayers,
  FiLock,
  FiPaperclip,
  FiPlus,
  FiRotateCcw,
  FiRotateCw,
  FiSquare,
  FiX,
} from "react-icons/fi";
import { CadCanvas, type SelectedEntityInfo } from "@/components/CadCanvas";
import { exportDocumentToDxf } from "@/lib/cad/dxf";
import {
  executeCommand,
  parseCliLine,
  syncProjectMemory,
} from "@/lib/cad/engine";
import type {
  BuildingDesignPlan,
  CadDocument,
  ProjectMemory,
} from "@/lib/cad/types";
import {
  cacheDxfForDoc,
  createBlankProject,
  loadProjectStore,
  saveProjectStore,
  STARTER_PROMPTS,
  type StoredChatMessage,
  type StoredToolLog,
  type StudioProject,
} from "@/lib/projects";

const MAX_HISTORY = 30;
const MAX_ATTACHMENTS = 4;

async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Read failed"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image"));
      img.onload = () => {
        const maxSide = 1280;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(String(reader.result));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

interface CadStudioProps {
  initialPrompt?: string;
}

export function CadStudio({ initialPrompt }: CadStudioProps = {}) {
  const router = useRouter();
  const [projects, setProjects] = useState<StudioProject[]>(() => [
    createBlankProject("Untitled Blueprint"),
  ]);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => projects[0].id);
  const [hydrated, setHydrated] = useState(false);

  const [history, setHistory] = useState<CadDocument[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const [floorView, setFloorView] = useState<string>("all");
  const [selected, setSelected] = useState<SelectedEntityInfo | null>(null);
  const [mobileTab, setMobileTab] = useState<"chat" | "canvas">("chat");
  const [showMemory, setShowMemory] = useState(false);
  const [planFirst, setPlanFirst] = useState(false);

  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [liveStatus, setLiveStatus] = useState("");
  const [liveTools, setLiveTools] = useState<StoredToolLog[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const didAutoPromptRef = useRef(false);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId]
  );

  // Hydrate from localStorage once
  useEffect(() => {
    const store = loadProjectStore();
    setProjects(store.projects);
    setActiveProjectId(store.activeProjectId);
    const active = store.projects.find((p) => p.id === store.activeProjectId) ?? store.projects[0];
    setHistory([structuredClone(active.doc)]);
    setHistoryIdx(0);
    setHydrated(true);
    if (window.location.search) {
      window.history.replaceState(null, "", "/studio");
    }
  }, []);

  // Persist to localStorage after hydration
  useEffect(() => {
    if (!hydrated) return;
    saveProjectStore({ activeProjectId, projects });
  }, [hydrated, activeProjectId, projects]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeProject.messages.length, liveTools.length, liveStatus]);

  const updateProject = useCallback(
    (updater: (p: StudioProject) => StudioProject) => {
      setProjects((list) =>
        list.map((p) => (p.id === activeProjectId ? updater(p) : p))
      );
    },
    [activeProjectId]
  );

  const commitDoc = useCallback(
    (nextDoc: CadDocument, nextMemory?: ProjectMemory, pushHistory = true) => {
      const cloned = structuredClone(nextDoc);
      const syncedMemory = syncProjectMemory(nextMemory ?? activeProject.memory, cloned);
      if (pushHistory) {
        setHistory((prev) => {
          const sliced = prev.slice(0, historyIdx + 1);
          const appended = [...sliced, cloned];
          return appended.length > MAX_HISTORY
            ? appended.slice(appended.length - MAX_HISTORY)
            : appended;
        });
        setHistoryIdx((prev) => Math.min(prev + 1, MAX_HISTORY - 1));
      }
      updateProject((p) => ({
        ...p,
        name:
          p.name === "Untitled Blueprint" && cloned.title !== "Untitled Blueprint"
            ? cloned.title
            : p.name,
        updatedAt: Date.now(),
        doc: cloned,
        memory: syncedMemory,
        dxfCached: cacheDxfForDoc(cloned),
      }));
    },
    [activeProject.memory, historyIdx, updateProject]
  );

  const handleUndo = useCallback(() => {
    if (historyIdx <= 0) return;
    const target = history[historyIdx - 1];
    setHistoryIdx(historyIdx - 1);
    commitDoc(target, activeProject.memory, false);
  }, [history, historyIdx, commitDoc, activeProject.memory]);

  const handleRedo = useCallback(() => {
    if (historyIdx >= history.length - 1) return;
    const target = history[historyIdx + 1];
    setHistoryIdx(historyIdx + 1);
    commitDoc(target, activeProject.memory, false);
  }, [history, historyIdx, commitDoc, activeProject.memory]);

  const handleRunCli = useCallback(
    (line: string): { ok: boolean; message: string } => {
      const targetFloor = floorView === "all" ? activeProject.doc.activeFloorId : floorView;
      const parsed = parseCliLine(line, targetFloor);
      if (!parsed) {
        return { ok: false, message: `Unrecognized command: "${line}". Type HELP for syntax.` };
      }
      const { doc: nextDoc, result } = executeCommand(activeProject.doc, parsed);
      if (result.ok) {
        commitDoc(nextDoc);
      }
      return { ok: result.ok, message: result.message };
    },
    [activeProject.doc, floorView, commitDoc]
  );

  const handleDeleteSelected = useCallback(
    (info: SelectedEntityInfo) => {
      const { doc: nextDoc, result } = executeCommand(activeProject.doc, {
        cmd: "erase",
        floorId: info.floorId,
        params: { handles: [info.handle] },
      });
      if (result.ok) {
        commitDoc(nextDoc);
        setSelected(null);
      }
    },
    [activeProject.doc, commitDoc]
  );

  const handleExportDxf = useCallback(() => {
    const dxf = exportDocumentToDxf(activeProject.doc);
    const blob = new Blob([dxf], { type: "application/dxf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = (activeProject.doc.title || activeProject.name || "blueprint")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    a.href = url;
    a.download = `${slug || "blueprint"}.dxf`;
    a.click();
    URL.revokeObjectURL(url);
  }, [activeProject]);

  const handleAttachFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return;
    const encoded = await Promise.all(files.slice(0, MAX_ATTACHMENTS).map(compressImageFile));
    setAttachments((prev) => [...prev, ...encoded].slice(0, MAX_ATTACHMENTS));
  }, []);

  const sendMessage = useCallback(
    async (
      rawText: string,
      images: string[] = [],
      opts?: { phase?: "plan" | "build"; approvedPlan?: BuildingDesignPlan }
    ) => {
      const text =
        rawText.trim() ||
        (images.length > 0
          ? "Analyze the attached reference image(s) and draft a matching CAD floorplan."
          : "");
      if (!text || isStreaming) return;

      const phase = opts?.phase ?? (planFirst ? "plan" : "build");
      const userMsg: StoredChatMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        text,
        ...(images.length > 0 ? { images } : {}),
      };

      const prevHistory = activeProject.messages.slice(-6).map((m) => ({
        role: m.role,
        text: m.text,
      }));

      updateProject((p) => ({
        ...p,
        updatedAt: Date.now(),
        messages: [...p.messages, userMsg],
      }));
      setInput("");
      if (images.length > 0) setAttachments([]);
      setIsStreaming(true);
      setLiveStatus("Connecting to CAD agent...");
      setLiveTools([]);

      const controller = new AbortController();
      abortRef.current = controller;

      let latestDoc = activeProject.doc;
      let latestMemory = activeProject.memory;
      const collectedTools: StoredToolLog[] = [];

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            message: text,
            images,
            phase,
            approvedPlan: opts?.approvedPlan,
            doc: activeProject.doc,
            memory: activeProject.memory,
            history: prevHistory,
          }),
        });

        if (!res.ok || !res.body) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.error || `Request failed (${res.status})`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let finalReply = "";
        let proposedPlan: BuildingDesignPlan | undefined;
        let receivedDone = false;

        const processBlock = (block: string) => {
          let eventName = "message";
          let dataStr = "";
          for (const line of block.split("\n")) {
            if (line.startsWith(":")) continue;
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
          }
          if (!dataStr) return;
          const payload = JSON.parse(dataStr);

          if (eventName === "status") {
            setLiveStatus(payload.text || "");
          } else if (eventName === "tool") {
            const entry: StoredToolLog = {
              name: payload.name,
              summary: payload.summary,
              ok: Boolean(payload.ok),
            };
            collectedTools.push(entry);
            setLiveTools([...collectedTools]);
          } else if (eventName === "doc") {
            latestDoc = payload.doc;
            latestMemory = payload.memory;
            commitDoc(latestDoc, latestMemory, false);
          } else if (eventName === "plan") {
            proposedPlan = payload.plan;
          } else if (eventName === "done") {
            receivedDone = true;
            finalReply = payload.reply || "";
            if (payload.doc) latestDoc = payload.doc;
            if (payload.memory) latestMemory = payload.memory;
            if (payload.plan) proposedPlan = payload.plan;
          } else if (eventName === "error") {
            throw new Error(payload.message || "CAD agent error.");
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const parts = buffer.split("\n\n");
          buffer = parts.pop() ?? "";
          for (const block of parts) processBlock(block);
        }
        if (buffer.trim()) processBlock(buffer);

        if (!receivedDone) {
          if (collectedTools.length > 0) {
            commitDoc(latestDoc, latestMemory, true);
            finalReply = "Connection ended early, but partial CAD updates were saved.";
          } else {
            throw new Error(
              "Connection closed before the AI finished drafting (server timeout). Please retry."
            );
          }
        } else {
          commitDoc(latestDoc, latestMemory, true);
        }

        const aiMsg: StoredChatMessage = {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: finalReply || "CAD updates applied.",
          ...(collectedTools.length > 0 ? { tools: collectedTools } : {}),
          ...(proposedPlan ? { plan: proposedPlan } : {}),
          snapshot: structuredClone(latestDoc),
        };
        updateProject((p) => ({
          ...p,
          updatedAt: Date.now(),
          messages: [...p.messages, aiMsg],
        }));
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          const msg = err instanceof Error ? err.message : "Generation failed.";
          updateProject((p) => ({
            ...p,
            updatedAt: Date.now(),
            messages: [
              ...p.messages,
              { id: `e-${Date.now()}`, role: "assistant", text: `Error: ${msg}` },
            ],
          }));
        }
      } finally {
        setIsStreaming(false);
        setLiveStatus("");
        setLiveTools([]);
        abortRef.current = null;
      }
    },
    [activeProject, isStreaming, planFirst, updateProject, commitDoc]
  );

  // Auto-run initialPrompt from Landing Page once
  useEffect(() => {
    if (!hydrated || !initialPrompt || didAutoPromptRef.current) return;
    didAutoPromptRef.current = true;
    void sendMessage(initialPrompt);
  }, [hydrated, initialPrompt, sendMessage]);

  const handleLock = async () => {
    await fetch("/api/auth/sign-out", { method: "POST" }).catch(() => {});
    router.push("/unlock");
  };

  const handleNewProject = () => {
    const fresh = createBlankProject("Untitled Blueprint");
    setProjects((prev) => [fresh, ...prev]);
    setActiveProjectId(fresh.id);
    setHistory([structuredClone(fresh.doc)]);
    setHistoryIdx(0);
    setSelected(null);
    setFloorView("all");
  };

  const anchors = activeProject.memory.anchors;
  const totalEntities = activeProject.doc.floors.reduce((a, f) => a + f.entities.length, 0);

  return (
    <div className="flex h-dvh w-full flex-col bg-[var(--pc-surface)] text-[var(--pc-on-surface)]">
      {/* Top Studio Header (Stitch theme) */}
      <header className="flex items-center justify-between gap-2 border-b border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href="/"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#1d4ed8] text-xs font-bold text-white"
          >
            PC
          </Link>
          <div className="min-w-0">
            <h1 className="font-display truncate text-sm font-semibold">
              {activeProject.name}
            </h1>
            <p className="font-mono-tabular text-[10px] text-[var(--pc-on-surface-variant)]">
              {activeProject.doc.floors.length} Floor{activeProject.doc.floors.length > 1 ? "s" : ""} · {totalEntities} entities
            </p>
          </div>
        </div>

        {/* Mobile Chat / Canvas switcher */}
        <div className="flex items-center rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-0.5 md:hidden">
          <button
            type="button"
            onClick={() => setMobileTab("chat")}
            className={`rounded px-2.5 py-1 text-xs font-medium ${
              mobileTab === "chat"
                ? "bg-[#1d4ed8] text-white"
                : "text-[var(--pc-on-surface-variant)]"
            }`}
          >
            Chat
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("canvas")}
            className={`rounded px-2.5 py-1 text-xs font-medium ${
              mobileTab === "canvas"
                ? "bg-[#1d4ed8] text-white"
                : "text-[var(--pc-on-surface-variant)]"
            }`}
          >
            CAD
          </button>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowMemory((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              showMemory
                ? "border-[#0ea5e9] bg-[var(--pc-secondary-container)] text-[var(--pc-on-secondary-container)]"
                : "border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] text-[var(--pc-on-surface)] hover:bg-[var(--pc-surface-low)]"
            }`}
            title="Project Memory & Multi-Floor Anchors"
          >
            <FiBookmark className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Memory</span>
          </button>

          <button
            type="button"
            onClick={handleUndo}
            disabled={historyIdx <= 0}
            className="rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-1.5 text-[var(--pc-on-surface)] hover:bg-[var(--pc-surface-low)] disabled:opacity-35"
            title="Undo"
          >
            <FiRotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={historyIdx >= history.length - 1}
            className="rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-1.5 text-[var(--pc-on-surface)] hover:bg-[var(--pc-surface-low)] disabled:opacity-35"
            title="Redo"
          >
            <FiRotateCw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={handleNewProject}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1 text-xs font-medium text-[var(--pc-on-surface)] hover:bg-[var(--pc-surface-low)]"
          >
            <FiPlus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">New</span>
          </button>

          <Link
            href="/projects"
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2.5 py-1 text-xs font-medium text-[var(--pc-on-surface)] hover:bg-[var(--pc-surface-low)]"
          >
            <FiFolder className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Projects ({projects.length})</span>
          </Link>

          <button
            type="button"
            onClick={handleExportDxf}
            disabled={totalEntities === 0}
            className="inline-flex items-center gap-1 rounded-lg bg-[#1d4ed8] px-2.5 py-1 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-40"
          >
            <FiDownload className="h-3.5 w-3.5" />
            <span>DXF</span>
          </button>

          <button
            type="button"
            onClick={handleLock}
            className="rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-1.5 text-[var(--pc-on-surface-variant)] hover:text-[var(--pc-on-surface)]"
            title="Lock Studio"
          >
            <FiLock className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Project Memory Drawer */}
      {showMemory && (
        <div className="animate-popover-enter border-b border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-4 py-2.5 text-xs">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="font-semibold text-[var(--pc-primary)]">
                Project Memory & Multi-Floor Spatial Anchors
              </div>
              <p className="text-[var(--pc-on-surface-variant)]">
                {activeProject.memory.summary ||
                  "Automatically tracks column grid, stair shaft, and wet zones so Floor 2..N stay aligned."}
              </p>
              <div className="font-mono-tabular flex flex-wrap gap-3 pt-1 text-[11px] text-[var(--pc-on-surface-variant)]">
                <span>
                  Footprint:{" "}
                  {anchors.footprint
                    ? `${anchors.footprint.width}m × ${anchors.footprint.height}m`
                    : "—"}
                </span>
                <span>Columns: {anchors.columnPoints.length}</span>
                <span>
                  Stair shafts:{" "}
                  {anchors.stairs.length > 0
                    ? anchors.stairs
                        .map((s) => `${s.levelName} @ (${s.x},${s.y})`)
                        .join(" · ")
                    : "none yet"}
                </span>
                <span>Wet zones: {anchors.wetZones.length}</span>
              </div>
              {activeProject.memory.notes.length > 0 && (
                <ul className="mt-1 list-disc pl-4 text-[11px] text-[var(--pc-on-surface)]">
                  {activeProject.memory.notes.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowMemory(false)}
              className="text-[var(--pc-on-surface-variant)] hover:text-[var(--pc-on-surface)]"
            >
              <FiX className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: AI CAD Agent Chat (Stitch surface) */}
        <section
          className={`${
            mobileTab === "chat" ? "flex" : "hidden"
          } w-full shrink-0 flex-col border-r border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] md:flex md:w-[390px] lg:w-[420px]`}
        >
          <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
            {activeProject.messages.length === 0 && (
              <div className="animate-surface-enter space-y-3 pt-2">
                <div className="rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-3.5">
                  <p className="font-display text-xs font-semibold text-[var(--pc-primary)]">
                    PlanCraft CAD Agent
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--pc-on-surface-variant)]">
                    Drafts live using CADcraft-style commands (walls, openings, stairs, RC columns,
                    plumbing, furniture, and raw 2D CAD primitives) with persistent multi-floor
                    memory.
                  </p>
                </div>
                <div className="grid gap-1.5">
                  {STARTER_PROMPTS.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => void sendMessage(sp.prompt)}
                      className="rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-3 py-2 text-left text-xs transition hover:border-[#0ea5e9] hover:bg-[var(--pc-surface-low)]"
                    >
                      <span className="font-semibold text-[var(--pc-on-surface)]">{sp.label}</span>
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--pc-on-surface-variant)]">
                        {sp.prompt}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeProject.messages.map((msg) => (
              <div
                key={msg.id}
                className={
                  msg.role === "user"
                    ? "animate-surface-enter ml-6 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-high)] px-3 py-2 text-xs text-[var(--pc-on-surface)]"
                    : "animate-surface-enter space-y-2 rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-3 py-2.5 text-xs text-[var(--pc-on-surface)]"
                }
              >
                {msg.images && msg.images.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {msg.images.map((src, i) => (
                      <img
                        key={i}
                        src={src}
                        alt="Reference attachment"
                        className="h-14 w-14 rounded-lg border border-[var(--pc-outline-variant)] object-cover"
                      />
                    ))}
                  </div>
                )}

                {msg.tools && msg.tools.length > 0 && (
                  <div className="space-y-1 border-b border-[var(--pc-outline-variant)] pb-2">
                    {msg.tools.map((t, i) => (
                      <div
                        key={i}
                        className="font-mono-tabular flex items-center gap-1.5 text-[10px] text-[var(--pc-on-surface-variant)]"
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            t.ok ? "bg-emerald-500" : "bg-amber-500"
                          }`}
                        />
                        <span className="font-semibold text-[var(--pc-primary)]">{t.name}</span>
                        <span className="truncate">{t.summary}</span>
                      </div>
                    ))}
                  </div>
                )}

                <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>

                {msg.plan && (
                  <div className="mt-2 space-y-2 rounded-lg border border-[#0ea5e9]/45 bg-[var(--pc-surface-lowest)] p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 font-semibold text-[var(--pc-primary)]">
                        <FiClipboard className="h-3.5 w-3.5 text-[#0ea5e9]" />
                        {msg.plan.title}
                      </span>
                      <span className="font-mono-tabular text-[10px] text-[var(--pc-on-surface-variant)]">
                        {msg.plan.width}m × {msg.plan.height}m · {msg.plan.totalAreaSqm} m²
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {msg.plan.floors.map((fl) => (
                        <div
                          key={fl.floorNumber}
                          className="rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] p-2 text-[11px]"
                        >
                          <div className="flex items-center justify-between font-semibold">
                            <span className="flex items-center gap-1">
                              <FiLayers className="h-3 w-3 text-[#0ea5e9]" />
                              Floor {fl.floorNumber} · {fl.levelName}
                            </span>
                            <span className="font-mono-tabular text-[10px] text-[var(--pc-on-surface-variant)]">
                              {fl.doorsCount}D / {fl.windowsCount}W
                            </span>
                          </div>
                          <p className="mt-0.5 text-[var(--pc-on-surface-variant)]">
                            Rooms: {fl.rooms.join(", ")}
                          </p>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() =>
                        void sendMessage(
                          `Approve plan and build ${msg.plan?.title ?? "blueprint"}.`,
                          [],
                          { phase: "build", approvedPlan: msg.plan }
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-[#1d4ed8] px-2.5 py-1 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50"
                    >
                      <FiCheck className="h-3.5 w-3.5" />
                      Approve & Build CAD
                    </button>
                  </div>
                )}

                {msg.snapshot && (
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => commitDoc(msg.snapshot!)}
                      className="font-mono-tabular rounded border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] px-2 py-0.5 text-[10px] text-[var(--pc-on-surface-variant)] hover:border-[#0ea5e9] hover:text-[var(--pc-primary)]"
                    >
                      Restore snapshot
                    </button>
                  </div>
                )}
              </div>
            ))}

            {/* Live SSE Tool-Call Stream */}
            {isStreaming && (
              <div className="animate-surface-enter space-y-1.5 rounded-xl border border-[#0ea5e9]/50 bg-[var(--pc-surface-low)] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium text-[var(--pc-primary)]">
                    <span className="h-2 w-2 animate-ping rounded-full bg-[#0ea5e9]" />
                    {liveStatus || "Drafting CAD…"}
                  </span>
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex items-center gap-1 rounded bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold text-red-500 hover:bg-red-500/25"
                  >
                    <FiSquare className="h-2.5 w-2.5" />
                    Stop
                  </button>
                </div>
                {liveTools.length > 0 && (
                  <div className="space-y-1 border-t border-[var(--pc-outline-variant)] pt-1.5">
                    {liveTools.map((t, i) => (
                      <div
                        key={i}
                        className="font-mono-tabular flex items-center gap-1.5 text-[10px] text-[var(--pc-on-surface-variant)]"
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            t.ok ? "bg-emerald-500" : "bg-amber-500"
                          }`}
                        />
                        <span className="font-semibold text-[var(--pc-primary)]">{t.name}</span>
                        <span className="truncate">{t.summary}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Chat Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input, attachments);
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files?.length) void handleAttachFiles(e.dataTransfer.files);
            }}
            className="border-t border-[var(--pc-outline-variant)] bg-[var(--pc-surface-lowest)] p-3"
          >
            {attachments.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {attachments.map((src, i) => (
                  <div key={i} className="relative">
                    <img
                      src={src}
                      alt="Attachment preview"
                      className="h-12 w-12 rounded-lg border border-[var(--pc-outline-variant)] object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                      className="absolute -right-1 -top-1 rounded-full bg-[var(--pc-surface-lowest)] p-0.5 text-[var(--pc-on-surface)] ring-1 ring-[var(--pc-outline-variant)]"
                    >
                      <FiX className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => {
                const imgs = Array.from(e.clipboardData.items)
                  .filter((it) => it.type.startsWith("image/"))
                  .map((it) => it.getAsFile())
                  .filter((f): f is File => Boolean(f));
                if (imgs.length > 0) void handleAttachFiles(imgs);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage(input, attachments);
                }
              }}
              placeholder="Describe a floorplan, add Floor 2, or reference a handle (e.g. move #W4 1m east)..."
              className="w-full resize-none rounded-xl border border-[var(--pc-outline-variant)] bg-[var(--pc-surface)] px-3 py-2 text-xs text-[var(--pc-on-surface)] placeholder-[var(--pc-on-surface-variant)] focus:border-[#0ea5e9] focus:outline-none"
            />

            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) void handleAttachFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--pc-outline-variant)] bg-[var(--pc-surface-low)] px-2.5 py-1 text-[11px] font-medium text-[var(--pc-on-surface)] hover:border-[#0ea5e9]"
                  title="Attach reference image"
                >
                  <FiPaperclip className="h-3.5 w-3.5" />
                  <span>Image</span>
                </button>

                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--pc-on-surface-variant)]">
                  <input
                    type="checkbox"
                    checked={planFirst}
                    onChange={(e) => setPlanFirst(e.target.checked)}
                    className="rounded border-[var(--pc-outline-variant)] accent-[#1d4ed8]"
                  />
                  <span>Plan first</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={isStreaming || (!input.trim() && attachments.length === 0)}
                className="inline-flex items-center gap-1 rounded-lg bg-[#1d4ed8] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-40"
              >
                <FiArrowUp className="h-3.5 w-3.5" />
                <span>Send</span>
              </button>
            </div>
          </form>
        </section>

        {/* Right: Live Blueprint Viewport + CAD Command Bar */}
        <section
          className={`${
            mobileTab === "canvas" ? "flex" : "hidden"
          } min-w-0 flex-1 flex-col md:flex`}
        >
          <CadCanvas
            doc={activeProject.doc}
            floorView={floorView}
            onChangeFloorView={setFloorView}
            selected={selected}
            onSelect={setSelected}
            onRunCli={handleRunCli}
            onDeleteSelected={handleDeleteSelected}
            onAskAiAboutEntity={(info) => {
              setInput(`Modify #${info.handle} (${info.summary}): `);
              setMobileTab("chat");
            }}
            isLiveDrawing={isStreaming}
          />
        </section>
      </div>
    </div>
  );
}
