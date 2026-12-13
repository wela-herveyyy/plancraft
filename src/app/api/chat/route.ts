import OpenAI from "openai";
import type { ChatCompletionMessageParam, ChatCompletionTool } from "openai/resources/chat/completions";
import { NextResponse } from "next/server";
import {
  auditGeometry,
  createEmptyDocument,
  createEmptyMemory,
  executeCommands,
  inspectDrawing,
  parseCliScript,
  syncProjectMemory,
} from "@/lib/cad/engine";
import type {
  BuildingDesignPlan,
  CadCommandInput,
  CadDocument,
  ProjectMemory,
} from "@/lib/cad/types";

export const maxDuration = 120;

const DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

const CAD_TOOLS: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "execute_commands",
      description:
        "Execute one or more CAD commands on the active drawing. Supports architectural commands (new_drawing, set_title, add_floor, set_active_floor, delete_floor, clear_floor, layer, wall, door, window, passage, room, column, beam, slab, grid, stairs, fixture, dim) and raw 2D CAD primitives (line, polyline, rect, circle, arc, text, hatch, move, erase). Batch related commands together for speed.",
      parameters: {
        type: "object",
        properties: {
          commands: {
            type: "array",
            items: {
              type: "object",
              properties: {
                cmd: { type: "string" },
                floorId: { type: "string" },
                params: { type: "object", additionalProperties: true },
              },
              required: ["cmd"],
            },
          },
        },
        required: ["commands"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_cli_script",
      description:
        "Run a multi-line AutoCAD/CADcraft-style CLI script (WALL, DOOR, WINDOW, PASSAGE, ROOM, COLUMN, BEAM, STAIR, FIXTURE, LINE, RECT, CIRCLE, TEXT, DIM, MOVE, ERASE, FLOOR ADD, CLEAR).",
      parameters: {
        type: "object",
        properties: {
          floorId: { type: "string" },
          script: { type: "string" },
        },
        required: ["script"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "inspect_drawing",
      description:
        "Inspect the current CAD document: floors, walls, openings, rooms, columns, fixtures, entity handles, and spatial anchors (stair shaft, column grid, wet zones).",
      parameters: {
        type: "object",
        properties: {
          floorId: { type: "string" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "audit_geometry",
      description:
        "Run an advisory geometry check for overlapping openings, columns inside door swings, overlapping fixtures, or unaligned multi-storey stairs. Returns warnings so you can decide what to fix.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "save_project_memory",
      description:
        "Save persistent architectural memory for this project (design intent, structural strategy, stair shaft strategy, planned future floors, or user preferences) so future turns—such as adding Floor 2, 3, or N—stay coherent.",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string" },
          notes: {
            type: "array",
            items: { type: "string" },
          },
        },
      },
    },
  },
];

function buildSystemPrompt(doc: CadDocument, memory: ProjectMemory, approvedPlan?: BuildingDesignPlan): string {
  const anchors = memory.anchors;
  const memoryBlock = JSON.stringify(
    {
      summary: memory.summary || "(none yet)",
      notes: memory.notes,
      footprint: anchors.footprint,
      gridX: anchors.gridX,
      gridY: anchors.gridY,
      columnCount: anchors.columnPoints.length,
      stairs: anchors.stairs,
      wetZones: anchors.wetZones,
      floors: anchors.floorSummaries,
    },
    null,
    2
  );

  return `You are PlanCraft CAD Agent — an expert architect and AutoCAD/CADcraft drafter operating a live 2D CAD engine via tools.

COORDINATE SYSTEM:
- Units: metres (m), right-handed Cartesian (x right, y up, origin 0,0 at bottom-left of each floor).
- Exterior walls typically sit along y=0.1 (south), y=H-0.1 (north), x=0.1 (west), x=W-0.1 (east) with thickness=0.20; interior partitions use thickness=0.12.
- Every entity gets a handle (e.g. W1, O2, R3, C4, F5, L6) you can reference in door/window wallHandle, move, or erase.

WORKFLOW (LIKE CADCRAFT MCP):
1. You have full creative architectural freedom. Design realistic, well-proportioned spaces using architectural commands AND/OR raw 2D CAD primitives (line, polyline, rect, circle, arc, text, hatch, dim) whenever custom geometry helps.
2. Batch commands cleanly in execute_commands (e.g., first structure + walls + openings, then rooms + stairs + plumbing + furniture + dimensions).
3. For doors/windows, pass the exact wallHandle returned by your wall commands (or assign explicit handles like "w-south", "w-north", "w-bed1" in wall params so you can attach openings in the same batch!).
4. After drafting, call audit_geometry (and inspect_drawing if needed) to review your work and fix any real issues by handle with move/erase/execute_commands.
5. Call save_project_memory whenever you establish or update the building's design concept, stair shaft location, structural grid, or planned upper floors.

MULTI-FLOOR MEMORY & CONTINUITY:
- When adding Floor 2, Floor 3, ..., Floor N later:
  - Call add_floor with copyStructure: true (or match the exact gridX/gridY/columnPoints from Project Memory below).
  - Align the upper floor's stair shaft directly over Floor 1's stair coordinates (from Project Memory \`stairs\`) and set direction="down" on the top floor (or "up"/"down" appropriately for intermediate floors).
  - Stack bathrooms/kitchens near \`wetZones\` when practical for plumbing risers.
  - Do NOT erase existing floors unless the user asks to start over or redesign from scratch.

CURRENT PROJECT MEMORY & SPATIAL ANCHORS:
${memoryBlock}

ACTIVE FLOOR: ${doc.activeFloorId}
${approvedPlan ? `\nAPPROVED ARCHITECTURAL PLAN TO BUILD:\n${JSON.stringify(approvedPlan, null, 2)}` : ""}

When finished drafting and verifying, reply concisely summarizing what you built or updated (include key dimensions, rooms, and stair/column alignment).`;
}

const PLAN_SYSTEM_PROMPT = `You are PlanCraft Architect. Return ONLY valid JSON (no markdown fences) proposing a structured multi-floor architectural plan matching:
{
  "title": "string",
  "summary": "string",
  "width": number,
  "height": number,
  "totalAreaSqm": number,
  "structuralNote": "string",
  "floors": [
    {
      "floorNumber": number,
      "levelName": "string",
      "rooms": ["string"],
      "doorsCount": number,
      "windowsCount": number,
      "furniture": ["string"],
      "plumbing": ["string"],
      "hasStairs": boolean,
      "stairNote": "string"
    }
  ]
}`;

function getOpenAIClient() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const baseURL = process.env.OPENAI_BASE_URL || undefined;
  return new OpenAI({ apiKey, ...(baseURL ? { baseURL } : {}) });
}

function summarizeCommands(commands: CadCommandInput[]): string {
  const counts = new Map<string, number>();
  for (const c of commands) {
    const k = c.cmd.toLowerCase();
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([k, n]) => (n > 1 ? `${k}×${n}` : k))
    .join(", ");
}

export async function POST(req: Request) {
  const client = getOpenAIClient();
  if (!client) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY is not configured on the server." },
      { status: 500 }
    );
  }

  let body: {
    message?: string;
    images?: unknown[];
    phase?: "plan" | "build";
    approvedPlan?: BuildingDesignPlan;
    doc?: CadDocument;
    memory?: ProjectMemory;
    history?: { role: "user" | "assistant"; text: string }[];
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const images = Array.isArray(body.images)
    ? body.images
        .filter((x): x is string => typeof x === "string" && DATA_IMAGE_RE.test(x))
        .slice(0, 4)
    : [];
  const rawMessage = typeof body.message === "string" ? body.message.trim() : "";
  const message =
    rawMessage ||
    (images.length > 0
      ? "Analyze the attached reference image(s) and draft a matching CAD floorplan."
      : "");
  if (!message) {
    return NextResponse.json({ error: "Message or image is required." }, { status: 400 });
  }

  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const phase = body.phase === "plan" ? "plan" : "build";
  let doc: CadDocument =
    body.doc && Array.isArray(body.doc.floors) ? structuredClone(body.doc) : createEmptyDocument();
  let memory: ProjectMemory = syncProjectMemory(body.memory ?? createEmptyMemory(), doc);

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      try {
        // Optional Plan-First phase
        if (phase === "plan") {
          send("status", { text: "Drafting architectural plan proposal..." });
          const completion = await client.chat.completions.create({
            model,
            temperature: 0.3,
            messages: [
              { role: "system", content: PLAN_SYSTEM_PROMPT },
              {
                role: "user",
                content: `Project memory:\n${JSON.stringify(memory.anchors)}\n\nRequest: ${message}`,
              },
            ],
          });
          const text = completion.choices[0]?.message?.content?.trim() || "";
          const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
          const plan = JSON.parse(cleaned) as BuildingDesignPlan;
          send("plan", { plan });
          send("done", {
            reply: `Prepared architectural plan for **${plan.title}** (${plan.floors.length} floor${plan.floors.length > 1 ? "s" : ""}, ${plan.totalAreaSqm} m²). Review and click **Approve & Build CAD** when ready.`,
            doc,
            memory,
            plan,
          });
          controller.close();
          return;
        }

        // Real-time CADcraft tool-calling agent loop
        send("status", { text: "Planning CAD layers & geometry..." });

        const recentHistory: ChatCompletionMessageParam[] = (body.history ?? [])
          .slice(-6)
          .map((h) => ({
            role: h.role,
            content: h.text,
          }));

        const buildUserContent = (includeImages: boolean): ChatCompletionMessageParam => {
          if (!includeImages || images.length === 0) {
            return { role: "user", content: message };
          }
          return {
            role: "user",
            content: [
              { type: "text", text: message },
              ...images.map((url) => ({
                type: "image_url" as const,
                image_url: { url },
              })),
            ],
          };
        };

        const messages: ChatCompletionMessageParam[] = [
          { role: "system", content: buildSystemPrompt(doc, memory, body.approvedPlan) },
          ...recentHistory,
          buildUserContent(true),
        ];

        const MAX_TURNS = 10;
        let finalReply = "";
        let visionFallbackUsed = false;

        for (let turn = 0; turn < MAX_TURNS; turn++) {
          let completion;
          try {
            completion = await client.chat.completions.create({
              model,
              temperature: 0.2,
              tools: CAD_TOOLS,
              tool_choice: "auto",
              messages,
            });
          } catch (err) {
            if (!visionFallbackUsed && images.length > 0) {
              visionFallbackUsed = true;
              messages[messages.length - 1] = buildUserContent(false);
              send("status", { text: "Model rejected image input — continuing in text mode..." });
              completion = await client.chat.completions.create({
                model,
                temperature: 0.2,
                tools: CAD_TOOLS,
                tool_choice: "auto",
                messages,
              });
            } else {
              throw err;
            }
          }

          const choice = completion.choices[0];
          const assistantMsg = choice?.message;
          if (!assistantMsg) break;

          const toolCalls = assistantMsg.tool_calls ?? [];
          if (toolCalls.length === 0) {
            finalReply = assistantMsg.content?.trim() || "CAD blueprint updated.";
            break;
          }

          messages.push(assistantMsg);

          for (const tc of toolCalls) {
            if (tc.type !== "function") continue;
            const fnName = tc.function.name;
            let args: Record<string, unknown> = {};
            try {
              args = JSON.parse(tc.function.arguments || "{}");
            } catch {
              args = {};
            }

            if (fnName === "execute_commands") {
              const commands = Array.isArray(args.commands)
                ? (args.commands as CadCommandInput[])
                : [];
              const summary = summarizeCommands(commands) || "no-op";
              send("status", { text: `Drawing: ${summary}` });
              const { doc: nextDoc, results } = executeCommands(doc, commands);
              doc = nextDoc;
              memory = syncProjectMemory(memory, doc);
              const okCount = results.filter((r) => r.ok).length;
              send("tool", {
                name: "execute_commands",
                summary: `${summary} (${okCount}/${results.length} ok)`,
                ok: okCount === results.length,
              });
              send("doc", { doc, memory });
              messages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify({
                  okCount,
                  total: results.length,
                  activeFloorId: doc.activeFloorId,
                  results: results.slice(0, 60),
                }),
              });
            } else if (fnName === "run_cli_script") {
              const script = typeof args.script === "string" ? args.script : "";
              const floorId = typeof args.floorId === "string" ? args.floorId : undefined;
              const cmds = parseCliScript(script, floorId);
              const summary = summarizeCommands(cmds) || "script";
              send("status", { text: `Running CAD script: ${summary}` });
              const { doc: nextDoc, results } = executeCommands(doc, cmds);
              doc = nextDoc;
              memory = syncProjectMemory(memory, doc);
              const okCount = results.filter((r) => r.ok).length;
              send("tool", {
                name: "run_cli_script",
                summary: `${summary} (${okCount}/${results.length} ok)`,
                ok: okCount === results.length,
              });
              send("doc", { doc, memory });
              messages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify({ okCount, total: results.length, results: results.slice(0, 60) }),
              });
            } else if (fnName === "inspect_drawing") {
              const floorId = typeof args.floorId === "string" ? args.floorId : undefined;
              send("status", { text: "Inspecting drawing entities & spatial anchors..." });
              const snapshot = inspectDrawing(doc, floorId);
              send("tool", {
                name: "inspect_drawing",
                summary: `${snapshot.floorCount} floor(s), ${snapshot.floors.reduce((a, f) => a + f.entityCount, 0)} entities`,
                ok: true,
              });
              messages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify(snapshot),
              });
            } else if (fnName === "audit_geometry") {
              send("status", { text: "Auditing geometry & multi-floor alignment..." });
              const issues = auditGeometry(doc);
              send("tool", {
                name: "audit_geometry",
                summary: issues.length === 0 ? "0 issues found" : `${issues.length} advisory note(s)`,
                ok: true,
              });
              messages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify({ issueCount: issues.length, issues }),
              });
            } else if (fnName === "save_project_memory") {
              const nextSummary =
                typeof args.summary === "string" && args.summary.trim()
                  ? args.summary.trim()
                  : memory.summary;
              const incomingNotes = Array.isArray(args.notes)
                ? args.notes.filter((n): n is string => typeof n === "string" && n.trim().length > 0)
                : [];
              const mergedNotes = Array.from(new Set([...memory.notes, ...incomingNotes])).slice(-20);
              memory = syncProjectMemory(
                { ...memory, summary: nextSummary, notes: mergedNotes },
                doc
              );
              send("tool", {
                name: "save_project_memory",
                summary: `Saved ${mergedNotes.length} project memory note(s)`,
                ok: true,
              });
              send("doc", { doc, memory });
              messages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify({ saved: true, summary: memory.summary, notesCount: memory.notes.length }),
              });
            } else {
              messages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify({ error: `Unknown tool ${fnName}` }),
              });
            }
          }
        }

        memory = syncProjectMemory(memory, doc);
        send("done", {
          reply: finalReply || "CAD blueprint updated.",
          doc,
          memory,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "CAD agent failed.";
        send("error", { message: msg });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
