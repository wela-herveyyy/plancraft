import OpenAI from "openai";
import {
  checkBuildingBuildability,
  sanitizeCollidingFixtures,
  snapStructureToWalls,
} from "@/lib/floorplan/collisions";
import { applyLocalEdit } from "@/lib/floorplan/local-editor";
import {
  generateParametricBuilding,
  parseSpecFromPrompt,
  summarizeBuildingDesignPlan,
  type ArchitecturalSpec,
  type BuildingDesignPlan,
} from "@/lib/floorplan/parametric";
import {
  floorplanToBuilding,
  validateBuildingPlan,
  validateFloorplan,
  type BuildingPlan,
  type FloorLevel,
} from "@/lib/floorplan/schema";

export type JobStepStatus = "pending" | "active" | "done" | "error";

export interface JobStep {
  id: string;
  label: string;
  detail?: string;
  status: JobStepStatus;
}

export type ChatPhase = "plan" | "build";

export interface ChatJobResult {
  reply: string;
  action?: string;
  building: BuildingPlan | null;
  plan?: BuildingDesignPlan;
  mode: "openai" | "local";
}

export interface ChatJob {
  id: string;
  status: "running" | "done" | "error" | "cancelled";
  startedAt: number;
  updatedAt: number;
  currentStage: string;
  steps: JobStep[];
  result?: ChatJobResult;
  error?: string;
}

interface StoredJobEntry {
  job: ChatJob;
  controller: AbortController;
}

type BriefAction =
  | "generate"
  | "add_floor"
  | "delete_floor"
  | "rename_room"
  | "edit_existing";

interface BriefResponsePayload {
  action?: BriefAction;
  reply?: string;
  targetFloorId?: string;
  fromRoom?: string;
  toRoom?: string;
  spec?: Partial<ArchitecturalSpec>;
}

const BRIEF_SYSTEM_PROMPT = `You are PlanCraft, a concise architectural CAD planner.
Extract a tiny JSON architectural brief (~100-200 bytes) so our CADcraft-grade parametric geometry engine drafts the exact CAD floorplan. NEVER output raw walls, openings, rooms, or coordinates.

Return ONLY valid JSON:
{
  "action": "generate" | "add_floor" | "delete_floor" | "rename_room" | "edit_existing",
  "reply": "1-sentence architectural summary of the plan.",
  "targetFloorId": "floor-1",
  "fromRoom": "Bedroom 2",
  "toRoom": "Home Office",
  "spec": {
    "title": "Optional project title",
    "width": 11,
    "height": 8,
    "floors": 1,
    "style": "residential" | "studio" | "office",
    "bedrooms": 2,
    "hasStudy": false,
    "hasBalcony": false,
    "includeSlabs": false,
    "stairDirectionTop": "down" | "up"
  }
}

Rules:
- For any new design, redesign, or dimension/bedroom change, set "action": "generate" with complete "spec" (clamped width 7-20, height 6-16, floors 1-3, bedrooms 0-4).
- For adding a 2nd/3rd floor, set "action": "add_floor" and include updated "spec" (width, height, floors, bedrooms).
- For removing a floor, set "action": "delete_floor" and "targetFloorId".
- For renaming a room, set "action": "rename_room", "fromRoom", and "toRoom".
- For additive edits (add columns, add furniture, add slabs, resize, surprise me), set "action": "edit_existing".
- If reference floorplan/sketch images are attached, inspect their layout, proportions, dimensions, floor count, bedroom/bathroom count, and room labels to populate "spec" accurately.`;

const BASE_STEPS: Array<{ id: string; label: string }> = [
  { id: "analyze", label: "Analyzing architectural brief" },
  { id: "draft", label: "Drafting walls, rooms & structural grid" },
  { id: "structure", label: "Snapping columns & beams to walls" },
  { id: "validate", label: "Checking circulation, stairs & clearances" },
  { id: "compile", label: "Finalizing CAD blueprint" },
];

function buildSteps(activeId: string | "all_done", detail?: string): {
  stage: string;
  steps: JobStep[];
} {
  if (activeId === "all_done") {
    return {
      stage: "Blueprint ready",
      steps: BASE_STEPS.map((s) => ({ ...s, status: "done" })),
    };
  }
  const activeIdx = Math.max(
    0,
    BASE_STEPS.findIndex((s) => s.id === activeId)
  );
  const steps: JobStep[] = BASE_STEPS.map((s, idx) => ({
    ...s,
    status: idx < activeIdx ? "done" : idx === activeIdx ? "active" : "pending",
    ...(idx === activeIdx && detail ? { detail } : {}),
  }));
  return {
    stage: BASE_STEPS[activeIdx].label,
    steps,
  };
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

const STREAM_SECTION_LABELS: Array<[string, string]> = [
  ['"fixtures"', "Placing furniture, plumbing & stairs"],
  ['"beams"', "Laying out RC columns, beams & grid"],
  ['"columns"', "Laying out RC columns, beams & grid"],
  ['"grid"', "Laying out RC columns, beams & grid"],
  ['"rooms"', "Defining room zones & labels"],
  ['"openings"', "Placing doors, windows & passages"],
  ['"walls"', "Drafting exterior & interior walls"],
  ['"spec"', "Synthesizing architectural parameters"],
];

export function describeDraftStreamProgress(
  rawContent: string,
  reasoningChars: number,
  attempt: number
): string {
  const suffix = attempt > 0 ? ` (attempt ${attempt + 1}/3)` : "";
  if (rawContent.length > 0) {
    let label = "Streaming architectural blueprint JSON";
    let bestIdx = -1;
    for (const [token, desc] of STREAM_SECTION_LABELS) {
      const idx = rawContent.lastIndexOf(token);
      if (idx > bestIdx) {
        bestIdx = idx;
        label = desc;
      }
    }
    const kb = (rawContent.length / 1024).toFixed(1);
    return `${label} (${kb} KB)${suffix}`;
  }
  if (reasoningChars > 0) {
    const k = (reasoningChars / 1000).toFixed(1);
    return `Reasoning through spatial layout (${k}k chars)${suffix}`;
  }
  return attempt === 0
    ? "Extracting architectural parameters"
    : `Refining architectural specification${suffix}`;
}

function finalizeBuilding(
  building: BuildingPlan,
  instruction: string
): BuildingPlan {
  const snapped: BuildingPlan = {
    ...building,
    floors: building.floors.map((fl: FloorLevel) =>
      sanitizeCollidingFixtures(snapStructureToWalls(fl)).floor
    ),
  };
  checkBuildingBuildability(snapped, instruction);
  return snapped;
}

function applyBriefIntent(
  brief: BriefResponsePayload | null,
  instruction: string,
  current: BuildingPlan | null,
  activeFloorId: string
): { reply: string; action: string; building: BuildingPlan } {
  const fallbackSpec = parseSpecFromPrompt(instruction, current);
  const action: BriefAction = !current
    ? "generate"
    : brief?.action ?? (fallbackSpec.floors > current.floors.length ? "add_floor" : "edit_existing");

  if (action === "delete_floor" && current && current.floors.length > 1) {
    const targetId = brief?.targetFloorId || activeFloorId;
    const remaining = current.floors.filter((f) => f.id !== targetId);
    if (remaining.length > 0 && remaining.length < current.floors.length) {
      return {
        reply: brief?.reply || `Removed ${targetId}.`,
        action: "delete_floor",
        building: { ...current, floors: remaining },
      };
    }
  }

  if (
    action === "rename_room" &&
    current &&
    brief?.fromRoom?.trim() &&
    brief?.toRoom?.trim()
  ) {
    const fromLower = brief.fromRoom.trim().toLowerCase();
    const toUpper = brief.toRoom.trim().toUpperCase();
    return {
      reply: brief.reply || `Renamed ${brief.fromRoom} to ${toUpper}.`,
      action: "update_floor",
      building: {
        ...current,
        floors: current.floors.map((fl) => ({
          ...fl,
          rooms: fl.rooms.map((r) =>
            r.name.toLowerCase().includes(fromLower) ? { ...r, name: toUpper } : r
          ),
        })),
      },
    };
  }

  if (action === "edit_existing" && current) {
    const local = applyLocalEdit(instruction, current, activeFloorId);
    return {
      reply: brief?.reply || local.reply,
      action: "update_floor",
      building: local.building,
    };
  }

  if (action === "add_floor" && current) {
    const nextFloorsCount = Math.max(current.floors.length + 1, brief?.spec?.floors ?? 2);
    const currentIsOffice = current.floors.some((f) =>
      f.rooms.some((r) => /\b(OFFICE|WORKSPACE|BOARDROOM|CONFERENCE)\b/i.test(r.name))
    );
    const mergedSpec: ArchitecturalSpec = {
      ...fallbackSpec,
      ...(brief?.spec ?? {}),
      title: brief?.spec?.title || current.title,
      width: current.floors[0].width,
      height: current.floors[0].height,
      floors: Math.min(3, nextFloorsCount),
      style: brief?.spec?.style ?? (currentIsOffice ? "office" : fallbackSpec.style),
    };
    const generated = generateParametricBuilding(mergedSpec);
    return {
      reply:
        brief?.reply ||
        `Generated ${generated.floors.length}-storey layout (${mergedSpec.width}m × ${mergedSpec.height}m) with vertically stacked U-shaped stairs and structural columns.`,
      action: "add_floor",
      building: generated,
    };
  }

  // Default: parametric CAD build from spec (fast, CADcraft-grade geometry)
  const spec: ArchitecturalSpec = {
    ...fallbackSpec,
    ...(brief?.spec ?? {}),
  };
  const building = generateParametricBuilding(spec);
  return {
    reply:
      brief?.reply ||
      `Drafted ${building.title} (${building.floors[0].width}m × ${building.floors[0].height}m, ${building.floors.length} floor${building.floors.length > 1 ? "s" : ""}) with structural grid, columns, tie beams, and fixtures.`,
    action: "replace_building",
    building,
  };
}

export async function runFloorplanGeneration(
  params: {
    message: string;
    images?: string[];
    building: BuildingPlan | null;
    activeFloorId: string;
    phase?: ChatPhase;
    approvedSpec?: Partial<ArchitecturalSpec>;
  },
  hooks?: {
    onStep?: (stage: string, steps: JobStep[]) => void;
    signal?: AbortSignal;
  }
): Promise<ChatJobResult> {
  const emit = (activeId: string | "all_done", detail?: string) => {
    const built = buildSteps(activeId, detail);
    hooks?.onStep?.(built.stage, built.steps);
  };

  const current = params.building;
  const activeFloorId = params.activeFloorId;
  const images = params.images ?? [];
  const phase: ChatPhase = params.phase === "plan" ? "plan" : "build";

  if (phase === "build" && params.approvedSpec) {
    emit("analyze", "Loading approved architectural plan");
    emit("draft", "Applying approved room & floor specifications");
    const spec: ArchitecturalSpec = {
      ...parseSpecFromPrompt(params.message, current),
      ...params.approvedSpec,
    };
    emit("structure", "Generating walls, RC columns & tie beams");
    const built = generateParametricBuilding(spec);
    emit("validate", "Verifying circulation, stairs & clearances");
    const finalized = finalizeBuilding(built, params.message);
    emit("compile");
    emit("all_done");
    return {
      reply: `Built ${finalized.title} (${finalized.floors[0].width}m × ${finalized.floors[0].height}m, ${finalized.floors.length} floor${finalized.floors.length > 1 ? "s" : ""}) from the approved architectural plan.`,
      action: "replace_building",
      building: finalized,
      mode: "openai",
    };
  }

  emit(
    "analyze",
    images.length > 0
      ? `Inspecting ${images.length} attached reference image${images.length > 1 ? "s" : ""}`
      : phase === "plan"
        ? "Evaluating rooms, circulation, openings & furniture requirements"
        : current
          ? `Parsing edit for ${current.floors.length}-floor plan`
          : "Parsing architectural requirements"
  );

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  let brief: BriefResponsePayload | null = null;
  let usedOpenAi = false;

  if (apiKey) {
    const client = new OpenAI({
      apiKey,
      baseURL: process.env.OPENAI_BASE_URL?.trim() || undefined,
      maxRetries: 0,
      timeout: Number(process.env.OPENAI_TIMEOUT_MS) || 60_000,
    });

    const payloadSummary = JSON.stringify({
      instruction: params.message.trim(),
      activeFloorId,
      hasAttachedImages: images.length > 0,
      currentSummary: current
        ? {
            title: current.title,
            floors: current.floors.map((f) => ({
              id: f.id,
              width: f.width,
              height: f.height,
              rooms: f.rooms.map((r) => r.name),
            })),
          }
        : null,
    });

    const requestBrief = async (withImages: boolean) => {
      const userContent: OpenAI.Chat.Completions.ChatCompletionContentPart[] | string =
        withImages && images.length > 0
          ? [
              { type: "text", text: payloadSummary },
              ...images.map((url) => ({
                type: "image_url" as const,
                image_url: { url },
              })),
            ]
          : payloadSummary;

      const stream = await client.chat.completions.create(
        {
          model: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
          response_format: { type: "json_object" },
          temperature: 0.1,
          stream: true,
          messages: [
            { role: "system", content: BRIEF_SYSTEM_PROMPT },
            { role: "user", content: userContent },
          ],
        },
        { signal: hooks?.signal }
      );

      let rawContent = "";
      let reasoningChars = 0;
      let lastEmitAt = Date.now();
      let lastSection = "";

      for await (const chunk of stream) {
        if (hooks?.signal?.aborted) {
          throw new Error("Generation cancelled.");
        }
        const delta = chunk.choices[0]?.delta as
          | {
              content?: string | null;
              reasoning_content?: string | null;
              reasoning?: string | null;
            }
          | undefined;
        if (!delta) continue;
        if (typeof delta.content === "string" && delta.content.length > 0) {
          rawContent += delta.content;
        }
        const rText =
          typeof delta.reasoning_content === "string"
            ? delta.reasoning_content
            : typeof delta.reasoning === "string"
              ? delta.reasoning
              : "";
        if (rText) reasoningChars += rText.length;

        const detail = describeDraftStreamProgress(rawContent, reasoningChars, 0);
        const sectionKey = detail.split(" (")[0];
        const now = Date.now();
        if (sectionKey !== lastSection || now - lastEmitAt >= 350) {
          lastSection = sectionKey;
          lastEmitAt = now;
          emit("draft", detail);
        }
      }

      return rawContent;
    };

    try {
      emit(
        "draft",
        images.length > 0
          ? "Analyzing attached image(s) & extracting architectural brief"
          : "Extracting architectural brief via OpenAI SDK"
      );
      let rawContent = "";
      try {
        rawContent = await requestBrief(images.length > 0);
      } catch (imgErr) {
        if (hooks?.signal?.aborted || images.length === 0) {
          throw imgErr;
        }
        // Fallback once to text-only if upstream model rejects image_url inputs
        emit("draft", "Retrying architectural brief extraction");
        rawContent = await requestBrief(false);
      }

      if (rawContent) {
        brief = JSON.parse(extractJsonText(rawContent)) as BriefResponsePayload;
        usedOpenAi = true;
      }
    } catch (err) {
      if (hooks?.signal?.aborted) {
        throw err;
      }
      // Silently fall back to deterministic prompt parser so user never sees raw upstream/JSON errors
      brief = null;
    }
  } else {
    emit("draft", "Drafting parametric CAD geometry");
  }

  emit("structure", "Evaluating walls, RC columns & tie beams");
  const built = applyBriefIntent(brief, params.message, current, activeFloorId);

  emit("validate", "Verifying circulation, stairs & clearances");
  const finalized = finalizeBuilding(built.building, params.message);

  if (phase === "plan") {
    const resolvedSpec: ArchitecturalSpec = {
      ...parseSpecFromPrompt(params.message, current),
      ...(brief?.spec ?? {}),
      title: finalized.title,
      width: finalized.floors[0].width,
      height: finalized.floors[0].height,
      floors: finalized.floors.length,
    };
    const plan = summarizeBuildingDesignPlan(resolvedSpec, finalized, built.reply);
    emit("compile", "Preparing architectural review plan");
    emit("all_done");
    return {
      reply: plan.summary,
      action: "propose_plan",
      building: current,
      plan,
      mode: usedOpenAi ? "openai" : "local",
    };
  }

  emit("compile");
  emit("all_done");

  return {
    reply: built.reply,
    action: built.action,
    building: finalized,
    mode: usedOpenAi ? "openai" : "local",
  };
}

export function parseChatRequestBody(raw: unknown):
  | {
      ok: true;
      data: {
        message: string;
        images: string[];
        building: BuildingPlan | null;
        activeFloorId: string;
        phase: ChatPhase;
        approvedSpec?: Partial<ArchitecturalSpec>;
      };
    }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid JSON request body." };
  }
  const body = raw as {
    message?: unknown;
    images?: unknown;
    building?: unknown;
    floorplan?: unknown;
    activeFloorId?: unknown;
    phase?: unknown;
    approvedSpec?: unknown;
  };

  const images = Array.isArray(body.images)
    ? body.images
        .filter(
          (item): item is string =>
            typeof item === "string" &&
            /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(item) &&
            item.length <= 5_500_000
        )
        .slice(0, 4)
    : [];

  const rawText = typeof body.message === "string" ? body.message.trim() : "";
  if (!rawText && images.length === 0) {
    return { ok: false, error: "Message or image attachment is required." };
  }
  const message =
    rawText ||
    "Analyze the attached reference image(s) and draft a matching CAD floorplan.";

  let current: BuildingPlan | null = null;
  if (body.building === null || body.building === undefined) {
    if (body.floorplan) {
      const validF = validateFloorplan(body.floorplan);
      if (!validF.ok) {
        return { ok: false, error: `Invalid current floorplan: ${validF.error}` };
      }
      current = floorplanToBuilding(validF.data);
    }
  } else {
    const validB = validateBuildingPlan(body.building);
    if (!validB.ok) {
      return { ok: false, error: `Invalid current building: ${validB.error}` };
    }
    current = validB.data;
  }

  const activeFloorId =
    current && typeof body.activeFloorId === "string" && body.activeFloorId !== "all"
      ? body.activeFloorId
      : current?.floors[0]?.id ?? "floor-1";

  const phase: ChatPhase = body.phase === "plan" ? "plan" : "build";
  const approvedSpec =
    body.approvedSpec && typeof body.approvedSpec === "object"
      ? (body.approvedSpec as Partial<ArchitecturalSpec>)
      : undefined;

  return {
    ok: true,
    data: {
      message,
      images,
      building: current,
      activeFloorId,
      phase,
      ...(approvedSpec ? { approvedSpec } : {}),
    },
  };
}

// shortcut: In-memory job registry survives client page refreshes on persistent Bun/Node servers; upgrade to Redis/KV for multi-instance serverless deployments.
const globalStore = globalThis as typeof globalThis & {
  __plancraftChatJobs?: Map<string, StoredJobEntry>;
};

function getJobMap(): Map<string, StoredJobEntry> {
  if (!globalStore.__plancraftChatJobs) {
    globalStore.__plancraftChatJobs = new Map<string, StoredJobEntry>();
  }
  return globalStore.__plancraftChatJobs;
}

function pruneExpiredJobs(map: Map<string, StoredJobEntry>): void {
  const cutoff = Date.now() - 30 * 60_000;
  for (const [id, entry] of map.entries()) {
    if (entry.job.status !== "running" && entry.job.updatedAt < cutoff) {
      map.delete(id);
    }
  }
}

export function startChatJobWithTask(params: {
  message: string;
  images?: string[];
  building: BuildingPlan | null;
  activeFloorId: string;
  phase?: ChatPhase;
  approvedSpec?: Partial<ArchitecturalSpec>;
}): { job: ChatJob; done: Promise<void> } {
  const map = getJobMap();
  pruneExpiredJobs(map);

  const now = Date.now();
  const initial = buildSteps("analyze", "Queuing request on drafting server");
  const job: ChatJob = {
    id: `job-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    status: "running",
    startedAt: now,
    updatedAt: now,
    currentStage: initial.stage,
    steps: initial.steps,
  };
  const controller = new AbortController();
  const entry: StoredJobEntry = { job, controller };
  map.set(job.id, entry);

  const done = runFloorplanGeneration(params, {
    signal: controller.signal,
    onStep(stage, steps) {
      if (entry.job.status !== "running") return;
      entry.job.currentStage = stage;
      entry.job.steps = steps;
      entry.job.updatedAt = Date.now();
    },
  })
    .then((result) => {
      if (entry.job.status === "cancelled") return;
      const doneState = buildSteps("all_done");
      entry.job.status = "done";
      entry.job.currentStage = doneState.stage;
      entry.job.steps = doneState.steps;
      entry.job.result = result;
      entry.job.updatedAt = Date.now();
    })
    .catch((err) => {
      if (controller.signal.aborted || entry.job.status === "cancelled") {
        entry.job.status = "cancelled";
        entry.job.currentStage = "Generation stopped";
        entry.job.updatedAt = Date.now();
        return;
      }
      entry.job.status = "error";
      entry.job.currentStage = "Generation failed";
      entry.job.error =
        err instanceof Error ? err.message : "Floorplan generation failed.";
      entry.job.steps = entry.job.steps.map((s) =>
        s.status === "active" ? { ...s, status: "error" } : s
      );
      entry.job.updatedAt = Date.now();
    });

  return { job: structuredClone(job), done };
}

export function startChatJob(params: {
  message: string;
  images?: string[];
  building: BuildingPlan | null;
  activeFloorId: string;
  phase?: ChatPhase;
  approvedSpec?: Partial<ArchitecturalSpec>;
}): ChatJob {
  return startChatJobWithTask(params).job;
}

export function getChatJob(jobId: string): ChatJob | null {
  const entry = getJobMap().get(jobId);
  return entry ? structuredClone(entry.job) : null;
}

export function cancelChatJob(jobId: string): ChatJob | null {
  const entry = getJobMap().get(jobId);
  if (!entry) return null;
  if (entry.job.status === "running") {
    entry.job.status = "cancelled";
    entry.job.currentStage = "Generation stopped";
    entry.job.updatedAt = Date.now();
    entry.controller.abort();
  }
  return structuredClone(entry.job);
}
