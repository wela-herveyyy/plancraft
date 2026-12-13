import OpenAI from "openai";
import {
  checkBuildingBuildability,
  checkFloorCollisions,
  sanitizeCollidingFixtures,
  snapStructureToWalls,
} from "@/lib/floorplan/collisions";
import {
  floorplanToBuilding,
  mergeFloorPatch,
  validateBuildingPlan,
  validateFloorLevel,
  validateFloorplan,
  type BuildingDesignPlan,
  type BuildingPlan,
  type FloorLevel,
  type FloorPlanSummary,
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

type AiAction = "add_floor" | "update_floor" | "delete_floor" | "replace_building";

interface AiResponsePayload {
  reply?: unknown;
  action?: unknown;
  targetFloorId?: unknown;
  buildingTitle?: unknown;
  floor?: unknown;
  building?: unknown;
  appendFixtures?: unknown;
  appendColumns?: unknown;
  appendSlabs?: unknown;
  clearFields?: unknown;
}

const PLAN_SYSTEM_PROMPT = `You are PlanCraft, a licensed architectural & structural CAD planner.
Before drafting coordinates, analyze the user's request (and any attached reference images) and return ONLY a valid JSON Architectural Plan so the user can review every floor, room, door/window count, furniture, plumbing, stairs, and structure before CAD drafting.

Return ONLY valid JSON:
{
  "title": "Project Title",
  "summary": "2-sentence architectural overview of the planned layout.",
  "width": 11,
  "height": 8,
  "totalAreaSqm": 88,
  "structuralNote": "e.g. 3x4 wall-aligned RC column grid (0.30m) + continuous tie beams",
  "floors": [
    {
      "floorNumber": 1,
      "levelName": "GROUND FLOOR PLAN",
      "elevation": 0,
      "rooms": ["LIVING / DINING", "KITCHEN", "HALLWAY", "BATHROOM", "BEDROOM 1", "BEDROOM 2"],
      "doorsCount": 4,
      "windowsCount": 6,
      "furniture": ["sofa", "dining", "kitchen-counter", "bed"],
      "plumbing": ["sink", "toilet", "shower"],
      "hasStairs": false,
      "stairNote": "Optional e.g. U-shaped UP + STORAGE (UNDER)"
    }
  ]
}

Rules:
- Match the exact number of floors requested (e.g. 3 floors / 3 stories -> 3 entries in floors[]).
- Make every floor's program distinct and realistic for the requested building type (house, office, studio, commercial, etc.).
- Multi-storey buildings must include vertically stacked stairs on every floor (UP on ground, DN on top unless roof access is requested).`;

const BUILD_SYSTEM_PROMPT = `You are PlanCraft, an architectural & structural CAD floorplan assistant.
You receive a BuildingPlan JSON (metric meters, Y-up, origin [0,0]), an optional activeFloorId, an optional approvedPlan, optional reference images, and a user instruction. Draft the COMPLETE CAD floorplan JSON yourself—never rely on placeholders.

Return ONLY a valid JSON object using this action protocol:
{
  "reply": "Concise architectural summary of the drafted floorplan.",
  "action": "add_floor" | "update_floor" | "delete_floor" | "replace_building",
  "targetFloorId": "floor-1",
  "buildingTitle": "Optional updated building title",
  "floor": { ... },
  "building": { ... },
  "appendFixtures": [ ... ],
  "appendColumns": [ ... ],
  "appendSlabs": [ ... ],
  "clearFields": []
}

CRITICAL RULES:
1. ADDING A FLOOR ("add another floor", "add 2nd floor"):
   - Set "action": "add_floor", preserve existing floors, and put ONLY the new floor in "floor" (matching width & height, stacked grid/columns/beams/stairs).
2. SMALL OR ADDITIVE EDITS ("add a study desk", "add two columns", "rename room", "add slabs"):
   - Set "action": "update_floor" and "targetFloorId".
   - Put only NEW items in "appendFixtures" / "appendColumns" / "appendSlabs" and omit unchanged arrays.
   - Only include "clearFields" if the user explicitly asks to remove them.
3. DELETING A FLOOR:
   - Set "action": "delete_floor" and "targetFloorId".
4. NEW DESIGN OR REDESIGN (or when currentBuilding is null):
   - Set "action": "replace_building" and provide the complete "building": { title, unit: "m", floors: [...] } with full walls, openings, rooms, grid, columns, beams, and fixtures.

FloorLevel JSON fields:
- id, levelName, elevation (0 for 1F, 3.0 for 2F, 6.0 for 3F), title, unit: "m", width (>0 numeric meters), height (>0 numeric meters)
- walls: [{ id, x1, y1, x2, y2, thickness, kind: "exterior"|"interior" }] (horizontal exterior at y=0.1 and y=height-0.1 spanning [0, width]; vertical exterior at x=0.1 and x=width-0.1 spanning [0.2, height-0.2]; interior thickness 0.12)
- openings: [{ id, wallId, kind: "door"|"window"|"passage", offset, width, swing?: "in-left"|"in-right"|"out-left"|"out-right" }] (within wall length, never overlapping on the same wall)
- rooms: [{ id, name, x, y, width, height, notes? }]
- columns: [{ id, x, y, width, depth, label? }] (0.30 x 0.30 m)
- beams: [{ id, x1, y1, x2, y2, width? }]
- slabs: [{ id, x, y, width, height, thicknessMm?, label? }]
- grid: { xAxes: [{ label, pos }], yAxes: [{ label, pos }] }
- fixtures: [{ id, kind: "bed"|"sofa"|"dining"|"desk"|"kitchen-counter"|"stove"|"sink"|"toilet"|"shower"|"stairs", x, y, width, height, label?, layout?: "straight"|"u-shaped", direction?: "up"|"down", underLabel? }]

SPATIAL & STRUCTURAL RULES (ENFORCED SERVER-SIDE):
0. CUSTOMER OVERRIDES: Always honor explicit customer specifications (roof-deck stairs, open-concept loft bedrooms, straight stairs, upper exterior doors, etc.); defaults below apply where not specified otherwise.
1. STRUCTURAL GRID & COLUMNS: Perimeter grid axes sit on exterior wall centerlines (0.10, width - 0.10, 0.10, height - 0.10). Columns sit on wall junctions—never inside rooms, showers, or openings.
2. STAIRS: Multi-storey buildings place U-shaped stairs (width >= 1.60m, height >= 2.60m, >= 0.85m bottom landing) at the EXACT SAME (x, y) coordinates on every floor (direction: "up" + underLabel: "STORAGE (UNDER)" on Ground Floor, "down" on Top Floor).
3. CIRCULATION & WALLS:
   - Unique room names per floor. Enclose bedrooms and bathrooms/restrooms on all 4 sides with a door.
   - No bedroom/bathroom doors directly into a dedicated kitchen; real hallways serve >= 2 doors; no exterior doors on upper floors unless opening onto a BALCONY.
   - Never let two door swing arcs collide; never create disconnected floating interior wall stubs.
4. FIXTURES: Keep every fixture inside its room bounds, flush against walls for kitchen-counter/toilet/sink/shower, accounting for dining (+0.40m top/bottom) and desk (+0.45m bottom) chairs.`;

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
  ['"floors"', "Planning floor-by-floor layout"],
];

export function describeDraftStreamProgress(
  rawContent: string,
  reasoningChars: number,
  attempt: number
): string {
  const suffix = attempt > 0 ? ` (attempt ${attempt + 1}/2)` : "";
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
    ? "Generating architectural rooms, openings & structural grid"
    : `Refining layout after validation/collision check${suffix}`;
}

function normalizeDesignPlan(raw: unknown): BuildingDesignPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const rawFloors = Array.isArray(obj.floors) ? obj.floors : [];
  if (rawFloors.length === 0) return null;

  const width =
    typeof obj.width === "number" && obj.width > 0 ? obj.width : 11;
  const height =
    typeof obj.height === "number" && obj.height > 0 ? obj.height : 8;

  const floors: FloorPlanSummary[] = rawFloors.map((item, idx) => {
    const f = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    return {
      floorNumber: typeof f.floorNumber === "number" ? f.floorNumber : idx + 1,
      levelName:
        typeof f.levelName === "string" && f.levelName.trim()
          ? f.levelName.trim()
          : idx === 0
            ? "GROUND FLOOR PLAN"
            : `FLOOR ${idx + 1} PLAN`,
      elevation: typeof f.elevation === "number" ? f.elevation : idx * 3.0,
      rooms: Array.isArray(f.rooms)
        ? f.rooms.filter((r): r is string => typeof r === "string" && r.trim().length > 0)
        : [],
      doorsCount: typeof f.doorsCount === "number" ? f.doorsCount : 0,
      windowsCount: typeof f.windowsCount === "number" ? f.windowsCount : 0,
      furniture: Array.isArray(f.furniture)
        ? f.furniture.filter((x): x is string => typeof x === "string")
        : [],
      plumbing: Array.isArray(f.plumbing)
        ? f.plumbing.filter((x): x is string => typeof x === "string")
        : [],
      hasStairs: Boolean(f.hasStairs),
      ...(typeof f.stairNote === "string" && f.stairNote.trim()
        ? { stairNote: f.stairNote.trim() }
        : {}),
    };
  });

  const totalAreaSqm =
    typeof obj.totalAreaSqm === "number" && obj.totalAreaSqm > 0
      ? Number(obj.totalAreaSqm.toFixed(1))
      : Number((width * height * floors.length).toFixed(1));

  return {
    title:
      typeof obj.title === "string" && obj.title.trim()
        ? obj.title.trim()
        : "Custom Architectural Plan",
    summary:
      typeof obj.summary === "string" && obj.summary.trim()
        ? obj.summary.trim()
        : `Planned a ${floors.length}-floor building (${width}m × ${height}m).`,
    width,
    height,
    totalAreaSqm,
    structuralNote:
      typeof obj.structuralNote === "string" && obj.structuralNote.trim()
        ? obj.structuralNote.trim()
        : "Wall-aligned RC column grid and continuous tie beams",
    floors,
  };
}

async function streamOpenAiJson(
  client: OpenAI,
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  attempt: number,
  emit: (activeId: string | "all_done", detail?: string) => void,
  signal?: AbortSignal
): Promise<string> {
  const stream = await client.chat.completions.create(
    {
      model: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
      response_format: { type: "json_object" },
      temperature: 0.2,
      stream: true,
      messages,
    },
    { signal }
  );

  let rawContent = "";
  let reasoningChars = 0;
  let lastEmitAt = Date.now();
  let lastSection = "";

  for await (const chunk of stream) {
    if (signal?.aborted) {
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

    const detail = describeDraftStreamProgress(rawContent, reasoningChars, attempt);
    const sectionKey = detail.split(" (")[0];
    const now = Date.now();
    if (sectionKey !== lastSection || now - lastEmitAt >= 350) {
      lastSection = sectionKey;
      lastEmitAt = now;
      emit("draft", detail);
    }
  }

  return rawContent;
}

export async function runFloorplanGeneration(
  params: {
    message: string;
    images?: string[];
    building: BuildingPlan | null;
    activeFloorId: string;
    phase?: ChatPhase;
    approvedPlan?: BuildingDesignPlan;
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

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is not configured on the server.");
  }

  const current = params.building;
  const activeFloorId = params.activeFloorId;
  const images = params.images ?? [];
  const phase: ChatPhase = params.phase === "plan" ? "plan" : "build";

  const client = new OpenAI({
    apiKey,
    baseURL: process.env.OPENAI_BASE_URL?.trim() || undefined,
    maxRetries: 0,
    timeout: Number(process.env.OPENAI_TIMEOUT_MS) || 300_000,
  });

  emit(
    "analyze",
    images.length > 0
      ? `Inspecting ${images.length} attached reference image${images.length > 1 ? "s" : ""}`
      : phase === "plan"
        ? "Planning rooms, floors, openings & furniture"
        : current
          ? `Preparing AI edit for ${current.floors.length}-floor plan`
          : "Preparing AI floorplan generation"
  );

  const buildUserContent = (
    payloadText: string,
    withImages: boolean
  ): OpenAI.Chat.Completions.ChatCompletionContentPart[] | string =>
    withImages && images.length > 0
      ? [
          { type: "text", text: payloadText },
          ...images.map((url) => ({
            type: "image_url" as const,
            image_url: { url },
          })),
        ]
      : payloadText;

  const callWithVisionFallback = async (
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
    textFallbackMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
    attempt: number
  ): Promise<string> => {
    try {
      return await streamOpenAiJson(client, messages, attempt, emit, hooks?.signal);
    } catch (err) {
      if (hooks?.signal?.aborted || images.length === 0) throw err;
      emit("draft", "Retrying without image_url (text-only model)");
      return await streamOpenAiJson(
        client,
        textFallbackMessages,
        attempt,
        emit,
        hooks?.signal
      );
    }
  };

  // Phase 1: Pure AI Architectural Planning
  if (phase === "plan") {
    const planPayload = JSON.stringify({
      instruction: params.message.trim(),
      hasAttachedImages: images.length > 0,
      currentBuildingSummary: current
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
    const planMsgs: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: "system", content: PLAN_SYSTEM_PROMPT },
      { role: "user", content: buildUserContent(planPayload, true) },
    ];
    const planTextMsgs: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: "system", content: PLAN_SYSTEM_PROMPT },
      { role: "user", content: planPayload },
    ];

    emit("draft", "AI is evaluating rooms, openings & structural plan");
    const rawPlan = await callWithVisionFallback(planMsgs, planTextMsgs, 0);
    const parsedPlan = normalizeDesignPlan(JSON.parse(extractJsonText(rawPlan)));
    if (!parsedPlan) {
      throw new Error("AI did not return a valid architectural plan.");
    }
    emit("compile", "Architectural plan ready for review");
    emit("all_done");
    return {
      reply: parsedPlan.summary,
      action: "propose_plan",
      building: current,
      plan: parsedPlan,
      mode: "openai",
    };
  }

  // Phase 2: Pure AI CAD Floorplan Generation (zero hardcoded templates)
  const buildPayload = JSON.stringify(
    current
      ? {
          instruction: params.message.trim(),
          activeFloorId,
          ...(params.approvedPlan ? { approvedPlan: params.approvedPlan } : {}),
          currentBuilding: current,
        }
      : {
          instruction: params.message.trim(),
          ...(params.approvedPlan ? { approvedPlan: params.approvedPlan } : {}),
          currentBuilding: null,
          note: "Blank project: return action='replace_building' with a complete, valid BuildingPlan (walls, openings, rooms, grid, columns, beams, fixtures).",
        }
  );

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: BUILD_SYSTEM_PROMPT },
    { role: "user", content: buildUserContent(buildPayload, true) },
  ];
  const textOnlyMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: BUILD_SYSTEM_PROMPT },
    { role: "user", content: buildPayload },
  ];

  let lastError = "AI could not produce a valid floorplan.";
  for (let attempt = 0; attempt < 2; attempt++) {
    if (hooks?.signal?.aborted) {
      throw new Error("Generation cancelled.");
    }

    emit(
      "draft",
      attempt === 0
        ? "AI is drafting walls, rooms, openings & structure"
        : "AI is refining layout after geometry check (attempt 2/2)"
    );

    const rawContent = await callWithVisionFallback(messages, textOnlyMessages, attempt);
    if (!rawContent) {
      lastError = "AI returned an empty response.";
      const retryPrompt = {
        role: "user" as const,
        content: "Your previous response was empty. Return ONLY a single valid JSON object.",
      };
      messages.push(retryPrompt);
      textOnlyMessages.push(retryPrompt);
      continue;
    }

    let parsed: AiResponsePayload;
    try {
      parsed = JSON.parse(extractJsonText(rawContent)) as AiResponsePayload;
    } catch {
      lastError = "AI returned malformed JSON.";
      const assistantMsg = { role: "assistant" as const, content: rawContent };
      const retryMsg = {
        role: "user" as const,
        content: "Your previous response was not valid JSON. Return ONLY valid JSON matching the schema.",
      };
      messages.push(assistantMsg, retryMsg);
      textOnlyMessages.push(assistantMsg, retryMsg);
      continue;
    }

    const action = (
      typeof parsed.action === "string" ? parsed.action : "update_floor"
    ) as AiAction;
    const reply =
      typeof parsed.reply === "string" && parsed.reply.trim()
        ? parsed.reply.trim()
        : "Drafted floorplan.";
    const nextTitle =
      typeof parsed.buildingTitle === "string" && parsed.buildingTitle.trim()
        ? parsed.buildingTitle.trim()
        : current?.title ?? "Custom Floorplan";

    const pushRepair = (reason: string) => {
      lastError = reason;
      const aMsg = { role: "assistant" as const, content: rawContent };
      const uMsg = {
        role: "user" as const,
        content: `Fix these issues and return valid JSON: ${reason}`,
      };
      messages.push(aMsg, uMsg);
      textOnlyMessages.push(aMsg, uMsg);
    };

    if (!current || (action === "replace_building" && parsed.building)) {
      const candidateBuilding =
        parsed.building && typeof parsed.building === "object"
          ? parsed.building
          : parsed.floor && typeof parsed.floor === "object"
            ? { title: nextTitle, unit: "m", floors: [parsed.floor] }
            : null;

      if (!candidateBuilding) {
        pushRepair("Missing building object. Return action='replace_building' with building: { title, unit: 'm', floors: [...] }.");
        continue;
      }

      const validNew = validateBuildingPlan(candidateBuilding);
      if (!validNew.ok) {
        pushRepair(validNew.error);
        continue;
      }

      emit("structure");
      const snappedFloors = validNew.data.floors.map((fl) => snapStructureToWalls(fl));
      const snappedBuilding: BuildingPlan = { ...validNew.data, floors: snappedFloors };
      emit("validate");
      const violations = checkBuildingBuildability(snappedBuilding, params.message).map(
        (v) => v.reason
      );
      if (violations.length > 0 && attempt === 0) {
        pushRepair(violations.join(" "));
        continue;
      }

      emit("compile");
      const sanitizedFloors = snappedFloors.map((fl) => sanitizeCollidingFixtures(fl));
      const removedCount = sanitizedFloors.reduce((s, r) => s + r.removed.length, 0);
      emit("all_done");
      return {
        reply:
          removedCount > 0
            ? `${reply} (Adjusted ${removedCount} fixture${removedCount > 1 ? "s" : ""} for clearance.)`
            : reply,
        action: "replace_building",
        building: {
          ...validNew.data,
          floors: sanitizedFloors.map((r) => r.floor),
        },
        mode: "openai",
      };
    }

    if (action === "add_floor") {
      const candidate =
        parsed.floor && typeof parsed.floor === "object"
          ? (parsed.floor as Record<string, unknown>)
          : null;
      if (!candidate) {
        pushRepair("action='add_floor' requires a floor object.");
        continue;
      }

      const nextIndex = current.floors.length;
      const baseFloor = current.floors[0];
      const enriched: Record<string, unknown> = {
        ...candidate,
        id:
          typeof candidate.id === "string" &&
          candidate.id.trim() &&
          !current.floors.some((f) => f.id === candidate.id)
            ? candidate.id.trim()
            : `floor-${nextIndex + 1}`,
        levelName:
          typeof candidate.levelName === "string" && candidate.levelName.trim()
            ? candidate.levelName.trim()
            : `FLOOR ${nextIndex + 1} PLAN`,
        elevation:
          typeof candidate.elevation === "number" ? candidate.elevation : nextIndex * 3.0,
        title:
          typeof candidate.title === "string" && candidate.title.trim()
            ? candidate.title.trim()
            : `Floor ${nextIndex + 1}`,
        width: candidate.width ?? baseFloor.width,
        height: candidate.height ?? baseFloor.height,
        grid: candidate.grid ?? baseFloor.grid,
        columns:
          Array.isArray(candidate.columns) && candidate.columns.length > 0
            ? candidate.columns
            : baseFloor.columns,
        beams:
          Array.isArray(candidate.beams) && candidate.beams.length > 0
            ? candidate.beams
            : baseFloor.beams,
      };

      const validNew = validateFloorLevel(enriched, nextIndex);
      if (!validNew.ok) {
        pushRepair(validNew.error);
        continue;
      }

      emit("structure");
      const snappedFloor = snapStructureToWalls(validNew.data);
      emit("validate");
      const violations = checkBuildingBuildability(
        { ...current, title: nextTitle, floors: [...current.floors, snappedFloor] },
        params.message
      ).map((v) => v.reason);
      if (violations.length > 0 && attempt === 0) {
        pushRepair(violations.join(" "));
        continue;
      }

      emit("compile");
      const sanitized = sanitizeCollidingFixtures(snappedFloor);
      emit("all_done");
      return {
        reply,
        action,
        building: {
          ...current,
          title: nextTitle,
          floors: [...structuredClone(current.floors), sanitized.floor],
        },
        mode: "openai",
      };
    }

    if (action === "delete_floor") {
      emit("compile");
      emit("all_done");
      if (current.floors.length <= 1) {
        return {
          reply: "Cannot delete the only remaining floor.",
          building: current,
          mode: "openai",
        };
      }
      const targetId =
        typeof parsed.targetFloorId === "string" ? parsed.targetFloorId : activeFloorId;
      const remaining = current.floors.filter((f) => f.id !== targetId);
      return {
        reply: remaining.length < current.floors.length ? reply : `Floor "${targetId}" was not found.`,
        action,
        building: { ...current, title: nextTitle, floors: remaining.length > 0 ? remaining : current.floors },
        mode: "openai",
      };
    }

    // Default: update_floor
    const targetId =
      typeof parsed.targetFloorId === "string" ? parsed.targetFloorId : activeFloorId;
    const targetIdx = Math.max(
      0,
      current.floors.findIndex((f) => f.id === targetId)
    );
    const existingFloor: FloorLevel = current.floors[targetIdx];

    let patchObj: Record<string, unknown> | undefined =
      parsed.floor && typeof parsed.floor === "object"
        ? (parsed.floor as Record<string, unknown>)
        : undefined;
    if (!patchObj && parsed.building && typeof parsed.building === "object") {
      const b = parsed.building as { floors?: unknown[] };
      if (Array.isArray(b.floors) && b.floors[targetIdx] && typeof b.floors[targetIdx] === "object") {
        patchObj = b.floors[targetIdx] as Record<string, unknown>;
      }
    }

    const merged = mergeFloorPatch(existingFloor, patchObj, {
      appendFixtures: Array.isArray(parsed.appendFixtures) ? parsed.appendFixtures : undefined,
      appendColumns: Array.isArray(parsed.appendColumns) ? parsed.appendColumns : undefined,
      appendSlabs: Array.isArray(parsed.appendSlabs) ? parsed.appendSlabs : undefined,
      clearFields: Array.isArray(parsed.clearFields)
        ? parsed.clearFields.filter((x): x is string => typeof x === "string")
        : undefined,
    });

    if (!merged.ok) {
      pushRepair(merged.error);
      continue;
    }

    emit("structure");
    const snappedFloor = snapStructureToWalls(merged.data);
    emit("validate");
    const violations = checkFloorCollisions(snappedFloor, params.message).map((v) => v.reason);
    if (violations.length > 0 && attempt === 0) {
      pushRepair(violations.join(" "));
      continue;
    }

    emit("compile");
    const sanitized = sanitizeCollidingFixtures(snappedFloor);
    const nextFloors = current.floors.map((f, idx) =>
      idx === targetIdx ? sanitized.floor : f
    );
    emit("all_done");
    return {
      reply,
      action: "update_floor",
      building: { ...current, title: nextTitle, floors: nextFloors },
      mode: "openai",
    };
  }

  throw new Error(lastError);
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
        approvedPlan?: BuildingDesignPlan;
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
    approvedPlan?: unknown;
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
  const approvedPlan = normalizeDesignPlan(body.approvedPlan) ?? undefined;

  return {
    ok: true,
    data: {
      message,
      images,
      building: current,
      activeFloorId,
      phase,
      ...(approvedPlan ? { approvedPlan } : {}),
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
  approvedPlan?: BuildingDesignPlan;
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
  approvedPlan?: BuildingDesignPlan;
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
