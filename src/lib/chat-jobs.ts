import OpenAI from "openai";
import {
  checkBuildingBuildability,
  checkFloorCollisions,
  sanitizeCollidingFixtures,
  snapStructureToWalls,
} from "@/lib/floorplan/collisions";
import { applyLocalEdit } from "@/lib/floorplan/local-editor";
import {
  floorplanToBuilding,
  mergeFloorPatch,
  validateBuildingPlan,
  validateFloorLevel,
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

export interface ChatJobResult {
  reply: string;
  action?: string;
  building: BuildingPlan | null;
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

const SYSTEM_PROMPT = `You are PlanCraft, an architectural & structural CAD floorplan assistant.
You receive a BuildingPlan JSON (metric meters, Y-up, origin [0,0]) containing "floors" (an array of FloorLevel objects), an optional activeFloorId, and a user instruction.

Return ONLY a valid JSON object using this action protocol:
{
  "reply": "Concise architectural summary of the change.",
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

CRITICAL RULES (MUST OBEY):
1. ADDING A FLOOR ("add another floor", "add 2nd floor", "make a second floor with 3 bedrooms"):
   - ALWAYS set "action": "add_floor".
   - NEVER erase, modify, or replace existing floors in building.floors!
   - Put ONLY the NEW floor in "floor" (e.g. id: "floor-2", levelName: "SECOND FLOOR PLAN (3 BEDROOMS)", elevation: 3.0, same width & height as Floor 1, plus stacked grid/columns/beams and full walls/openings/rooms/fixtures/stairs).
2. SMALL OR ADDITIVE EDITS ("surprise me", "add a study desk", "add two columns", "rename room", "add a balcony"):
   - Set "action": "update_floor" and "targetFloorId" to the floor being edited.
   - To ADD furniture/fixtures without losing existing ones, put only the NEW items in "appendFixtures" (each with unique id, kind, x, y, width, height) and omit "floor.fixtures".
   - To ADD columns without losing existing ones, put only the NEW columns in "appendColumns" (each with unique id, x, y, width, depth) and omit "floor.columns".
   - To ADD structural slabs without losing existing ones, put only the NEW slabs in "appendSlabs" (each with unique id, x, y, width, height, thicknessMm?, label?) and omit "floor.slabs".
   - NEVER drop existing "columns", "beams", "slabs", "grid", or "fixtures". Only include "clearFields": ["columns", "beams"] if the user explicitly asks to remove them.
3. DELETING A FLOOR:
   - Set "action": "delete_floor" and "targetFloorId".
4. BLANK PROJECT OR FULL BUILDING REDESIGN ("replace everything", "start over", or when currentBuilding is null):
   - Set "action": "replace_building" and provide the complete "building": { title, unit: "m", floors: [...] } including walls, openings, rooms, grid, columns, beams, and fixtures.

FloorLevel JSON fields:
- id, levelName, elevation (0 for 1F, 3.0 for 2F), title, unit: "m", width (>0 numeric meters, required on every floor), height (>0 numeric meters, required on every floor)
- walls: [{ id, x1, y1, x2, y2, thickness, kind: "exterior"|"interior" }] (no corner overlap: horizontal exterior at y=0.1 and y=height-0.1 spanning [0, width]; vertical exterior at x=0.1 and x=width-0.1 spanning [0.2, height-0.2])
- openings: [{ id, wallId, kind: "door"|"window"|"passage", offset, width, swing?: "in-left"|"in-right"|"out-left"|"out-right" }] (must stay within wall length and never overlap on the same wall)
- rooms: [{ id, name, x, y, width, height, notes? }]
- columns: [{ id, x, y, width, depth, label? }] (center x, y; 0.30 x 0.30 m)
- beams: [{ id, x1, y1, x2, y2, width? }]
- slabs: [{ id, x, y, width, height, thicknessMm?, label? }] (optional structural floor/roof slab panels between grid bays, e.g. label: "S-1", thicknessMm: 100)
- grid: { xAxes: [{ label, pos }], yAxes: [{ label, pos }] }
- fixtures: [{ id, kind: "bed"|"sofa"|"dining"|"desk"|"kitchen-counter"|"stove"|"sink"|"toilet"|"shower"|"stairs", x, y, width, height, label?, layout?: "straight"|"u-shaped", direction?: "up"|"down", underLabel? }]

SPATIAL & STRUCTURAL COMMONSENSE RULES (ENFORCED SERVER-SIDE):
0. CUSTOMER OVERRIDES: Always honor explicit customer specifications (e.g. stairs to roof deck, open-concept loft bedrooms, straight stairs, or upper-floor external doors); default rules below apply wherever the customer did not specify otherwise.
1. STRUCTURAL GRID & COLUMNS (NEVER FLOAT COLUMNS INSET FROM WALLS):
   - Perimeter grid axes MUST lie directly on exterior wall centerlines: xAxes[0].pos = 0.10, xAxes[last].pos = width - 0.10, yAxes[0].pos = 0.10, yAxes[last].pos = height - 0.10.
   - Interior grid axes and columns MUST sit directly on interior partition wall centerlines where walls meet — NEVER floating inside rooms, showers, or inside any door, window, or passage opening.
   - Tie beams MUST connect columns directly along those wall/grid centerlines.
2. STAIRS:
   - Always use layout: "u-shaped" (width >= 1.60m, height >= 2.60m) for 3.0m storeys unless a straight >= 3.50m run fits, and leave >= 0.85m clear bottom landing in front of the stair foot (never swing an entry or bedroom door into the stairs).
   - For multi-storey buildings, place the U-shaped stair at the EXACT SAME (x, y) coordinates on EVERY floor (direction: "up" + underLabel: "STORAGE (UNDER)" on Ground Floor, direction: "down" on Top Floor — never "Stairs to roof" and never a separate room for under-stair storage).
3. CIRCULATION & LABELS:
   - Every room on a floor MUST have a unique name (e.g., BEDROOM 1, BEDROOM 2, BEDROOM 3 — never duplicate room names).
   - Every BEDROOM and BATHROOM / T&B / CR MUST be enclosed by walls on all 4 sides with a door (never leave a bathroom or bedroom open to dining or hallway).
   - Bedroom and bathroom/CR doors must open onto a central hallway, foyer, or living zone — NEVER directly into a dedicated kitchen.
   - Any HALLWAY / CORRIDOR must be a real central circulation spine serving at least 2 doors (connecting bedrooms/bathroom to the living/entry zone) — NEVER a fake dead-end box carved above a kitchen.
   - Upper floors (elevation > 0) MUST NOT have an exterior door on an outer wall unless opening onto a BALCONY room.
   - Never let two door swing arcs collide (e.g. front entry door and bathroom door); separate door positions or swing one inward.
   - Never leave disconnected floating wall stubs; every interior wall segment must connect cleanly to another wall.
4. FURNITURE & FIXTURE CLEARANCE:
   - Place every fixture strictly inside its room's interior bounds ([room.x + 0.04, room.x + room.width - 0.04]).
   - Place wall-mounted fixtures (kitchen-counter, toilet, sink, shower) flush against a wall (0.04–0.10 m gap), never floating in the middle of the room.
   - Account for drawn chairs around dining tables (+0.40 m top & bottom) and desks (+0.45 m bottom).
   - Never overlap walls, structural columns, door swing arcs, or other fixtures (only "sink" and "stove" may sit on top of a "kitchen-counter").`;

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
    ? "Generating architectural rooms, openings & structural grid"
    : `Refining layout after validation/collision check${suffix}`;
}

export async function runFloorplanGeneration(
  params: {
    message: string;
    building: BuildingPlan | null;
    activeFloorId: string;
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

  emit(
    "analyze",
    current
      ? `Applying request to ${current.floors.length}-floor plan`
      : "Preparing blank architectural sheet"
  );

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    emit("draft", "Synthesizing layout with local drafting engine");
    emit("structure");
    emit("validate");
    const result = applyLocalEdit(params.message, current, activeFloorId);
    emit("compile");
    emit("all_done");
    return {
      reply: result.reply,
      building: result.building,
      mode: "local",
    };
  }

  const client = new OpenAI({
    apiKey,
    baseURL: process.env.OPENAI_BASE_URL?.trim() || undefined,
    maxRetries: 0,
    timeout: Number(process.env.OPENAI_TIMEOUT_MS) || 300_000,
  });

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: JSON.stringify(
        current
          ? {
              instruction: params.message.trim(),
              activeFloorId,
              currentBuilding: current,
            }
          : {
              instruction: params.message.trim(),
              currentBuilding: null,
              note: "Blank project: return action='replace_building' with a complete, valid BuildingPlan including width, height, grid, columns, beams, walls, openings, rooms, and fixtures.",
            }
      ),
    },
  ];

  let lastValidationError = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (hooks?.signal?.aborted) {
      throw new Error("Generation cancelled.");
    }

    emit(
      "draft",
      attempt === 0
        ? "Generating architectural rooms, openings & structural grid"
        : `Refining layout after validation/collision check (attempt ${attempt + 1}/3)`
    );

    const stream = await client.chat.completions.create(
      {
        model: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
        response_format: { type: "json_object" },
        temperature: 0.2,
        stream: true,
        messages,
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
      if (rText) {
        reasoningChars += rText.length;
      }

      const detail = describeDraftStreamProgress(rawContent, reasoningChars, attempt);
      const sectionKey = detail.split(" (")[0];
      const now = Date.now();
      if (sectionKey !== lastSection || now - lastEmitAt >= 350) {
        lastSection = sectionKey;
        lastEmitAt = now;
        emit("draft", detail);
      }
    }

    if (!rawContent) {
      lastValidationError = "Empty AI response.";
      if (attempt < 2) {
        messages.push({
          role: "user",
          content:
            "Your previous response was empty. Return ONLY a single valid JSON object matching the schema.",
        });
        continue;
      }
      break;
    }

    let parsed: AiResponsePayload;
    try {
      parsed = JSON.parse(extractJsonText(rawContent)) as AiResponsePayload;
    } catch {
      lastValidationError = "Invalid JSON returned by AI.";
      if (attempt < 2) {
        messages.push(
          { role: "assistant", content: rawContent },
          {
            role: "user",
            content:
              "Your previous response was not valid JSON. Return ONLY a single valid JSON object matching the schema.",
          }
        );
        continue;
      }
      break;
    }
    const action = (
      typeof parsed.action === "string" ? parsed.action : "update_floor"
    ) as AiAction;
    const reply =
      typeof parsed.reply === "string" && parsed.reply.trim()
        ? parsed.reply.trim()
        : "Updated floorplan.";

    const nextTitle =
      typeof parsed.buildingTitle === "string" && parsed.buildingTitle.trim()
        ? parsed.buildingTitle.trim()
        : current?.title ?? "Custom Floorplan";

    if (!current) {
      const candidateBuilding =
        parsed.building && typeof parsed.building === "object"
          ? parsed.building
          : parsed.floor && typeof parsed.floor === "object"
            ? { title: nextTitle, unit: "m", floors: [parsed.floor] }
            : null;

      if (!candidateBuilding) {
        lastValidationError = "AI did not return a BuildingPlan for the blank project.";
        messages.push(
          { role: "assistant", content: rawContent },
          {
            role: "user",
            content:
              "Return action='replace_building' with a complete building: { title, unit: 'm', floors: [...] }.",
          }
        );
        continue;
      }

      const validNew = validateBuildingPlan(candidateBuilding);
      if (!validNew.ok) {
        lastValidationError = `AI building validation failed (${validNew.error}).`;
        messages.push(
          { role: "assistant", content: rawContent },
          {
            role: "user",
            content: `Fix this validation error and return valid JSON: ${validNew.error}`,
          }
        );
        continue;
      }

      emit("structure");
      const snappedFloors = validNew.data.floors.map((fl) =>
        snapStructureToWalls(fl)
      );
      emit("validate");
      const candidateForCheck: BuildingPlan = {
        ...validNew.data,
        floors: snappedFloors,
      };
      const violations = checkBuildingBuildability(
        candidateForCheck,
        params.message
      ).map((v) => v.reason);
      if (violations.length > 0 && attempt < 2) {
        lastValidationError = violations.join(" ");
        messages.push(
          { role: "assistant", content: rawContent },
          {
            role: "user",
            content: `Fix these architectural, stair, circulation, or spatial violations so the building is buildable: ${lastValidationError}`,
          }
        );
        continue;
      }

      emit("compile");
      const sanitizedFloors = snappedFloors.map((fl) =>
        sanitizeCollidingFixtures(fl)
      );
      const removedCount = sanitizedFloors.reduce((s, r) => s + r.removed.length, 0);
      emit("all_done");
      return {
        reply:
          removedCount > 0
            ? `${reply} (Skipped ${removedCount} fixture${removedCount > 1 ? "s" : ""} for wall/door clearance.)`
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
        emit("all_done");
        return {
          reply: "AI did not return a new floor definition; existing floors kept intact.",
          building: current,
          mode: "openai",
        };
      }

      const nextIndex = current.floors.length;
      const baseFloor = current.floors[0];
      const sameFootprint =
        candidate.width === undefined ||
        candidate.height === undefined ||
        (Number(candidate.width) === baseFloor.width &&
          Number(candidate.height) === baseFloor.height);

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
        grid: candidate.grid ?? (sameFootprint ? baseFloor.grid : undefined),
        columns:
          Array.isArray(candidate.columns) && candidate.columns.length > 0
            ? candidate.columns
            : sameFootprint
              ? baseFloor.columns
              : [],
        beams:
          Array.isArray(candidate.beams) && candidate.beams.length > 0
            ? candidate.beams
            : sameFootprint
              ? baseFloor.beams
              : [],
      };

      const validNew = validateFloorLevel(enriched, nextIndex);
      if (!validNew.ok) {
        lastValidationError = `New floor validation failed (${validNew.error}).`;
        messages.push(
          { role: "assistant", content: rawContent },
          {
            role: "user",
            content: `Fix this validation error and return valid JSON: ${validNew.error}`,
          }
        );
        continue;
      }

      emit("structure");
      const snappedFloor = snapStructureToWalls(validNew.data);
      emit("validate");
      const candidateBuilding: BuildingPlan = {
        ...current,
        title: nextTitle,
        floors: [...current.floors, snappedFloor],
      };
      const colViolations = checkBuildingBuildability(
        candidateBuilding,
        params.message
      );
      if (colViolations.length > 0 && attempt < 2) {
        lastValidationError = colViolations.map((v) => v.reason).join(" ");
        messages.push(
          { role: "assistant", content: rawContent },
          {
            role: "user",
            content: `Fix these architectural, stair, circulation, or spatial violations on the added floor: ${lastValidationError}`,
          }
        );
        continue;
      }

      emit("compile");
      const sanitized = sanitizeCollidingFixtures(snappedFloor);
      emit("all_done");
      return {
        reply:
          sanitized.removed.length > 0
            ? `${reply} (Skipped ${sanitized.removed.length} fixture${sanitized.removed.length > 1 ? "s" : ""} for clearance.)`
            : reply,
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
      if (remaining.length === current.floors.length) {
        return {
          reply: `Floor "${targetId}" was not found.`,
          building: current,
          mode: "openai",
        };
      }
      return {
        reply,
        action,
        building: { ...current, title: nextTitle, floors: remaining },
        mode: "openai",
      };
    }

    if (action === "replace_building" && parsed.building) {
      const validReplacement = validateBuildingPlan(parsed.building);
      if (!validReplacement.ok) {
        lastValidationError = `AI building validation failed (${validReplacement.error}).`;
        messages.push(
          { role: "assistant", content: rawContent },
          {
            role: "user",
            content: `Fix this validation error and return valid JSON: ${validReplacement.error}`,
          }
        );
        continue;
      }
      emit("structure");
      const snappedFloors = validReplacement.data.floors.map((fl) =>
        snapStructureToWalls(fl)
      );
      emit("validate");
      const candidateReplacement: BuildingPlan = {
        ...validReplacement.data,
        floors: snappedFloors,
      };
      const violations = checkBuildingBuildability(
        candidateReplacement,
        params.message
      ).map((v) => v.reason);
      if (violations.length > 0 && attempt < 2) {
        lastValidationError = violations.join(" ");
        messages.push(
          { role: "assistant", content: rawContent },
          {
            role: "user",
            content: `Fix these architectural, stair, circulation, or spatial violations so the building is buildable: ${lastValidationError}`,
          }
        );
        continue;
      }
      emit("compile");
      const sanitizedFloors = snappedFloors.map((fl) =>
        sanitizeCollidingFixtures(fl)
      );
      const removedCount = sanitizedFloors.reduce((s, r) => s + r.removed.length, 0);
      emit("all_done");
      return {
        reply:
          removedCount > 0
            ? `${reply} (Skipped ${removedCount} fixture${removedCount > 1 ? "s" : ""} for clearance.)`
            : reply,
        action,
        building: {
          ...validReplacement.data,
          floors: sanitizedFloors.map((r) => r.floor),
        },
        mode: "openai",
      };
    }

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
      lastValidationError = `AI floor update validation failed (${merged.error}).`;
      messages.push(
        { role: "assistant", content: rawContent },
        {
          role: "user",
          content: `Fix this validation error and return valid JSON: ${merged.error}`,
        }
      );
      continue;
    }

    emit("structure");
    const snappedFloor = snapStructureToWalls(merged.data);
    emit("validate");
    const colViolations = checkFloorCollisions(snappedFloor, params.message);
    if (colViolations.length > 0 && attempt < 2) {
      lastValidationError = colViolations.map((v) => v.reason).join(" ");
      messages.push(
        { role: "assistant", content: rawContent },
        {
          role: "user",
          content: `Fix these spatial collisions so no fixture intersects walls, columns, door swings, or other fixtures: ${lastValidationError}`,
        }
      );
      continue;
    }

    emit("compile");
    const sanitized = sanitizeCollidingFixtures(snappedFloor);
    const nextFloors = current.floors.map((f, idx) =>
      idx === targetIdx ? sanitized.floor : f
    );
    emit("all_done");
    return {
      reply:
        sanitized.removed.length > 0
          ? `${reply} (Skipped ${sanitized.removed.length} fixture${sanitized.removed.length > 1 ? "s" : ""} for clearance.)`
          : reply,
      action: "update_floor",
      building: { ...current, title: nextTitle, floors: nextFloors },
      mode: "openai",
    };
  }

  emit("structure");
  emit("validate");
  emit("compile");
  const fallback = applyLocalEdit(params.message, current, activeFloorId);
  emit("all_done");
  return {
    reply: fallback.reply,
    action: current ? "update_floor" : "replace_building",
    building: fallback.building,
    mode: "local",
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

export function parseChatRequestBody(raw: unknown):
  | {
      ok: true;
      data: { message: string; building: BuildingPlan | null; activeFloorId: string };
    }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid JSON request body." };
  }
  const body = raw as {
    message?: unknown;
    building?: unknown;
    floorplan?: unknown;
    activeFloorId?: unknown;
  };
  if (typeof body.message !== "string" || !body.message.trim()) {
    return { ok: false, error: "Message is required." };
  }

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

  return {
    ok: true,
    data: {
      message: body.message.trim(),
      building: current,
      activeFloorId,
    },
  };
}

export function startChatJobWithTask(params: {
  message: string;
  building: BuildingPlan | null;
  activeFloorId: string;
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
  building: BuildingPlan | null;
  activeFloorId: string;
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
