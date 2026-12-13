import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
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
import { renderAsciiBlueprint } from "@/lib/cad/render";
import type {
  BuildingDesignPlan,
  CadCommandInput,
  CadDocument,
  ProjectMemory,
} from "@/lib/cad/types";

export const maxDuration = 120;

const DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

const VALID_CAD_COMMANDS = [
  "new_drawing",
  "set_title",
  "add_floor",
  "set_active_floor",
  "delete_floor",
  "clear_floor",
  "layer",
  "wall",
  "door",
  "window",
  "passage",
  "room",
  "column",
  "beam",
  "slab",
  "grid",
  "stairs",
  "fixture",
  "dim",
  "line",
  "polyline",
  "rect",
  "circle",
  "arc",
  "text",
  "hatch",
  "move",
  "erase",
] as const;

const CAD_TOOLS: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "execute_commands",
      description:
        "Execute a batch of CAD commands on the drawing. ONLY use valid `cmd` values from the enum. Assign explicit `handle` strings (e.g. 'w-south', 'st-1') so doors/windows can reference wallHandle in the same batch, and so you can move/erase entities later.",
      parameters: {
        type: "object",
        properties: {
          commands: {
            type: "array",
            items: {
              type: "object",
              properties: {
                cmd: { type: "string", enum: [...VALID_CAD_COMMANDS] },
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
        "Run a multi-line AutoCAD/CADcraft CLI script (WALL, DOOR, WINDOW, PASSAGE, ROOM, COLUMN, BEAM, STAIR, FIXTURE, LINE, RECT, CIRCLE, TEXT, DIM, MOVE, ERASE, FLOOR ADD, CLEAR).",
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
        "Inspect all floors, entity handles, coordinates, and spatial anchors when you need more detail than the compact prompt summary.",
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
        "Check for overlapping openings, columns inside doors, overlapping fixtures, fixtures sticking outside exterior walls, or unaligned multi-storey stairs.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "render_blueprint",
      description:
        "Render a 2D ASCII spatial preview of the active floor (walls #, doors D, windows W, stairs S, columns C, fixtures f) so you can visually inspect your blueprint just like CADcraft render.",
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
      name: "save_project_memory",
      description:
        "Save persistent project memory (design summary & notes) so future floors (Floor 2..N) stay coherent.",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string" },
          notes: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
];

function buildSystemPrompt(
  doc: CadDocument,
  memory: ProjectMemory,
  approvedPlan?: BuildingDesignPlan
): string {
  const anchors = memory.anchors;
  const currentFloors = inspectDrawing(doc).floors;

  return `You are PlanCraft CAD Agent — an expert architect and AutoCAD/CADcraft drafter operating a live 2D CAD engine via tools.

COORDINATE SYSTEM:
- Metres (m), right-handed (x right, y up, origin 0,0 at bottom-left of each floor).
- Exterior walls along y=0.1 (south), y=H-0.1 (north), x=0.1 (west), x=W-0.1 (east), thickness=0.20; interior partitions thickness=0.12.
- Keep ALL rooms, stairs, and fixtures strictly INSIDE exterior walls (0.2 <= x, x+width <= W-0.2, 0.2 <= y, y+height <= H-0.2).

CADCRAFT GRID-FIRST ARCHITECTURAL PROTOCOL (FOLLOW THIS ORDER):
1. LOCK A REGULAR STRUCTURAL BAY GRID FIRST: Divide width W into 2–3 bays (3.5–4.5m) and height H into 2–3 bays (3.0–4.0m). Place \`grid\` axes (A,B,C... and 1,2,3...), place RC \`column\` (0.30×0.30m) at EVERY grid intersection, and run \`beam\` along gridlines.
2. OPEN-PLAN PUBLIC ZONES, ENCLOSED PRIVATE/WET ZONES: Keep public zones (FOYER, LIVING, DINING, KITCHEN) open between structural bays using overhead beams instead of unnecessary solid walls! Only enclose private/wet rooms (BEDROOMS, BATHROOM, POWDER ROOM, STAIR SHAFT) with interior walls aligned to gridlines or bay subdivisions.
3. GUARANTEED WALKABILITY & CLEARANCES:
   - EVERY room must be reachable on foot from the exterior entry door (or upper-floor stair landing) via doors, passages, or open bays — NEVER trap a room behind solid walls.
   - Adding a hallway means carving a real non-overlapping corridor (>=1.1m wide) with walls & doors — NEVER slap a "HALLWAY" room label on top of an existing room.
   - Keep every fixture (fridge, sofa, bed, dining chairs) clear of all 90° door swing arcs!
   - Stack wet rooms (Powder Room / Bathroom / Kitchen) on shared wet walls for clean plumbing risers.
4. ANTIGRAVITY CADCRAFT 2-PASS DRAFT → RENDER → FIX LOOP:
   - Pass 1 (\`execute_commands\`): Draft layer-by-layer in one clean batch: \`grid\` → \`column\` → \`beam\` → \`wall\` (with explicit handles) → \`door\`/\`window\` → \`room\` → \`stairs\` → \`fixture\`.
   - Visually inspect BOTH the \`visualPreview\` 2D map AND \`auditIssues\` returned automatically by \`execute_commands\`.
   - Pass 2 (\`execute_commands\`): If you spot ANY visual flaw or \`auditIssues\` (trapped room, door swing clash, overlapping rooms, stair protruding outside walls), fix the exact handles with \`move\` / \`erase\` / \`execute_commands\` (never leave defects unfixed!) + call \`save_project_memory\`.

COMPACT BAY-GRID REFERENCE EXAMPLE (8m × 9m Floor 1):
- Grid X: A=0.1, B=4.0, C=7.9 | Grid Y: 1=0.1, 2=3.0, 3=6.0, 4=8.9 (12 columns at intersections)
- Public open flow: LIVING (0.2,0.2, 3.7×5.7) ↔ FOYER (4.0,0.2, 3.8×2.7, entry door on south wall) ↔ DINING (0.2,6.0, 3.7×2.8) ↔ KITCHEN (4.0,6.1, 3.8×2.7, rear door on north wall)
- Enclosed core in Bay B–C / 2–3: U-STAIR (4.1,3.05, 2.05×2.85, u-shape, up) + POWDER ROOM (6.26,3.06, 1.54×2.82, door on south wall y=3.0 from Foyer, toilet+sink clear of door swing)

COMMAND PARAMS CHEATSHEET (for execute_commands):
- new_drawing: { title, width, height, levelName }
- add_floor: { id?, levelName, width?, height?, elevation?, copyStructure?: true }
- clear_floor: { width?, height?, levelName? }
- wall: { handle?, x1, y1, x2, y2, kind: "exterior"|"interior", thickness? }
- door: { handle?, wallHandle, offset, width, swing: "in-left"|"in-right"|"out-left"|"out-right" }
- window: { handle?, wallHandle, offset, width }
- passage: { handle?, wallHandle, offset, width }
- room: { handle?, name, x, y, width, height }
- column: { handle?, x, y, width?, depth?, label? }
- beam: { handle?, x1, y1, x2, y2, width? }
- slab: { handle?, x, y, width, height, thicknessMm?, label? }
- grid: { handle?, orientation: "x"|"y", pos, label }
- stairs: { handle?, x, y, width, height, layout: "u-shape"|"straight", direction: "up"|"down", underLabel? }
- fixture: { handle?, kind: "bed"|"sofa"|"dining"|"desk"|"kitchen-counter"|"stove"|"sink"|"fridge"|"toilet"|"shower"|"tub"|"wardrobe", x, y, width, height, label? }
- Raw 2D CAD: line, polyline, rect, circle, arc, text, hatch, dim, move ({ handles, dx, dy }), erase ({ handles }).

MULTI-FLOOR CONTINUITY:
- When adding Floor 2..N, call \`add_floor\` with \`copyStructure: true\` and align stairs directly over Floor 1's stair shaft from Project Memory, and stack bathrooms near \`wetZones\`.

PROJECT MEMORY:
${JSON.stringify({ summary: memory.summary, notes: memory.notes, anchors }, null, 2)}

CURRENT DRAWING STATE (ACTIVE FLOOR: ${doc.activeFloorId}):
${JSON.stringify(currentFloors)}
${approvedPlan ? `\nAPPROVED PLAN:\n${JSON.stringify(approvedPlan)}` : ""}`;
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

/**
 * Streams one chat completion turn with `stream: true` while emitting live SSE
 * heartbeats/progress so Vercel never kills an idle connection.
 */
async function streamCompletionTurn(
  client: OpenAI,
  params: {
    model: string;
    messages: ChatCompletionMessageParam[];
    tools: ChatCompletionTool[];
    toolChoice: "auto" | "required";
    onProgress: (text: string) => void;
  }
): Promise<{ content: string; toolCalls: ChatCompletionMessageToolCall[] }> {
  const completionStream = await client.chat.completions.create({
    model: params.model,
    temperature: 0.2,
    stream: true,
    tools: params.tools,
    tool_choice: params.toolChoice,
    messages: params.messages,
  });

  let content = "";
  let reasoningChars = 0;
  let lastEmit = 0;
  const tcMap = new Map<
    number,
    { id: string; name: string; arguments: string }
  >();

  for await (const chunk of completionStream) {
    const delta = chunk.choices[0]?.delta as
      | (typeof chunk.choices[0]["delta"] & { reasoning_content?: string; reasoning?: string })
      | undefined;
    if (!delta) continue;

    if (typeof delta.reasoning_content === "string") reasoningChars += delta.reasoning_content.length;
    if (typeof delta.reasoning === "string") reasoningChars += delta.reasoning.length;
    if (typeof delta.content === "string") content += delta.content;

    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0;
        const cur = tcMap.get(idx) ?? { id: tc.id || `call_${idx}`, name: "", arguments: "" };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.arguments += tc.function.arguments;
        tcMap.set(idx, cur);
      }
    }

    const now = Date.now();
    if (now - lastEmit > 700) {
      lastEmit = now;
      if (tcMap.size > 0) {
        const first = [...tcMap.values()][0];
        const argKb = (first.arguments.length / 1000).toFixed(1);
        params.onProgress(`Drafting ${first.name || "CAD commands"} (${argKb}k chars)…`);
      } else if (reasoningChars > 0) {
        params.onProgress(`Reasoning through layout (${(reasoningChars / 1000).toFixed(1)}k chars)…`);
      } else if (content.length > 0) {
        params.onProgress("Writing summary…");
      }
    }
  }

  const toolCalls: ChatCompletionMessageToolCall[] = [...tcMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, v]) => Boolean(v.name))
    .map(([, v]) => ({
      id: v.id,
      type: "function" as const,
      function: { name: v.name, arguments: v.arguments },
    }));

  return { content: content.trim(), toolCalls };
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
      ? "Analyze the attached reference image(s) and fix or draft the matching CAD floorplan."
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

      // Keepalive comment every 8s so proxies/Vercel never close an active stream
      const keepalive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          // ignore if already closed
        }
      }, 8000);

      try {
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
            reply: `Prepared architectural plan for ${plan.title} (${plan.floors.length} floor${plan.floors.length > 1 ? "s" : ""}, ${plan.totalAreaSqm} m²). Review and click Approve & Build CAD when ready.`,
            doc,
            memory,
            plan,
          });
          return;
        }

        send("status", { text: "Planning CAD commands..." });

        // Filter out unhelpful placeholder messages from history
        const recentHistory: ChatCompletionMessageParam[] = (body.history ?? [])
          .filter((h) => h.text && h.text !== "CAD blueprint updated.")
          .slice(-4)
          .map((h) => ({ role: h.role, content: h.text }));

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

        const isPureQuestion =
          /^(what|how many|tell me|explain|list|show me)\b/i.test(message) &&
          !/\b(add|fix|move|delete|erase|draw|design|create|build|update|change|make|resize|rename|floor)\b/i.test(
            message
          );

        const startedAt = Date.now();
        const MAX_TURNS = 5;
        let finalReply = "";
        let visionFallbackUsed = false;
        let executedSummaryParts: string[] = [];

        for (let turn = 0; turn < MAX_TURNS; turn++) {
          const toolChoice: "auto" | "required" =
            turn === 0 && !isPureQuestion ? "required" : "auto";

          let turnResult: { content: string; toolCalls: ChatCompletionMessageToolCall[] };
          try {
            turnResult = await streamCompletionTurn(client, {
              model,
              messages,
              tools: CAD_TOOLS,
              toolChoice,
              onProgress: (txt) => send("status", { text: txt }),
            });
          } catch (err) {
            if (!visionFallbackUsed && images.length > 0) {
              visionFallbackUsed = true;
              messages[messages.length - 1] = buildUserContent(false);
              send("status", { text: "Model rejected image input — continuing in text mode..." });
              turnResult = await streamCompletionTurn(client, {
                model,
                messages,
                tools: CAD_TOOLS,
                toolChoice,
                onProgress: (txt) => send("status", { text: txt }),
              });
            } else {
              throw err;
            }
          }

          if (turnResult.toolCalls.length === 0) {
            finalReply = turnResult.content;
            break;
          }

          messages.push({
            role: "assistant",
            content: turnResult.content || null,
            tool_calls: turnResult.toolCalls,
          });

          for (const tc of turnResult.toolCalls) {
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
              send("status", { text: `Applying: ${summary}` });
              const { doc: nextDoc, results } = executeCommands(doc, commands);
              doc = nextDoc;
              memory = syncProjectMemory(memory, doc);
              const okCount = results.filter((r) => r.ok).length;
              const failed = results.filter((r) => !r.ok);
              const auditIssues = auditGeometry(doc);
              executedSummaryParts.push(`${summary} (${okCount}/${results.length})`);
              send("tool", {
                name: "execute_commands",
                summary: `${summary} (${okCount}/${results.length} ok${auditIssues.length > 0 ? ` · ${auditIssues.length} issue(s)` : ""})`,
                ok: okCount === results.length && results.length > 0,
              });
              send("doc", { doc, memory });
              messages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify({
                  okCount,
                  total: results.length,
                  activeFloorId: doc.activeFloorId,
                  ...(failed.length > 0 ? { errors: failed.slice(0, 15) } : {}),
                  auditIssues,
                  visualPreview: renderAsciiBlueprint(doc, doc.activeFloorId),
                  results: results.slice(0, 30),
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
              const auditIssues = auditGeometry(doc);
              executedSummaryParts.push(`${summary} (${okCount}/${results.length})`);
              send("tool", {
                name: "run_cli_script",
                summary: `${summary} (${okCount}/${results.length} ok${auditIssues.length > 0 ? ` · ${auditIssues.length} issue(s)` : ""})`,
                ok: okCount === results.length && results.length > 0,
              });
              send("doc", { doc, memory });
              messages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify({
                  okCount,
                  total: results.length,
                  auditIssues,
                  results: results.slice(0, 40),
                }),
              });
            } else if (fnName === "inspect_drawing") {
              const floorId = typeof args.floorId === "string" ? args.floorId : undefined;
              send("status", { text: "Inspecting drawing entities..." });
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
              send("status", { text: "Auditing geometry & bounds..." });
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
            } else if (fnName === "render_blueprint") {
              const floorId = typeof args.floorId === "string" ? args.floorId : doc.activeFloorId;
              send("status", { text: "Rendering 2D blueprint preview for visual check..." });
              const visualPreview = renderAsciiBlueprint(doc, floorId);
              send("tool", {
                name: "render_blueprint",
                summary: `Visual check on ${floorId}`,
                ok: true,
              });
              messages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify({ floorId, visualPreview }),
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
                summary: `Saved ${mergedNotes.length} note(s)`,
                ok: true,
              });
              send("doc", { doc, memory });
              messages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify({ saved: true }),
              });
            } else {
              messages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify({ error: `Unknown tool ${fnName}` }),
              });
            }
          }

          // Finish cleanly before serverless timeout if we already executed CAD commands
          if (executedSummaryParts.length > 0 && Date.now() - startedAt > 50_000) {
            finalReply = `Applied CAD updates: ${executedSummaryParts.join(" · ")}.`;
            break;
          }
        }

        memory = syncProjectMemory(memory, doc);

        if (!finalReply && executedSummaryParts.length === 0) {
          send("error", {
            message: "The AI returned no CAD commands for that request. Try specifying what to add or move.",
          });
          return;
        }

        send("done", {
          reply: finalReply || `Applied CAD updates: ${executedSummaryParts.join(" · ")}.`,
          doc,
          memory,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "CAD agent failed.";
        send("error", { message: msg });
      } finally {
        clearInterval(keepalive);
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
