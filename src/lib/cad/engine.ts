import {
  DEFAULT_LAYERS,
  type CadCommandInput,
  type CadCommandResult,
  type CadDocument,
  type CadEntity,
  type CadFloor,
  type CadLayerName,
  type DoorSwing,
  type FixtureEntity,
  type FixtureKind,
  type GeometryIssue,
  type OpeningEntity,
  type OpeningKind,
  type ProjectMemory,
  type RoomEntity,
  type SpatialAnchors,
  type WallEntity,
} from "./types";

const HANDLE_PREFIX: Record<CadEntity["type"], string> = {
  wall: "W",
  opening: "O",
  room: "R",
  column: "C",
  beam: "B",
  slab: "S",
  fixture: "F",
  grid: "G",
  line: "L",
  polyline: "PL",
  rect: "RC",
  circle: "CI",
  arc: "A",
  text: "T",
  hatch: "H",
  dim: "D",
};

const FIXTURE_KINDS = new Set<FixtureKind>([
  "bed",
  "sofa",
  "dining",
  "desk",
  "kitchen-counter",
  "stove",
  "sink",
  "fridge",
  "toilet",
  "shower",
  "tub",
  "wardrobe",
  "stairs",
]);

const PLUMBING_KINDS = new Set<FixtureKind>(["toilet", "sink", "shower", "tub"]);

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toNum(v: unknown, fallback = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const m = v.trim().match(/-?\d+(?:\.\d+)?/);
    if (m) {
      const n = Number(m[0]);
      if (Number.isFinite(n)) return n;
    }
  }
  return fallback;
}

function toStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v.trim() : fallback;
}

function defaultLayerForEntity(type: CadEntity["type"], sub?: string): CadLayerName {
  switch (type) {
    case "wall":
      return "A-WALL";
    case "opening":
      return sub === "window" ? "A-WIND" : "A-DOOR";
    case "room":
      return "A-ANNO";
    case "column":
      return "S-COLS";
    case "beam":
      return "S-BEAM";
    case "slab":
      return "S-SLAB";
    case "grid":
      return "S-GRID";
    case "dim":
      return "A-DIM";
    case "hatch":
      return "A-WALL-HATCH";
    case "text":
      return "A-ANNO";
    case "fixture":
      if (sub === "stairs") return "A-STAIR";
      if (sub && PLUMBING_KINDS.has(sub as FixtureKind)) return "A-PLMB";
      return "A-FURN";
    default:
      return "0";
  }
}

export function createFloor(
  id: string,
  levelName: string,
  elevation = 0,
  width = 12,
  height = 9
): CadFloor {
  return {
    id,
    levelName,
    elevation,
    width,
    height,
    entities: [],
  };
}

export function createEmptyDocument(title = "Untitled Blueprint"): CadDocument {
  const f1 = createFloor("floor-1", "GROUND FLOOR PLAN", 0, 12, 9);
  return {
    title,
    unit: "m",
    layers: structuredClone(DEFAULT_LAYERS),
    floors: [f1],
    activeFloorId: f1.id,
    nextHandleSeq: 1,
  };
}

export function createEmptyMemory(): ProjectMemory {
  return {
    summary: "",
    notes: [],
    anchors: {
      footprint: null,
      gridX: [],
      gridY: [],
      columnPoints: [],
      stairs: [],
      wetZones: [],
      floorSummaries: [],
    },
    updatedAt: Date.now(),
  };
}

function allocHandle(doc: CadDocument, type: CadEntity["type"], requested?: string): string {
  if (requested) {
    const clean = requested.replace(/^#/, "").trim();
    if (clean) return clean;
  }
  const h = `${HANDLE_PREFIX[type]}${doc.nextHandleSeq}`;
  doc.nextHandleSeq += 1;
  return h;
}

function getFloor(doc: CadDocument, floorId?: string): CadFloor {
  const id = floorId || doc.activeFloorId;
  const found = doc.floors.find((f) => f.id === id);
  if (found) return found;
  if (doc.floors.length === 0) {
    const f = createFloor("floor-1", "GROUND FLOOR PLAN", 0, 12, 9);
    doc.floors.push(f);
    doc.activeFloorId = f.id;
    return f;
  }
  return doc.floors[0];
}

function ensureLayer(doc: CadDocument, name: CadLayerName, color?: string): void {
  const existing = doc.layers.find((l) => l.name.toUpperCase() === name.toUpperCase());
  if (!existing) {
    doc.layers.push({ name, color: color || "#cbd5e1", visible: true });
  } else if (color) {
    existing.color = color;
  }
}

function recomputeFloorBounds(floor: CadFloor): void {
  let maxX = 0;
  let maxY = 0;
  for (const e of floor.entities) {
    switch (e.type) {
      case "wall":
      case "beam":
      case "line":
      case "dim":
        maxX = Math.max(maxX, e.x1, e.x2);
        maxY = Math.max(maxY, e.y1, e.y2);
        break;
      case "room":
      case "slab":
      case "fixture":
      case "rect":
      case "hatch":
        maxX = Math.max(maxX, e.x + e.width);
        maxY = Math.max(maxY, e.y + e.height);
        break;
      case "column":
        maxX = Math.max(maxX, e.x + e.width / 2);
        maxY = Math.max(maxY, e.y + e.depth / 2);
        break;
      case "circle":
      case "arc":
        maxX = Math.max(maxX, e.cx + e.r);
        maxY = Math.max(maxY, e.cy + e.r);
        break;
      case "polyline":
        for (const [px, py] of e.points) {
          maxX = Math.max(maxX, px);
          maxY = Math.max(maxY, py);
        }
        break;
      case "text":
        maxX = Math.max(maxX, e.x);
        maxY = Math.max(maxY, e.y);
        break;
      default:
        break;
    }
  }
  if (maxX > 0.5) floor.width = Math.max(round2(maxX), floor.width);
  if (maxY > 0.5) floor.height = Math.max(round2(maxY), floor.height);
}

function upsertEntity(floor: CadFloor, entity: CadEntity): void {
  const idx = floor.entities.findIndex((e) => e.handle === entity.handle);
  if (idx >= 0) {
    floor.entities[idx] = entity;
  } else {
    floor.entities.push(entity);
  }
  recomputeFloorBounds(floor);
}

function translateEntity(e: CadEntity, dx: number, dy: number): CadEntity {
  const c = structuredClone(e);
  switch (c.type) {
    case "wall":
    case "beam":
    case "line":
    case "dim":
      c.x1 = round2(c.x1 + dx);
      c.y1 = round2(c.y1 + dy);
      c.x2 = round2(c.x2 + dx);
      c.y2 = round2(c.y2 + dy);
      break;
    case "room":
    case "column":
    case "slab":
    case "fixture":
    case "rect":
    case "hatch":
    case "text":
      c.x = round2(c.x + dx);
      c.y = round2(c.y + dy);
      break;
    case "circle":
    case "arc":
      c.cx = round2(c.cx + dx);
      c.cy = round2(c.cy + dy);
      break;
    case "polyline":
      c.points = c.points.map(([px, py]) => [round2(px + dx), round2(py + dy)]);
      break;
    case "grid":
      c.pos = round2(c.pos + (c.orientation === "x" ? dx : dy));
      break;
    case "opening":
      c.offset = round2(Math.max(0, c.offset + dx));
      break;
  }
  return c;
}

export function executeCommand(
  inputDoc: CadDocument,
  command: CadCommandInput
): { doc: CadDocument; result: CadCommandResult } {
  const doc = structuredClone(inputDoc);
  const cmd = command.cmd.trim().toLowerCase();
  const p = command.params ?? {};

  // Document-level commands
  if (cmd === "new_drawing" || cmd === "clear_all") {
    const title = toStr(p.title, doc.title || "Untitled Blueprint");
    const width = Math.max(2, toNum(p.width, 12));
    const height = Math.max(2, toNum(p.height, 9));
    const levelName = toStr(p.levelName, "GROUND FLOOR PLAN");
    const fresh = createEmptyDocument(title);
    fresh.floors[0].width = width;
    fresh.floors[0].height = height;
    fresh.floors[0].levelName = levelName;
    return {
      doc: fresh,
      result: { ok: true, cmd, message: `Initialized "${title}" (${width}m × ${height}m).`, floorId: fresh.activeFloorId },
    };
  }

  if (cmd === "set_title") {
    const title = toStr(p.title);
    if (!title) return { doc, result: { ok: false, cmd, message: "Missing title." } };
    doc.title = title;
    return { doc, result: { ok: true, cmd, message: `Renamed drawing to "${title}".` } };
  }

  if (cmd === "layer" || cmd === "layer.new") {
    const name = toStr(p.name) as CadLayerName;
    if (!name) return { doc, result: { ok: false, cmd, message: "Missing layer name." } };
    const color = toStr(p.color) || undefined;
    ensureLayer(doc, name, color);
    if (typeof p.visible === "boolean") {
      const l = doc.layers.find((x) => x.name.toUpperCase() === name.toUpperCase());
      if (l) l.visible = p.visible;
    }
    return { doc, result: { ok: true, cmd, message: `Layer ${name} ready.` } };
  }

  if (cmd === "add_floor" || cmd === "floor.add") {
    const idx = doc.floors.length + 1;
    const id = toStr(p.id, `floor-${idx}`);
    const levelName = toStr(
      p.levelName,
      idx === 1 ? "GROUND FLOOR PLAN" : `FLOOR ${idx} PLAN`
    );
    const prevFloor = doc.floors[doc.floors.length - 1];
    const width = Math.max(2, toNum(p.width, prevFloor?.width ?? 12));
    const height = Math.max(2, toNum(p.height, prevFloor?.height ?? 9));
    const elevation = toNum(p.elevation, (idx - 1) * 3);
    const existing = doc.floors.find((f) => f.id === id);
    if (existing) {
      doc.activeFloorId = existing.id;
      return { doc, result: { ok: true, cmd, message: `Switched to existing floor ${existing.id}.`, floorId: existing.id } };
    }
    const floor = createFloor(id, levelName, elevation, width, height);
    if (p.copyStructure && prevFloor) {
      for (const e of prevFloor.entities) {
        if (e.type === "column" || e.type === "grid" || e.type === "beam") {
          const cloned = structuredClone(e);
          cloned.handle = allocHandle(doc, cloned.type);
          floor.entities.push(cloned);
        }
      }
    }
    doc.floors.push(floor);
    doc.activeFloorId = floor.id;
    return {
      doc,
      result: {
        ok: true,
        cmd,
        message: `Added ${levelName} (${floor.id}, ${width}m × ${height}m, elev ${elevation}m).`,
        floorId: floor.id,
      },
    };
  }

  if (cmd === "set_active_floor" || cmd === "floor.select") {
    const id = toStr(p.id || p.floorId);
    const target = doc.floors.find((f) => f.id === id);
    if (!target) return { doc, result: { ok: false, cmd, message: `Floor "${id}" not found.` } };
    doc.activeFloorId = target.id;
    return { doc, result: { ok: true, cmd, message: `Active floor set to ${target.levelName} (${target.id}).`, floorId: target.id } };
  }

  if (cmd === "delete_floor" || cmd === "floor.delete") {
    const id = toStr(p.id || p.floorId);
    if (doc.floors.length <= 1) {
      return { doc, result: { ok: false, cmd, message: "Cannot delete the only floor." } };
    }
    const next = doc.floors.filter((f) => f.id !== id);
    if (next.length === doc.floors.length) {
      return { doc, result: { ok: false, cmd, message: `Floor "${id}" not found.` } };
    }
    doc.floors = next;
    if (doc.activeFloorId === id) doc.activeFloorId = doc.floors[0].id;
    return { doc, result: { ok: true, cmd, message: `Deleted floor ${id}.`, floorId: doc.activeFloorId } };
  }

  const floor = getFloor(doc, command.floorId || toStr(p.floorId) || undefined);

  if (cmd === "clear_floor") {
    floor.entities = [];
    if (p.width) floor.width = Math.max(2, toNum(p.width, floor.width));
    if (p.height) floor.height = Math.max(2, toNum(p.height, floor.height));
    if (p.levelName) floor.levelName = toStr(p.levelName, floor.levelName);
    return { doc, result: { ok: true, cmd, message: `Cleared ${floor.levelName}.`, floorId: floor.id } };
  }

  if (cmd === "wall" || cmd === "add_wall") {
    const x1 = round2(toNum(p.x1));
    const y1 = round2(toNum(p.y1));
    const x2 = round2(toNum(p.x2));
    const y2 = round2(toNum(p.y2));
    if (Math.hypot(x2 - x1, y2 - y1) < 0.05) {
      return { doc, result: { ok: false, cmd, message: "Wall length must be > 0.05m." } };
    }
    const kind = p.kind === "interior" ? "interior" : "exterior";
    const thickness = Math.max(0.06, Math.min(0.6, toNum(p.thickness, kind === "exterior" ? 0.2 : 0.12)));
    const handle = allocHandle(doc, "wall", toStr(p.handle));
    const layer = (toStr(p.layer) || defaultLayerForEntity("wall")) as CadLayerName;
    ensureLayer(doc, layer);
    const wall: WallEntity = {
      type: "wall",
      handle,
      layer,
      x1,
      y1,
      x2,
      y2,
      thickness,
      kind,
    };
    upsertEntity(floor, wall);
    return { doc, result: { ok: true, cmd, message: `Wall #${handle} (${x1},${y1})→(${x2},${y2})`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "opening" || cmd === "add_opening" || cmd === "door" || cmd === "window" || cmd === "passage") {
    const wallHandle = toStr(p.wallHandle || p.wallId).replace(/^#/, "");
    const wall = floor.entities.find((e): e is WallEntity => e.type === "wall" && e.handle === wallHandle);
    if (!wall) {
      return { doc, result: { ok: false, cmd, message: `Wall #${wallHandle} not found on ${floor.id}.` } };
    }
    const kind: OpeningKind =
      cmd === "door" || cmd === "window" || cmd === "passage"
        ? cmd
        : p.kind === "window" || p.kind === "passage"
          ? p.kind
          : "door";
    const wallLen = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
    const width = Math.max(0.3, Math.min(wallLen - 0.05, toNum(p.width, kind === "window" ? 1.5 : 0.9)));
    const offset = Math.max(0.02, Math.min(wallLen - width - 0.02, toNum(p.offset, (wallLen - width) / 2)));
    const swingVal = toStr(p.swing);
    const swing: DoorSwing | undefined =
      kind === "door"
        ? (["in-left", "in-right", "out-left", "out-right"].includes(swingVal)
            ? (swingVal as DoorSwing)
            : "in-left")
        : undefined;
    const handle = allocHandle(doc, "opening", toStr(p.handle));
    const layer = (toStr(p.layer) || defaultLayerForEntity("opening", kind)) as CadLayerName;
    ensureLayer(doc, layer);
    const opening: OpeningEntity = {
      type: "opening",
      handle,
      layer,
      wallHandle,
      kind,
      offset: round2(offset),
      width: round2(width),
      ...(swing ? { swing } : {}),
    };
    upsertEntity(floor, opening);
    return { doc, result: { ok: true, cmd, message: `${kind} #${handle} on #${wallHandle} @ ${offset}m (w=${width}m)`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "room" || cmd === "add_room") {
    const name = toStr(p.name, "ROOM");
    const x = round2(toNum(p.x));
    const y = round2(toNum(p.y));
    const width = round2(Math.max(0.5, toNum(p.width, 3)));
    const height = round2(Math.max(0.5, toNum(p.height, 3)));
    const handle = allocHandle(doc, "room", toStr(p.handle));
    const layer = (toStr(p.layer) || "A-ANNO") as CadLayerName;
    ensureLayer(doc, layer);
    const room: RoomEntity = { type: "room", handle, layer, name, x, y, width, height };
    upsertEntity(floor, room);
    return { doc, result: { ok: true, cmd, message: `Room #${handle} "${name}" (${width}×${height}m)`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "column" || cmd === "add_column") {
    const x = round2(toNum(p.x));
    const y = round2(toNum(p.y));
    const width = round2(Math.max(0.15, toNum(p.width, 0.3)));
    const depth = round2(Math.max(0.15, toNum(p.depth, width)));
    const label = toStr(p.label) || undefined;
    const handle = allocHandle(doc, "column", toStr(p.handle));
    const layer = (toStr(p.layer) || "S-COLS") as CadLayerName;
    ensureLayer(doc, layer);
    upsertEntity(floor, { type: "column", handle, layer, x, y, width, depth, label });
    return { doc, result: { ok: true, cmd, message: `Column #${handle} @ (${x},${y})`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "beam" || cmd === "add_beam") {
    const x1 = round2(toNum(p.x1));
    const y1 = round2(toNum(p.y1));
    const x2 = round2(toNum(p.x2));
    const y2 = round2(toNum(p.y2));
    const width = round2(Math.max(0.12, toNum(p.width, 0.25)));
    const label = toStr(p.label) || undefined;
    const handle = allocHandle(doc, "beam", toStr(p.handle));
    const layer = (toStr(p.layer) || "S-BEAM") as CadLayerName;
    ensureLayer(doc, layer);
    upsertEntity(floor, { type: "beam", handle, layer, x1, y1, x2, y2, width, label });
    return { doc, result: { ok: true, cmd, message: `Beam #${handle} (${x1},${y1})→(${x2},${y2})`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "slab" || cmd === "add_slab") {
    const x = round2(toNum(p.x));
    const y = round2(toNum(p.y));
    const width = round2(Math.max(0.5, toNum(p.width, 4)));
    const height = round2(Math.max(0.5, toNum(p.height, 4)));
    const thicknessMm = toNum(p.thicknessMm, 120);
    const label = toStr(p.label, "S-1");
    const handle = allocHandle(doc, "slab", toStr(p.handle));
    const layer = (toStr(p.layer) || "S-SLAB") as CadLayerName;
    ensureLayer(doc, layer);
    upsertEntity(floor, { type: "slab", handle, layer, x, y, width, height, thicknessMm, label });
    return { doc, result: { ok: true, cmd, message: `Slab #${handle} ${label} (${thicknessMm}mm)`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "grid" || cmd === "add_grid") {
    const orientation = p.orientation === "y" ? "y" : "x";
    const pos = round2(toNum(p.pos));
    const label = toStr(p.label, orientation === "x" ? "A" : "1");
    const handle = allocHandle(doc, "grid", toStr(p.handle));
    const layer = (toStr(p.layer) || "S-GRID") as CadLayerName;
    ensureLayer(doc, layer);
    upsertEntity(floor, { type: "grid", handle, layer, orientation, pos, label });
    return { doc, result: { ok: true, cmd, message: `Grid #${handle} ${orientation.toUpperCase()}=${pos} (${label})`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "fixture" || cmd === "add_fixture" || cmd === "stair" || cmd === "stairs") {
    const rawKind = cmd === "stair" || cmd === "stairs" ? "stairs" : toStr(p.kind, "desk").toLowerCase();
    const kind: FixtureKind = FIXTURE_KINDS.has(rawKind as FixtureKind) ? (rawKind as FixtureKind) : "desk";
    const x = round2(toNum(p.x));
    const y = round2(toNum(p.y));
    const width = round2(Math.max(0.25, toNum(p.width, kind === "stairs" ? 2.2 : 1.2)));
    const height = round2(Math.max(0.25, toNum(p.height, kind === "stairs" ? 3.2 : 0.8)));
    const handle = allocHandle(doc, "fixture", toStr(p.handle));
    const layer = (toStr(p.layer) || defaultLayerForEntity("fixture", kind)) as CadLayerName;
    ensureLayer(doc, layer);
    const fx: FixtureEntity = {
      type: "fixture",
      handle,
      layer,
      kind,
      x,
      y,
      width,
      height,
      ...(typeof p.rotation === "number" ? { rotation: p.rotation } : {}),
      ...(toStr(p.label) ? { label: toStr(p.label) } : {}),
      ...(p.layout === "straight" || p.layout === "u-shape" || p.layout === "l-shape" ? { layout: p.layout } : {}),
      ...(p.direction === "up" || p.direction === "down" ? { direction: p.direction } : {}),
      ...(toStr(p.underLabel) ? { underLabel: toStr(p.underLabel) } : {}),
    };
    upsertEntity(floor, fx);
    return { doc, result: { ok: true, cmd, message: `Fixture #${handle} (${kind}) @ (${x},${y})`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "line") {
    const x1 = round2(toNum(p.x1));
    const y1 = round2(toNum(p.y1));
    const x2 = round2(toNum(p.x2));
    const y2 = round2(toNum(p.y2));
    const handle = allocHandle(doc, "line", toStr(p.handle));
    const layer = (toStr(p.layer) || "0") as CadLayerName;
    ensureLayer(doc, layer);
    upsertEntity(floor, { type: "line", handle, layer, x1, y1, x2, y2, dashed: Boolean(p.dashed), color: toStr(p.color) || undefined });
    return { doc, result: { ok: true, cmd, message: `Line #${handle} (${x1},${y1})→(${x2},${y2})`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "polyline" || cmd === "pline") {
    const rawPts = Array.isArray(p.points) ? p.points : [];
    const points: [number, number][] = rawPts
      .filter((pt): pt is [unknown, unknown] => Array.isArray(pt) && pt.length >= 2)
      .map((pt) => [round2(toNum(pt[0])), round2(toNum(pt[1]))]);
    if (points.length < 2) {
      return { doc, result: { ok: false, cmd, message: "Polyline needs at least 2 points." } };
    }
    const handle = allocHandle(doc, "polyline", toStr(p.handle));
    const layer = (toStr(p.layer) || "0") as CadLayerName;
    ensureLayer(doc, layer);
    upsertEntity(floor, {
      type: "polyline",
      handle,
      layer,
      points,
      closed: Boolean(p.closed),
      dashed: Boolean(p.dashed),
      color: toStr(p.color) || undefined,
    });
    return { doc, result: { ok: true, cmd, message: `Polyline #${handle} (${points.length} pts)`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "rect" || cmd === "rectang" || cmd === "rectangle") {
    const x = round2(toNum(p.x));
    const y = round2(toNum(p.y));
    const width = round2(Math.max(0.05, toNum(p.width, 1)));
    const height = round2(Math.max(0.05, toNum(p.height, 1)));
    const handle = allocHandle(doc, "rect", toStr(p.handle));
    const layer = (toStr(p.layer) || "0") as CadLayerName;
    ensureLayer(doc, layer);
    upsertEntity(floor, {
      type: "rect",
      handle,
      layer,
      x,
      y,
      width,
      height,
      dashed: Boolean(p.dashed),
      fill: toStr(p.fill) || undefined,
      color: toStr(p.color) || undefined,
    });
    return { doc, result: { ok: true, cmd, message: `Rect #${handle} (${x},${y} ${width}×${height})`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "circle") {
    const cx = round2(toNum(p.cx ?? p.x));
    const cy = round2(toNum(p.cy ?? p.y));
    const r = round2(Math.max(0.05, toNum(p.r ?? p.radius, 0.5)));
    const handle = allocHandle(doc, "circle", toStr(p.handle));
    const layer = (toStr(p.layer) || "0") as CadLayerName;
    ensureLayer(doc, layer);
    upsertEntity(floor, { type: "circle", handle, layer, cx, cy, r, dashed: Boolean(p.dashed), color: toStr(p.color) || undefined });
    return { doc, result: { ok: true, cmd, message: `Circle #${handle} @ (${cx},${cy}) r=${r}`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "arc") {
    const cx = round2(toNum(p.cx ?? p.x));
    const cy = round2(toNum(p.cy ?? p.y));
    const r = round2(Math.max(0.05, toNum(p.r ?? p.radius, 0.9)));
    const startAngle = toNum(p.startAngle, 0);
    const endAngle = toNum(p.endAngle, 90);
    const handle = allocHandle(doc, "arc", toStr(p.handle));
    const layer = (toStr(p.layer) || "0") as CadLayerName;
    ensureLayer(doc, layer);
    upsertEntity(floor, { type: "arc", handle, layer, cx, cy, r, startAngle, endAngle, dashed: Boolean(p.dashed), color: toStr(p.color) || undefined });
    return { doc, result: { ok: true, cmd, message: `Arc #${handle} @ (${cx},${cy}) r=${r}`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "text" || cmd === "label") {
    const x = round2(toNum(p.x));
    const y = round2(toNum(p.y));
    const text = toStr(p.text);
    if (!text) return { doc, result: { ok: false, cmd, message: "Missing text content." } };
    const size = Math.max(0.08, Math.min(2, toNum(p.size, 0.22)));
    const align = p.align === "left" || p.align === "right" ? p.align : "center";
    const handle = allocHandle(doc, "text", toStr(p.handle));
    const layer = (toStr(p.layer) || "A-ANNO") as CadLayerName;
    ensureLayer(doc, layer);
    upsertEntity(floor, { type: "text", handle, layer, x, y, text, size, align, color: toStr(p.color) || undefined });
    return { doc, result: { ok: true, cmd, message: `Text #${handle} "${text}"`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "hatch") {
    const x = round2(toNum(p.x));
    const y = round2(toNum(p.y));
    const width = round2(Math.max(0.1, toNum(p.width, 1)));
    const height = round2(Math.max(0.1, toNum(p.height, 1)));
    const pattern = p.pattern === "cross" || p.pattern === "dots" ? p.pattern : "ansi31";
    const spacing = Math.max(0.1, toNum(p.spacing, 0.35));
    const handle = allocHandle(doc, "hatch", toStr(p.handle));
    const layer = (toStr(p.layer) || "A-WALL-HATCH") as CadLayerName;
    ensureLayer(doc, layer);
    upsertEntity(floor, { type: "hatch", handle, layer, x, y, width, height, pattern, spacing });
    return { doc, result: { ok: true, cmd, message: `Hatch #${handle} (${pattern})`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "dim" || cmd === "dimension") {
    const x1 = round2(toNum(p.x1));
    const y1 = round2(toNum(p.y1));
    const x2 = round2(toNum(p.x2));
    const y2 = round2(toNum(p.y2));
    const offset = round2(toNum(p.offset, 0.6));
    const label = toStr(p.label) || undefined;
    const handle = allocHandle(doc, "dim", toStr(p.handle));
    const layer = (toStr(p.layer) || "A-DIM") as CadLayerName;
    ensureLayer(doc, layer);
    upsertEntity(floor, { type: "dim", handle, layer, x1, y1, x2, y2, offset, label });
    return { doc, result: { ok: true, cmd, message: `Dim #${handle}`, handles: [handle], floorId: floor.id } };
  }

  if (cmd === "move") {
    const rawHandles = Array.isArray(p.handles)
      ? p.handles.map((h) => toStr(h).replace(/^#/, ""))
      : toStr(p.handle)
        ? [toStr(p.handle).replace(/^#/, "")]
        : [];
    const dx = toNum(p.dx ?? (Array.isArray(p.delta) ? p.delta[0] : 0));
    const dy = toNum(p.dy ?? (Array.isArray(p.delta) ? p.delta[1] : 0));
    const moved: string[] = [];
    floor.entities = floor.entities.map((e) => {
      if (rawHandles.includes(e.handle)) {
        moved.push(e.handle);
        return translateEntity(e, dx, dy);
      }
      return e;
    });
    if (moved.length === 0) {
      return { doc, result: { ok: false, cmd, message: `No matching entities found to move.` } };
    }
    recomputeFloorBounds(floor);
    return { doc, result: { ok: true, cmd, message: `Moved ${moved.map((h) => `#${h}`).join(", ")} by (${dx}, ${dy}).`, handles: moved, floorId: floor.id } };
  }

  if (cmd === "erase" || cmd === "delete" || cmd === "remove") {
    const rawHandles = Array.isArray(p.handles)
      ? p.handles.map((h) => toStr(h).replace(/^#/, ""))
      : toStr(p.handle)
        ? [toStr(p.handle).replace(/^#/, "")]
        : [];
    const set = new Set(rawHandles);
    const before = floor.entities.length;
    floor.entities = floor.entities.filter(
      (e) => !set.has(e.handle) && !(e.type === "opening" && set.has(e.wallHandle))
    );
    const removedCount = before - floor.entities.length;
    if (removedCount === 0) {
      return { doc, result: { ok: false, cmd, message: `No matching entities found to erase.` } };
    }
    return { doc, result: { ok: true, cmd, message: `Erased ${removedCount} entity(s).`, handles: rawHandles, floorId: floor.id } };
  }

  return { doc, result: { ok: false, cmd, message: `Unknown CAD command "${cmd}".` } };
}

export function executeCommands(
  inputDoc: CadDocument,
  commands: CadCommandInput[]
): { doc: CadDocument; results: CadCommandResult[] } {
  let doc = inputDoc;
  const results: CadCommandResult[] = [];
  for (const c of commands) {
    const step = executeCommand(doc, c);
    doc = step.doc;
    results.push(step.result);
  }
  return { doc, results };
}

function parsePair(tok: string): [number, number] | null {
  const parts = tok.split(",");
  if (parts.length !== 2) return null;
  const x = Number(parts[0]);
  const y = Number(parts[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, y];
}

/**
 * Parses AutoCAD/CADcraft-style CLI lines, e.g.:
 *   WALL 0,0 10,0 [interior|exterior] [0.2]
 *   DOOR #W1 2.0 0.9 [in-left]
 *   WINDOW #W1 4.5 1.5
 *   ROOM "LIVING ROOM" 0.2,0.2 5,4
 *   COLUMN 0.1,0.1 [0.3] [C1]
 *   BEAM 0.1,0.1 10,0.1 [0.25]
 *   STAIR 4,1 2.2,3.0 [u-shape] [up]
 *   FIXTURE bed 1,5 1.6,2.0
 *   LINE 0,0 5,5
 *   RECT 1,1 4,3
 *   CIRCLE 3,3 1.2
 *   TEXT 2,2 "ENTRY"
 *   MOVE #W1 1,0
 *   ERASE #F2
 */
export function parseCliLine(line: string, floorId?: string): CadCommandInput | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith(";") || trimmed.startsWith("//")) return null;

  const tokens: string[] = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(trimmed)) !== null) {
    tokens.push(m[1] ?? m[2] ?? m[3]);
  }
  if (tokens.length === 0) return null;

  const op = tokens[0].toLowerCase();
  const rest = tokens.slice(1);

  if (op === "wall" && rest.length >= 2) {
    const a = parsePair(rest[0]);
    const b = parsePair(rest[1]);
    if (!a || !b) return null;
    const kind = rest[2] === "interior" ? "interior" : "exterior";
    const thickness = rest[3] ? Number(rest[3]) : undefined;
    return { cmd: "wall", floorId, params: { x1: a[0], y1: a[1], x2: b[0], y2: b[1], kind, ...(thickness ? { thickness } : {}) } };
  }

  if ((op === "door" || op === "window" || op === "passage") && rest.length >= 3) {
    return {
      cmd: op,
      floorId,
      params: {
        wallHandle: rest[0].replace(/^#/, ""),
        offset: Number(rest[1]),
        width: Number(rest[2]),
        ...(rest[3] ? { swing: rest[3] } : {}),
      },
    };
  }

  if (op === "room" && rest.length >= 3) {
    const pos = parsePair(rest[1]);
    const size = parsePair(rest[2]);
    if (!pos || !size) return null;
    return { cmd: "room", floorId, params: { name: rest[0], x: pos[0], y: pos[1], width: size[0], height: size[1] } };
  }

  if ((op === "col" || op === "column") && rest.length >= 1) {
    const pos = parsePair(rest[0]);
    if (!pos) return null;
    const sz = rest[1] ? Number(rest[1]) : 0.3;
    return { cmd: "column", floorId, params: { x: pos[0], y: pos[1], width: sz, depth: sz, ...(rest[2] ? { label: rest[2] } : {}) } };
  }

  if (op === "beam" && rest.length >= 2) {
    const a = parsePair(rest[0]);
    const b = parsePair(rest[1]);
    if (!a || !b) return null;
    return { cmd: "beam", floorId, params: { x1: a[0], y1: a[1], x2: b[0], y2: b[1], width: rest[2] ? Number(rest[2]) : 0.25 } };
  }

  if ((op === "stair" || op === "stairs") && rest.length >= 2) {
    const pos = parsePair(rest[0]);
    const size = parsePair(rest[1]);
    if (!pos || !size) return null;
    return {
      cmd: "stairs",
      floorId,
      params: {
        x: pos[0],
        y: pos[1],
        width: size[0],
        height: size[1],
        ...(rest[2] ? { layout: rest[2] } : {}),
        ...(rest[3] ? { direction: rest[3] } : {}),
      },
    };
  }

  if (op === "fixture" && rest.length >= 3) {
    const pos = parsePair(rest[1]);
    const size = parsePair(rest[2]);
    if (!pos || !size) return null;
    return { cmd: "fixture", floorId, params: { kind: rest[0], x: pos[0], y: pos[1], width: size[0], height: size[1], ...(rest[3] ? { label: rest[3] } : {}) } };
  }

  if (op === "line" && rest.length >= 2) {
    const a = parsePair(rest[0]);
    const b = parsePair(rest[1]);
    if (!a || !b) return null;
    return { cmd: "line", floorId, params: { x1: a[0], y1: a[1], x2: b[0], y2: b[1], ...(rest[2] ? { layer: rest[2] } : {}) } };
  }

  if ((op === "rect" || op === "rectang") && rest.length >= 2) {
    const a = parsePair(rest[0]);
    const b = parsePair(rest[1]);
    if (!a || !b) return null;
    return { cmd: "rect", floorId, params: { x: a[0], y: a[1], width: b[0], height: b[1], ...(rest[2] ? { layer: rest[2] } : {}) } };
  }

  if (op === "circle" && rest.length >= 2) {
    const c = parsePair(rest[0]);
    if (!c) return null;
    return { cmd: "circle", floorId, params: { cx: c[0], cy: c[1], r: Number(rest[1]), ...(rest[2] ? { layer: rest[2] } : {}) } };
  }

  if (op === "text" && rest.length >= 2) {
    const pos = parsePair(rest[0]);
    if (!pos) return null;
    return { cmd: "text", floorId, params: { x: pos[0], y: pos[1], text: rest[1], ...(rest[2] ? { size: Number(rest[2]) } : {}) } };
  }

  if (op === "dim" && rest.length >= 2) {
    const a = parsePair(rest[0]);
    const b = parsePair(rest[1]);
    if (!a || !b) return null;
    return { cmd: "dim", floorId, params: { x1: a[0], y1: a[1], x2: b[0], y2: b[1], ...(rest[2] ? { offset: Number(rest[2]) } : {}) } };
  }

  if (op === "move" && rest.length >= 2) {
    const delta = parsePair(rest[rest.length - 1]);
    if (!delta) return null;
    const handles = rest.slice(0, -1).map((h) => h.replace(/^#/, ""));
    return { cmd: "move", floorId, params: { handles, dx: delta[0], dy: delta[1] } };
  }

  if ((op === "erase" || op === "del" || op === "delete") && rest.length >= 1) {
    const handles = rest.map((h) => h.replace(/^#/, ""));
    return { cmd: "erase", floorId, params: { handles } };
  }

  if (op === "floor" && rest[0]?.toLowerCase() === "add") {
    return { cmd: "add_floor", params: { levelName: rest[1] || undefined, copyStructure: rest.includes("--copy-structure") } };
  }

  if (op === "clear") {
    return { cmd: "clear_floor", floorId };
  }

  return null;
}

export function parseCliScript(script: string, floorId?: string): CadCommandInput[] {
  const out: CadCommandInput[] = [];
  for (const line of script.split(/\r?\n/)) {
    const parsed = parseCliLine(line, floorId);
    if (parsed) out.push(parsed);
  }
  return out;
}

export function extractSpatialMemory(doc: CadDocument): SpatialAnchors {
  const floor1 = doc.floors[0];
  const gridXMap = new Map<number, string>();
  const gridYMap = new Map<number, string>();
  const colMap = new Map<string, { x: number; y: number; label?: string }>();
  const stairs: SpatialAnchors["stairs"] = [];
  const wetZones: SpatialAnchors["wetZones"] = [];

  for (const floor of doc.floors) {
    for (const e of floor.entities) {
      if (e.type === "grid") {
        if (e.orientation === "x" && !gridXMap.has(e.pos)) gridXMap.set(e.pos, e.label);
        if (e.orientation === "y" && !gridYMap.has(e.pos)) gridYMap.set(e.pos, e.label);
      } else if (e.type === "column") {
        const key = `${e.x},${e.y}`;
        if (!colMap.has(key)) colMap.set(key, { x: e.x, y: e.y, label: e.label });
      } else if (e.type === "fixture" && e.kind === "stairs") {
        stairs.push({
          floorId: floor.id,
          levelName: floor.levelName,
          handle: e.handle,
          x: e.x,
          y: e.y,
          width: e.width,
          height: e.height,
          layout: e.layout,
          direction: e.direction,
        });
      } else if (
        e.type === "room" &&
        /(bath|t&b|cr|toilet|restroom|wc|kitchen|laundry|utility)/i.test(e.name)
      ) {
        wetZones.push({
          floorId: floor.id,
          levelName: floor.levelName,
          name: e.name,
          x: e.x,
          y: e.y,
          width: e.width,
          height: e.height,
        });
      }
    }
  }

  return {
    footprint: floor1 && floor1.entities.length > 0 ? { width: floor1.width, height: floor1.height } : null,
    gridX: [...gridXMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([pos, label]) => ({ label, pos })),
    gridY: [...gridYMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([pos, label]) => ({ label, pos })),
    columnPoints: [...colMap.values()],
    stairs,
    wetZones,
    floorSummaries: doc.floors.map((f) => ({
      id: f.id,
      levelName: f.levelName,
      elevation: f.elevation,
      width: f.width,
      height: f.height,
      rooms: f.entities.filter((e): e is RoomEntity => e.type === "room").map((r) => r.name),
      entityCount: f.entities.length,
    })),
  };
}

export function syncProjectMemory(memory: ProjectMemory, doc: CadDocument): ProjectMemory {
  return {
    ...memory,
    anchors: extractSpatialMemory(doc),
    updatedAt: Date.now(),
  };
}

export function inspectDrawing(doc: CadDocument, floorId?: string) {
  const floors = floorId ? doc.floors.filter((f) => f.id === floorId) : doc.floors;
  return {
    title: doc.title,
    activeFloorId: doc.activeFloorId,
    floorCount: doc.floors.length,
    anchors: extractSpatialMemory(doc),
    floors: floors.map((f) => ({
      id: f.id,
      levelName: f.levelName,
      elevation: f.elevation,
      width: f.width,
      height: f.height,
      entityCount: f.entities.length,
      walls: f.entities.filter((e) => e.type === "wall").map((w) => ({
        handle: w.handle,
        kind: w.kind,
        from: [w.x1, w.y1],
        to: [w.x2, w.y2],
        thickness: w.thickness,
      })),
      openings: f.entities.filter((e) => e.type === "opening").map((o) => ({
        handle: o.handle,
        kind: o.kind,
        wallHandle: o.wallHandle,
        offset: o.offset,
        width: o.width,
        swing: o.swing,
      })),
      rooms: f.entities.filter((e) => e.type === "room").map((r) => ({
        handle: r.handle,
        name: r.name,
        box: [r.x, r.y, r.width, r.height],
      })),
      columns: f.entities.filter((e) => e.type === "column").map((c) => ({
        handle: c.handle,
        at: [c.x, c.y],
        label: c.label,
      })),
      fixtures: f.entities.filter((e) => e.type === "fixture").map((fx) => ({
        handle: fx.handle,
        kind: fx.kind,
        box: [fx.x, fx.y, fx.width, fx.height],
        layout: fx.layout,
        direction: fx.direction,
      })),
      primitivesCount: f.entities.filter((e) =>
        ["line", "polyline", "rect", "circle", "arc", "text", "hatch", "dim"].includes(e.type)
      ).length,
    })),
  };
}

function boxesOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
  tol = 0.04
): boolean {
  return (
    a.x + tol < b.x + b.w &&
    a.x + a.w - tol > b.x &&
    a.y + tol < b.y + b.h &&
    a.y + a.h - tol > b.y
  );
}

/**
 * Advisory geometry audit: reports potential issues so the AI itself can decide
 * what to fix—never deletes or mutates entities automatically.
 */
export function auditGeometry(doc: CadDocument): GeometryIssue[] {
  const issues: GeometryIssue[] = [];

  for (const floor of doc.floors) {
    const walls = floor.entities.filter((e): e is WallEntity => e.type === "wall");
    const openings = floor.entities.filter((e): e is OpeningEntity => e.type === "opening");
    const fixtures = floor.entities.filter((e): e is FixtureEntity => e.type === "fixture");
    const rooms = floor.entities.filter((e): e is RoomEntity => e.type === "room");
    const columns = floor.entities.filter((e) => e.type === "column");

    // 1. Overlapping openings on the same wall
    const byWall = new Map<string, OpeningEntity[]>();
    for (const o of openings) {
      const list = byWall.get(o.wallHandle) ?? [];
      list.push(o);
      byWall.set(o.wallHandle, list);
    }
    for (const [wh, list] of byWall.entries()) {
      const sorted = [...list].sort((a, b) => a.offset - b.offset);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i - 1].offset + sorted[i - 1].width > sorted[i].offset + 0.01) {
          issues.push({
            severity: "warning",
            floorId: floor.id,
            handles: [sorted[i - 1].handle, sorted[i].handle, wh],
            message: `Openings #${sorted[i - 1].handle} and #${sorted[i].handle} overlap on wall #${wh}.`,
          });
        }
      }
    }

    // 2. Column inside a door opening
    for (const col of columns) {
      for (const o of openings) {
        if (o.kind !== "door") continue;
        const w = walls.find((x) => x.handle === o.wallHandle);
        if (!w) continue;
        const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
        if (len < 0.01) continue;
        const ux = (w.x2 - w.x1) / len;
        const uy = (w.y2 - w.y1) / len;
        const dx = col.x - w.x1;
        const dy = col.y - w.y1;
        const proj = dx * ux + dy * uy;
        const perp = Math.abs(dx * -uy + dy * ux);
        if (perp < 0.35 && proj > o.offset - 0.1 && proj < o.offset + o.width + 0.1) {
          issues.push({
            severity: "warning",
            floorId: floor.id,
            handles: [col.handle, o.handle],
            message: `Column #${col.handle} sits inside door opening #${o.handle}.`,
          });
        }
      }
    }

    // 3. Fixture-to-fixture overlap (allowing sink/stove on kitchen-counter)
    for (let i = 0; i < fixtures.length; i++) {
      for (let j = i + 1; j < fixtures.length; j++) {
        const a = fixtures[i];
        const b = fixtures[j];
        const pair = new Set([a.kind, b.kind]);
        if (pair.has("kitchen-counter") && (pair.has("sink") || pair.has("stove"))) continue;
        if (
          boxesOverlap(
            { x: a.x, y: a.y, w: a.width, h: a.height },
            { x: b.x, y: b.y, w: b.width, h: b.height }
          )
        ) {
          issues.push({
            severity: "warning",
            floorId: floor.id,
            handles: [a.handle, b.handle],
            message: `Fixtures #${a.handle} (${a.kind}) and #${b.handle} (${b.kind}) overlap.`,
          });
        }
      }
    }

    // 3b. Fixtures/stairs extending outside exterior wall footprint
    const extWalls = walls.filter((w) => w.kind === "exterior");
    if (extWalls.length >= 2) {
      const minX = Math.min(...extWalls.flatMap((w) => [w.x1, w.x2])) - 0.12;
      const maxX = Math.max(...extWalls.flatMap((w) => [w.x1, w.x2])) + 0.12;
      const minY = Math.min(...extWalls.flatMap((w) => [w.y1, w.y2])) - 0.12;
      const maxY = Math.max(...extWalls.flatMap((w) => [w.y1, w.y2])) + 0.12;
      for (const fx of fixtures) {
        if (
          fx.x < minX ||
          fx.y < minY ||
          fx.x + fx.width > maxX ||
          fx.y + fx.height > maxY
        ) {
          issues.push({
            severity: "warning",
            floorId: floor.id,
            handles: [fx.handle],
            message: `Fixture #${fx.handle} (${fx.kind}) extends outside exterior walls (${minX.toFixed(1)}..${maxX.toFixed(1)}, ${minY.toFixed(1)}..${maxY.toFixed(1)}).`,
          });
        }
      }
    }

    // 3b2. Door swing clearance vs fixtures (catches fridge/sofa/bed blocking door arc)
    for (const o of openings) {
      if (o.kind !== "door") continue;
      const w = walls.find((x) => x.handle === o.wallHandle);
      if (!w) continue;
      const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
      if (len < 0.05) continue;
      const ux = (w.x2 - w.x1) / len;
      const uy = (w.y2 - w.y1) / len;
      const nx = -uy;
      const ny = ux;
      const sign = (o.swing ?? "in-left").startsWith("out") ? -1 : 1;
      const sx = w.x1 + ux * o.offset;
      const sy = w.y1 + uy * o.offset;
      const ex = w.x1 + ux * (o.offset + o.width);
      const ey = w.y1 + uy * (o.offset + o.width);
      const pts: [number, number][] = [
        [sx, sy],
        [ex, ey],
        [sx + nx * sign * o.width, sy + ny * sign * o.width],
        [ex + nx * sign * o.width, ey + ny * sign * o.width],
      ];
      const dMinX = Math.min(...pts.map((p) => p[0]));
      const dMaxX = Math.max(...pts.map((p) => p[0]));
      const dMinY = Math.min(...pts.map((p) => p[1]));
      const dMaxY = Math.max(...pts.map((p) => p[1]));

      for (const fx of fixtures) {
        if (
          boxesOverlap(
            { x: dMinX, y: dMinY, w: dMaxX - dMinX, h: dMaxY - dMinY },
            { x: fx.x, y: fx.y, w: fx.width, h: fx.height },
            0.08
          )
        ) {
          issues.push({
            severity: "warning",
            floorId: floor.id,
            handles: [o.handle, fx.handle],
            message: `Fixture #${fx.handle} (${fx.kind}) blocks door #${o.handle}'s swing clearance. Move #${fx.handle} clear of the door arc.`,
          });
        }
      }
    }

    // 3c. Overlapping room boxes (e.g. slapping a HALLWAY label on top of KITCHEN)
    for (let i = 0; i < rooms.length; i++) {
      for (let j = i + 1; j < rooms.length; j++) {
        const a = rooms[i];
        const b = rooms[j];
        const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        if (ox > 0.3 && oy > 0.3) {
          issues.push({
            severity: "warning",
            floorId: floor.id,
            handles: [a.handle, b.handle],
            message: `Rooms "${a.name}" (#${a.handle}) and "${b.name}" (#${b.handle}) overlap (${round2(ox)}m × ${round2(oy)}m). Carve distinct non-overlapping room zones.`,
          });
        }
      }
    }

    // 3d. Room walkability / reachability graph (BFS from entry door or stair)
    if (rooms.length >= 2) {
      const pointInRoom = (px: number, py: number, pad = 0.15): RoomEntity | undefined =>
        rooms.find(
          (r) =>
            px >= r.x - pad &&
            px <= r.x + r.width + pad &&
            py >= r.y - pad &&
            py <= r.y + r.height + pad
        );

      const adj = new Map<string, Set<string>>();
      for (const r of rooms) adj.set(r.handle, new Set());
      const startHandles = new Set<string>();

      for (const o of openings) {
        if (o.kind === "window") continue;
        const w = walls.find((x) => x.handle === o.wallHandle);
        if (!w) continue;
        const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
        if (len < 0.05) continue;
        const ux = (w.x2 - w.x1) / len;
        const uy = (w.y2 - w.y1) / len;
        const nx = -uy;
        const ny = ux;
        const mid = o.offset + o.width / 2;
        const mx = w.x1 + ux * mid;
        const my = w.y1 + uy * mid;

        const rA = pointInRoom(mx + nx * 0.45, my + ny * 0.45, 0.2);
        const rB = pointInRoom(mx - nx * 0.45, my - ny * 0.45, 0.2);

        if (w.kind === "exterior") {
          if (rA) startHandles.add(rA.handle);
          if (rB) startHandles.add(rB.handle);
        } else if (rA && rB && rA.handle !== rB.handle) {
          adj.get(rA.handle)?.add(rB.handle);
          adj.get(rB.handle)?.add(rA.handle);
        }
      }

      // Also connect rooms that touch along an open unwalled boundary
      const wallBlocksSegment = (x1: number, y1: number, x2: number, y2: number): boolean => {
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        return walls.some((w) => {
          const wLen = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
          if (wLen < 0.05) return false;
          const ux = (w.x2 - w.x1) / wLen;
          const uy = (w.y2 - w.y1) / wLen;
          const dx = mx - w.x1;
          const dy = my - w.y1;
          const proj = dx * ux + dy * uy;
          const perp = Math.abs(dx * -uy + dy * ux);
          return perp < 0.25 && proj >= -0.1 && proj <= wLen + 0.1;
        });
      };

      for (let i = 0; i < rooms.length; i++) {
        for (let j = i + 1; j < rooms.length; j++) {
          const a = rooms[i];
          const b = rooms[j];
          // Shared vertical edge
          const yLo = Math.max(a.y, b.y);
          const yHi = Math.min(a.y + a.height, b.y + b.height);
          if (yHi - yLo >= 0.8) {
            if (Math.abs(a.x + a.width - b.x) < 0.28 && !wallBlocksSegment(a.x + a.width, yLo, a.x + a.width, yHi)) {
              adj.get(a.handle)?.add(b.handle);
              adj.get(b.handle)?.add(a.handle);
            } else if (Math.abs(b.x + b.width - a.x) < 0.28 && !wallBlocksSegment(b.x + b.width, yLo, b.x + b.width, yHi)) {
              adj.get(a.handle)?.add(b.handle);
              adj.get(b.handle)?.add(a.handle);
            }
          }
          // Shared horizontal edge
          const xLo = Math.max(a.x, b.x);
          const xHi = Math.min(a.x + a.width, b.x + b.width);
          if (xHi - xLo >= 0.8) {
            if (Math.abs(a.y + a.height - b.y) < 0.28 && !wallBlocksSegment(xLo, a.y + a.height, xHi, a.y + a.height)) {
              adj.get(a.handle)?.add(b.handle);
              adj.get(b.handle)?.add(a.handle);
            } else if (Math.abs(b.y + b.height - a.y) < 0.28 && !wallBlocksSegment(xLo, b.y + b.height, xHi, b.y + b.height)) {
              adj.get(a.handle)?.add(b.handle);
              adj.get(b.handle)?.add(a.handle);
            }
          }
        }
      }

      // Upper floors start from stair landing room if no exterior door
      if (startHandles.size === 0) {
        for (const st of fixtures.filter((f) => f.kind === "stairs")) {
          const r = pointInRoom(st.x + st.width / 2, st.y + st.height / 2, 0.5);
          if (r) startHandles.add(r.handle);
        }
      }
      if (startHandles.size === 0) startHandles.add(rooms[0].handle);

      const visited = new Set<string>(startHandles);
      const queue = [...startHandles];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const nxt of adj.get(cur) ?? []) {
          if (!visited.has(nxt)) {
            visited.add(nxt);
            queue.push(nxt);
          }
        }
      }

      for (const r of rooms) {
        if (!visited.has(r.handle)) {
          issues.push({
            severity: "warning",
            floorId: floor.id,
            handles: [r.handle],
            message: `Room "${r.name}" (#${r.handle}) is trapped/unreachable from the entry — add a door, passage, or hallway connecting it.`,
          });
        }
      }
    }
  }

  // 4. Multi-storey vertical stair alignment check (advisory)
  if (doc.floors.length > 1) {
    const firstStairs = doc.floors[0].entities.filter(
      (e): e is FixtureEntity => e.type === "fixture" && e.kind === "stairs"
    );
    if (firstStairs.length === 0) {
      issues.push({
        severity: "info",
        floorId: doc.floors[0].id,
        handles: [],
        message: `Multi-storey building has no stair on ${doc.floors[0].levelName}.`,
      });
    } else {
      const ref = firstStairs[0];
      for (let i = 1; i < doc.floors.length; i++) {
        const fl = doc.floors[i];
        const flStairs = fl.entities.filter(
          (e): e is FixtureEntity => e.type === "fixture" && e.kind === "stairs"
        );
        if (flStairs.length === 0) {
          issues.push({
            severity: "warning",
            floorId: fl.id,
            handles: [ref.handle],
            message: `${fl.levelName} has no stairs; Floor 1 stair #${ref.handle} is at (${ref.x}, ${ref.y}, ${ref.width}×${ref.height}m).`,
          });
        } else {
          const s = flStairs[0];
          const drift = Math.hypot(s.x - ref.x, s.y - ref.y);
          if (drift > 0.6) {
            issues.push({
              severity: "info",
              floorId: fl.id,
              handles: [s.handle, ref.handle],
              message: `${fl.levelName} stair #${s.handle} is offset ${round2(drift)}m from Floor 1 stair #${ref.handle} at (${ref.x}, ${ref.y}).`,
            });
          }
        }
      }
    }
  }

  return issues;
}
