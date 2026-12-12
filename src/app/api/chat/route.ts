import OpenAI from "openai";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth";
import {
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
- id, levelName, elevation (0 for 1F, 3.0 for 2F), title, unit: "m", width (>0), height (>0)
- walls: [{ id, x1, y1, x2, y2, thickness, kind: "exterior"|"interior" }] (no corner overlap: horizontal exterior at y=0.1 and y=height-0.1 spanning [0, width]; vertical exterior at x=0.1 and x=width-0.1 spanning [0.2, height-0.2])
- openings: [{ id, wallId, kind: "door"|"window"|"passage", offset, width, swing?: "in-left"|"in-right"|"out-left"|"out-right" }] (must stay within wall length and never overlap on the same wall)
- rooms: [{ id, name, x, y, width, height, notes? }]
- columns: [{ id, x, y, width, depth, label? }] (center x, y; 0.30 x 0.30 m)
- beams: [{ id, x1, y1, x2, y2, width? }]
- slabs: [{ id, x, y, width, height, thicknessMm?, label? }] (optional structural floor/roof slab panels between grid bays, e.g. label: "S-1", thicknessMm: 100)
- grid: { xAxes: [{ label, pos }], yAxes: [{ label, pos }] }
- fixtures: [{ id, kind: "bed"|"sofa"|"dining"|"desk"|"kitchen-counter"|"stove"|"sink"|"toilet"|"shower"|"stairs", x, y, width, height, label?, layout?: "straight"|"u-shaped", direction?: "up"|"down", underLabel? }]

SPATIAL & STRUCTURAL COMMONSENSE RULES (ENFORCED SERVER-SIDE):
1. STRUCTURAL GRID & COLUMNS (NEVER FLOAT COLUMNS INSET FROM WALLS):
   - Perimeter grid axes MUST lie directly on exterior wall centerlines: xAxes[0].pos = 0.10, xAxes[last].pos = width - 0.10, yAxes[0].pos = 0.10, yAxes[last].pos = height - 0.10.
   - Interior grid axes and columns MUST sit directly on interior partition wall centerlines where walls meet — NEVER floating inside rooms, showers, or inside any door, window, or passage opening.
   - Tie beams MUST connect columns directly along those wall/grid centerlines.
2. STAIRS:
   - Always use layout: "u-shaped" (width >= 1.60m, height >= 2.60m) for 3.0m storeys unless a straight >= 3.50m run fits, and leave >= 0.85m clear bottom landing in front of the stair foot (never swing an entry or bedroom door into the stairs).
3. CIRCULATION & LABELS:
   - Every room on a floor MUST have a unique name (e.g., BEDROOM 1, BEDROOM 2, BEDROOM 3 — never duplicate room names).
   - Bedroom and bathroom/CR doors must open onto a central hallway, foyer, or living zone — NEVER directly into a dedicated kitchen.
   - Any HALLWAY / CORRIDOR must be a real central circulation spine serving at least 2 doors (connecting bedrooms/bathroom to the living/entry zone) — NEVER a fake dead-end box carved above a kitchen.
4. FURNITURE & FIXTURE CLEARANCE:
   - Place every fixture strictly inside its room's interior bounds ([room.x + 0.04, room.x + room.width - 0.04]).
   - Account for drawn chairs around dining tables (+0.40 m top & bottom) and desks (+0.45 m bottom).
   - Never overlap walls, structural columns, door swing arcs, or other fixtures (only "sink" and "stove" may sit on top of a "kitchen-counter").`;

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

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

export async function POST(req: Request) {
  const session = await getServerSession(req.headers);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized. Please unlock with your passkey." },
      { status: 401 }
    );
  }

  let body: {
    message?: unknown;
    building?: unknown;
    floorplan?: unknown;
    activeFloorId?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  if (typeof body.message !== "string" || !body.message.trim()) {
    return NextResponse.json({ error: "Message is required." }, { status: 400 });
  }

  let current: BuildingPlan | null = null;
  if (body.building === null || body.building === undefined) {
    if (body.floorplan) {
      const validF = validateFloorplan(body.floorplan);
      if (!validF.ok) {
        return NextResponse.json(
          { error: `Invalid current floorplan: ${validF.error}` },
          { status: 400 }
        );
      }
      current = floorplanToBuilding(validF.data);
    } else {
      current = null;
    }
  } else {
    const validB = validateBuildingPlan(body.building);
    if (!validB.ok) {
      return NextResponse.json(
        { error: `Invalid current building: ${validB.error}` },
        { status: 400 }
      );
    }
    current = validB.data;
  }

  const activeFloorId =
    current && typeof body.activeFloorId === "string" && body.activeFloorId !== "all"
      ? body.activeFloorId
      : current?.floors[0]?.id ?? "floor-1";

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    const result = applyLocalEdit(body.message, current, activeFloorId);
    return NextResponse.json({
      reply: result.reply,
      building: result.building,
      mode: "local" as const,
    });
  }

  try {
    const client = new OpenAI({
      apiKey,
      baseURL: process.env.OPENAI_BASE_URL?.trim() || undefined,
    });

    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: JSON.stringify(
          current
            ? {
                instruction: body.message.trim(),
                activeFloorId,
                currentBuilding: current,
              }
            : {
                instruction: body.message.trim(),
                currentBuilding: null,
                note: "Blank project: return action='replace_building' with a complete, valid BuildingPlan including grid, columns, beams, walls, openings, rooms, and fixtures.",
              }
        ),
      },
    ];

    let lastValidationError = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const completion = await client.chat.completions.create({
        model: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
        response_format: { type: "json_object" },
        temperature: 0.2,
        messages,
      });

      const rawContent = completion.choices[0]?.message?.content;
      if (!rawContent) {
        return NextResponse.json({
          reply: "The AI returned an empty response, so your floorplan was left unchanged.",
          building: current,
          mode: "openai" as const,
        });
      }

      const parsed = JSON.parse(extractJsonText(rawContent)) as AiResponsePayload;
      const action = (typeof parsed.action === "string" ? parsed.action : "update_floor") as AiAction;
      const reply =
        typeof parsed.reply === "string" && parsed.reply.trim()
          ? parsed.reply.trim()
          : "Updated floorplan.";

      const nextTitle =
        typeof parsed.buildingTitle === "string" && parsed.buildingTitle.trim()
          ? parsed.buildingTitle.trim()
          : current?.title ?? "Custom Floorplan";

      // If starting from a blank project (current === null), build a full BuildingPlan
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
            { role: "user", content: "Return action='replace_building' with a complete building: { title, unit: 'm', floors: [...] }." }
          );
          continue;
        }

        const validNew = validateBuildingPlan(candidateBuilding);
        if (!validNew.ok) {
          lastValidationError = `AI building validation failed (${validNew.error}).`;
          messages.push(
            { role: "assistant", content: rawContent },
            { role: "user", content: `Fix this validation error and return valid JSON: ${validNew.error}` }
          );
          continue;
        }

        const snappedFloors = validNew.data.floors.map((fl) =>
          snapStructureToWalls(fl)
        );
        const violations = snappedFloors.flatMap((fl) =>
          checkFloorCollisions(fl).map((v) => `${fl.id}: ${v.reason}`)
        );
        if (violations.length > 0 && attempt === 0) {
          lastValidationError = violations.join(" ");
          messages.push(
            { role: "assistant", content: rawContent },
            {
              role: "user",
              content: `Fix these spatial collisions so no fixture intersects walls, columns, door swings, or other fixtures: ${violations.join(" ")}`,
            }
          );
          continue;
        }

        const sanitizedFloors = snappedFloors.map((fl) =>
          sanitizeCollidingFixtures(fl)
        );
        const removedCount = sanitizedFloors.reduce((s, r) => s + r.removed.length, 0);
        const finalBuilding: BuildingPlan = {
          ...validNew.data,
          floors: sanitizedFloors.map((r) => r.floor),
        };

        return NextResponse.json({
          reply:
            removedCount > 0
              ? `${reply} (Skipped ${removedCount} fixture${removedCount > 1 ? "s" : ""} for wall/door clearance.)`
              : reply,
          action: "replace_building",
          building: finalBuilding,
          mode: "openai" as const,
        });
      }

      if (action === "add_floor") {
        const candidate =
          parsed.floor && typeof parsed.floor === "object"
            ? (parsed.floor as Record<string, unknown>)
            : null;
        if (!candidate) {
          return NextResponse.json({
            reply: "AI did not return a new floor definition; existing floors kept intact.",
            building: current,
            mode: "openai" as const,
          });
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
            { role: "user", content: `Fix this validation error and return valid JSON: ${validNew.error}` }
          );
          continue;
        }

        const snappedFloor = snapStructureToWalls(validNew.data);
        const colViolations = checkFloorCollisions(snappedFloor);
        if (colViolations.length > 0 && attempt === 0) {
          lastValidationError = colViolations.map((v) => v.reason).join(" ");
          messages.push(
            { role: "assistant", content: rawContent },
            {
              role: "user",
              content: `Fix these spatial collisions on the new floor: ${lastValidationError}`,
            }
          );
          continue;
        }

        const sanitized = sanitizeCollidingFixtures(snappedFloor);
        const updatedBuilding: BuildingPlan = {
          ...current,
          title: nextTitle,
          floors: [...structuredClone(current.floors), sanitized.floor],
        };

        return NextResponse.json({
          reply:
            sanitized.removed.length > 0
              ? `${reply} (Skipped ${sanitized.removed.length} fixture${sanitized.removed.length > 1 ? "s" : ""} for clearance.)`
              : reply,
          action,
          building: updatedBuilding,
          mode: "openai" as const,
        });
      }

      if (action === "delete_floor") {
        if (current.floors.length <= 1) {
          return NextResponse.json({
            reply: "Cannot delete the only remaining floor.",
            building: current,
            mode: "openai" as const,
          });
        }
        const targetId =
          typeof parsed.targetFloorId === "string" ? parsed.targetFloorId : activeFloorId;
        const remaining = current.floors.filter((f) => f.id !== targetId);
        if (remaining.length === current.floors.length) {
          return NextResponse.json({
            reply: `Floor "${targetId}" was not found.`,
            building: current,
            mode: "openai" as const,
          });
        }
        return NextResponse.json({
          reply,
          action,
          building: { ...current, title: nextTitle, floors: remaining },
          mode: "openai" as const,
        });
      }

      if (action === "replace_building" && parsed.building) {
        const validReplacement = validateBuildingPlan(parsed.building);
        if (!validReplacement.ok) {
          lastValidationError = `AI building validation failed (${validReplacement.error}).`;
          messages.push(
            { role: "assistant", content: rawContent },
            { role: "user", content: `Fix this validation error and return valid JSON: ${validReplacement.error}` }
          );
          continue;
        }
        const snappedFloors = validReplacement.data.floors.map((fl) =>
          snapStructureToWalls(fl)
        );
        const violations = snappedFloors.flatMap((fl) =>
          checkFloorCollisions(fl).map((v) => `${fl.id}: ${v.reason}`)
        );
        if (violations.length > 0 && attempt === 0) {
          lastValidationError = violations.join(" ");
          messages.push(
            { role: "assistant", content: rawContent },
            {
              role: "user",
              content: `Fix these spatial collisions so no fixture intersects walls, columns, door swings, or other fixtures: ${lastValidationError}`,
            }
          );
          continue;
        }
        const sanitizedFloors = snappedFloors.map((fl) =>
          sanitizeCollidingFixtures(fl)
        );
        const removedCount = sanitizedFloors.reduce((s, r) => s + r.removed.length, 0);
        return NextResponse.json({
          reply:
            removedCount > 0
              ? `${reply} (Skipped ${removedCount} fixture${removedCount > 1 ? "s" : ""} for clearance.)`
              : reply,
          action,
          building: {
            ...validReplacement.data,
            floors: sanitizedFloors.map((r) => r.floor),
          },
          mode: "openai" as const,
        });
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
          { role: "user", content: `Fix this validation error and return valid JSON: ${merged.error}` }
        );
        continue;
      }

      const snappedFloor = snapStructureToWalls(merged.data);
      const colViolations = checkFloorCollisions(snappedFloor);
      if (colViolations.length > 0 && attempt === 0) {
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

      const sanitized = sanitizeCollidingFixtures(snappedFloor);
      const nextFloors = current.floors.map((f, idx) =>
        idx === targetIdx ? sanitized.floor : f
      );

      return NextResponse.json({
        reply:
          sanitized.removed.length > 0
            ? `${reply} (Skipped ${sanitized.removed.length} fixture${sanitized.removed.length > 1 ? "s" : ""} for clearance.)`
            : reply,
        action: "update_floor",
        building: { ...current, title: nextTitle, floors: nextFloors },
        mode: "openai" as const,
      });
    }

    return NextResponse.json({
      reply: `${lastValidationError} Existing floors kept intact.`,
      building: current,
      mode: "openai" as const,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "OpenAI request failed";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
