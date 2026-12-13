export type WallKind = "exterior" | "interior";
export type OpeningKind = "door" | "window" | "passage";
export type DoorSwing = "in-left" | "in-right" | "out-left" | "out-right";
export type FixtureKind =
  | "bed"
  | "sofa"
  | "dining"
  | "desk"
  | "kitchen-counter"
  | "stove"
  | "sink"
  | "toilet"
  | "shower"
  | "stairs";

export interface Wall {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
  kind: WallKind;
}

export interface Opening {
  id: string;
  wallId: string;
  kind: OpeningKind;
  /** Distance in meters from wall start (x1, y1) along the wall axis. */
  offset: number;
  /** Clear width of the opening in meters. */
  width: number;
  swing?: DoorSwing;
}

export interface Room {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  notes?: string;
}

export interface Column {
  id: string;
  /** Center X coordinate in meters. */
  x: number;
  /** Center Y coordinate in meters. */
  y: number;
  width: number;
  depth: number;
  label?: string;
}

export interface Beam {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width?: number;
}

export interface Slab {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  thicknessMm?: number;
  label?: string;
}

export interface GridAxis {
  label: string;
  pos: number;
}

export interface GridSystem {
  xAxes: GridAxis[];
  yAxes: GridAxis[];
}

export interface Fixture {
  id: string;
  kind: FixtureKind;
  /** Bottom-left X in meters (CAD Y-up). */
  x: number;
  /** Bottom-left Y in meters (CAD Y-up). */
  y: number;
  width: number;
  height: number;
  rotation?: number;
  label?: string;
  layout?: "straight" | "u-shaped";
  direction?: "up" | "down";
  underLabel?: string;
  landingDepth?: number;
}

export interface Floorplan {
  title: string;
  unit: "m";
  width: number;
  height: number;
  walls: Wall[];
  openings: Opening[];
  rooms: Room[];
  columns?: Column[];
  beams?: Beam[];
  slabs?: Slab[];
  grid?: GridSystem;
  fixtures?: Fixture[];
}

export interface FloorLevel extends Floorplan {
  id: string;
  levelName: string;
  elevation: number;
}

export interface BuildingPlan {
  title: string;
  subtitle?: string;
  unit: "m";
  floors: FloorLevel[];
}

export interface FloorPlanSummary {
  floorNumber: number;
  levelName: string;
  elevation: number;
  rooms: string[];
  doorsCount: number;
  windowsCount: number;
  furniture: string[];
  plumbing: string[];
  hasStairs: boolean;
  stairNote?: string;
}

export interface BuildingDesignPlan {
  title: string;
  summary: string;
  width: number;
  height: number;
  totalAreaSqm: number;
  structuralNote: string;
  floors: FloorPlanSummary[];
}

const VALID_SWINGS = new Set<DoorSwing>([
  "in-left",
  "in-right",
  "out-left",
  "out-right",
]);

const VALID_FIXTURE_KINDS = new Set<FixtureKind>([
  "bed",
  "sofa",
  "dining",
  "desk",
  "kitchen-counter",
  "stove",
  "sink",
  "toilet",
  "shower",
  "stairs",
]);

function isFinitePositive(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

function isFiniteNum(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

function toPositiveNumber(v: unknown): number | null {
  if (typeof v === "number") {
    return Number.isFinite(v) && v > 0 ? v : null;
  }
  if (typeof v === "string") {
    const cleaned = v.trim().replace(/\s*(?:meters?|m)\s*$/i, "");
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

function inferDimensionsFromGeometry(raw: Record<string, unknown>): {
  width: number | null;
  height: number | null;
} {
  let maxX = 0;
  let maxY = 0;

  if (Array.isArray(raw.walls)) {
    for (const item of raw.walls) {
      if (!item || typeof item !== "object") continue;
      const w = item as Record<string, unknown>;
      if (
        !isFiniteNum(w.x1) ||
        !isFiniteNum(w.y1) ||
        !isFiniteNum(w.x2) ||
        !isFiniteNum(w.y2)
      ) {
        continue;
      }
      const thick = isFinitePositive(w.thickness) ? w.thickness : 0.2;
      const xPad = Math.abs(w.x1 - w.x2) < 0.05 ? thick / 2 : 0;
      const yPad = Math.abs(w.y1 - w.y2) < 0.05 ? thick / 2 : 0;
      maxX = Math.max(maxX, w.x1 + xPad, w.x2 + xPad);
      maxY = Math.max(maxY, w.y1 + yPad, w.y2 + yPad);
    }
  }

  if (Array.isArray(raw.rooms)) {
    for (const item of raw.rooms) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      if (
        isFiniteNum(r.x) &&
        isFiniteNum(r.y) &&
        isFinitePositive(r.width) &&
        isFinitePositive(r.height)
      ) {
        maxX = Math.max(maxX, r.x + r.width);
        maxY = Math.max(maxY, r.y + r.height);
      }
    }
  }

  return {
    width: maxX > 0 ? Number(maxX.toFixed(2)) : null,
    height: maxY > 0 ? Number(maxY.toFixed(2)) : null,
  };
}

function parseGridAxes(raw: unknown): GridAxis[] | null {
  if (!Array.isArray(raw)) return null;
  const axes: GridAxis[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const a = item as Record<string, unknown>;
    if (typeof a.label !== "string" || !a.label.trim() || !isFiniteNum(a.pos)) {
      return null;
    }
    axes.push({ label: a.label.trim(), pos: a.pos });
  }
  return axes;
}

export function validateFloorplan(
  input: unknown
): { ok: true; data: Floorplan } | { ok: false; error: string } {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Floorplan must be an object." };
  }

  const raw = input as Record<string, unknown>;
  const rawTitle =
    typeof raw.title === "string" && raw.title.trim().length > 0
      ? raw.title.trim()
      : typeof raw.levelName === "string" && raw.levelName.trim().length > 0
        ? raw.levelName.trim()
        : "";

  if (!rawTitle) {
    return { ok: false, error: "Floorplan title is required." };
  }
  const explicitWidth = toPositiveNumber(raw.width);
  const explicitHeight = toPositiveNumber(raw.height);
  const inferred =
    explicitWidth === null || explicitHeight === null
      ? inferDimensionsFromGeometry(raw)
      : { width: explicitWidth, height: explicitHeight };
  const floorWidth = explicitWidth ?? inferred.width;
  const floorHeight = explicitHeight ?? inferred.height;

  if (!floorWidth || !floorHeight) {
    return { ok: false, error: "Floorplan width and height must be positive numbers." };
  }
  if (!Array.isArray(raw.walls) || raw.walls.length === 0) {
    return { ok: false, error: "Floorplan must contain at least one wall." };
  }

  const rawOpenings: unknown[] = Array.isArray(raw.openings)
    ? raw.openings
    : [
        ...(Array.isArray(raw.doors)
          ? raw.doors.map((d) =>
              d && typeof d === "object"
                ? { kind: "door", ...(d as Record<string, unknown>) }
                : d
            )
          : []),
        ...(Array.isArray(raw.windows)
          ? raw.windows.map((w) =>
              w && typeof w === "object"
                ? { kind: "window", ...(w as Record<string, unknown>) }
                : w
            )
          : []),
        ...(Array.isArray(raw.passages)
          ? raw.passages.map((p) =>
              p && typeof p === "object"
                ? { kind: "passage", ...(p as Record<string, unknown>) }
                : p
            )
          : []),
      ];

  const rawRooms: unknown[] = Array.isArray(raw.rooms)
    ? raw.rooms
    : Array.isArray(raw.spaces)
      ? raw.spaces
      : [];

  const wallMap = new Map<string, { wall: Wall; length: number }>();
  const walls: Wall[] = [];

  for (const item of raw.walls) {
    if (!item || typeof item !== "object") {
      return { ok: false, error: "Each wall must be an object." };
    }
    const w = item as Record<string, unknown>;
    if (
      typeof w.id !== "string" ||
      !w.id ||
      !isFiniteNum(w.x1) ||
      !isFiniteNum(w.y1) ||
      !isFiniteNum(w.x2) ||
      !isFiniteNum(w.y2) ||
      !isFinitePositive(w.thickness)
    ) {
      return { ok: false, error: "Invalid wall coordinates or thickness." };
    }
    const length = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    if (length < 0.05) {
      return { ok: false, error: `Wall "${w.id}" is too short.` };
    }
    if (wallMap.has(w.id)) {
      return { ok: false, error: `Duplicate wall id "${w.id}".` };
    }
    const kind: WallKind = w.kind === "interior" ? "interior" : "exterior";
    const wall: Wall = {
      id: w.id,
      x1: w.x1,
      y1: w.y1,
      x2: w.x2,
      y2: w.y2,
      thickness: w.thickness,
      kind,
    };
    walls.push(wall);
    wallMap.set(wall.id, { wall, length });
  }

  const openingsByWall = new Map<string, Array<{ start: number; end: number; id: string }>>();
  const openings: Opening[] = [];

  for (const item of rawOpenings) {
    if (!item || typeof item !== "object") {
      return { ok: false, error: "Each opening must be an object." };
    }
    const o = item as Record<string, unknown>;
    if (
      typeof o.id !== "string" ||
      !o.id ||
      typeof o.wallId !== "string" ||
      !isFiniteNum(o.offset) ||
      o.offset < 0 ||
      !isFinitePositive(o.width)
    ) {
      return { ok: false, error: "Invalid opening fields." };
    }
    if (o.kind !== "door" && o.kind !== "window" && o.kind !== "passage") {
      return { ok: false, error: `Invalid opening kind on "${o.id}".` };
    }
    const host = wallMap.get(o.wallId);
    if (!host) {
      return { ok: false, error: `Opening "${o.id}" references missing wall "${o.wallId}".` };
    }
    if (o.offset + o.width > host.length + 1e-4) {
      return {
        ok: false,
        error: `Opening "${o.id}" exceeds length of wall "${o.wallId}".`,
      };
    }
    const existing = openingsByWall.get(o.wallId) ?? [];
    const start = o.offset;
    const end = o.offset + o.width;
    for (const prev of existing) {
      if (start < prev.end - 1e-4 && end > prev.start + 1e-4) {
        return {
          ok: false,
          error: `Opening "${o.id}" overlaps "${prev.id}" on wall "${o.wallId}".`,
        };
      }
    }
    existing.push({ start, end, id: o.id });
    openingsByWall.set(o.wallId, existing);

    const swing =
      typeof o.swing === "string" && VALID_SWINGS.has(o.swing as DoorSwing)
        ? (o.swing as DoorSwing)
        : o.kind === "door"
          ? "in-left"
          : undefined;

    openings.push({
      id: o.id,
      wallId: o.wallId,
      kind: o.kind,
      offset: o.offset,
      width: o.width,
      ...(swing ? { swing } : {}),
    });
  }

  const rooms: Room[] = [];
  for (const item of rawRooms) {
    if (!item || typeof item !== "object") {
      return { ok: false, error: "Each room must be an object." };
    }
    const r = item as Record<string, unknown>;
    if (
      typeof r.id !== "string" ||
      !r.id ||
      typeof r.name !== "string" ||
      !r.name.trim() ||
      !isFiniteNum(r.x) ||
      !isFiniteNum(r.y) ||
      !isFinitePositive(r.width) ||
      !isFinitePositive(r.height)
    ) {
      return { ok: false, error: "Invalid room fields." };
    }
    rooms.push({
      id: r.id,
      name: r.name.trim(),
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      ...(typeof r.notes === "string" && r.notes.trim() ? { notes: r.notes.trim() } : {}),
    });
  }

  const columns: Column[] = [];
  if (raw.columns !== undefined) {
    if (!Array.isArray(raw.columns)) {
      return { ok: false, error: "columns must be an array." };
    }
    for (const item of raw.columns) {
      if (!item || typeof item !== "object") {
        return { ok: false, error: "Each column must be an object." };
      }
      const c = item as Record<string, unknown>;
      if (
        typeof c.id !== "string" ||
        !c.id ||
        !isFiniteNum(c.x) ||
        !isFiniteNum(c.y) ||
        !isFinitePositive(c.width) ||
        !isFinitePositive(c.depth)
      ) {
        return { ok: false, error: "Invalid column fields." };
      }
      columns.push({
        id: c.id,
        x: c.x,
        y: c.y,
        width: c.width,
        depth: c.depth,
        ...(typeof c.label === "string" && c.label.trim() ? { label: c.label.trim() } : {}),
      });
    }
  }

  const beams: Beam[] = [];
  if (raw.beams !== undefined) {
    if (!Array.isArray(raw.beams)) {
      return { ok: false, error: "beams must be an array." };
    }
    for (const item of raw.beams) {
      if (!item || typeof item !== "object") {
        return { ok: false, error: "Each beam must be an object." };
      }
      const b = item as Record<string, unknown>;
      if (
        typeof b.id !== "string" ||
        !b.id ||
        !isFiniteNum(b.x1) ||
        !isFiniteNum(b.y1) ||
        !isFiniteNum(b.x2) ||
        !isFiniteNum(b.y2)
      ) {
        return { ok: false, error: "Invalid beam coordinates." };
      }
      const len = Math.hypot(b.x2 - b.x1, b.y2 - b.y1);
      if (len < 0.05) {
        return { ok: false, error: `Beam "${b.id}" is too short.` };
      }
      beams.push({
        id: b.id,
        x1: b.x1,
        y1: b.y1,
        x2: b.x2,
        y2: b.y2,
        width: isFinitePositive(b.width) ? b.width : 0.2,
      });
    }
  }

  const slabs: Slab[] = [];
  if (raw.slabs !== undefined) {
    if (!Array.isArray(raw.slabs)) {
      return { ok: false, error: "slabs must be an array." };
    }
    for (const item of raw.slabs) {
      if (!item || typeof item !== "object") {
        return { ok: false, error: "Each slab must be an object." };
      }
      const s = item as Record<string, unknown>;
      if (
        typeof s.id !== "string" ||
        !s.id ||
        !isFiniteNum(s.x) ||
        !isFiniteNum(s.y) ||
        !isFinitePositive(s.width) ||
        !isFinitePositive(s.height)
      ) {
        return { ok: false, error: "Invalid slab fields." };
      }
      slabs.push({
        id: s.id,
        x: s.x,
        y: s.y,
        width: s.width,
        height: s.height,
        ...(isFinitePositive(s.thicknessMm) ? { thicknessMm: s.thicknessMm } : {}),
        ...(typeof s.label === "string" && s.label.trim() ? { label: s.label.trim() } : {}),
      });
    }
  }

  let grid: GridSystem | undefined;
  if (raw.grid !== undefined && raw.grid !== null) {
    if (typeof raw.grid !== "object") {
      return { ok: false, error: "grid must be an object." };
    }
    const g = raw.grid as Record<string, unknown>;
    const xAxes = parseGridAxes(g.xAxes);
    const yAxes = parseGridAxes(g.yAxes);
    if (!xAxes || !yAxes) {
      return { ok: false, error: "grid.xAxes and grid.yAxes must be arrays of { label, pos }." };
    }
    grid = { xAxes, yAxes };
  }

  const fixtures: Fixture[] = [];
  if (raw.fixtures !== undefined) {
    if (!Array.isArray(raw.fixtures)) {
      return { ok: false, error: "fixtures must be an array." };
    }
    for (const item of raw.fixtures) {
      if (!item || typeof item !== "object") {
        return { ok: false, error: "Each fixture must be an object." };
      }
      const f = item as Record<string, unknown>;
      if (
        typeof f.id !== "string" ||
        !f.id ||
        typeof f.kind !== "string" ||
        !VALID_FIXTURE_KINDS.has(f.kind as FixtureKind) ||
        !isFiniteNum(f.x) ||
        !isFiniteNum(f.y) ||
        !isFinitePositive(f.width) ||
        !isFinitePositive(f.height)
      ) {
        return { ok: false, error: "Invalid fixture fields." };
      }
      fixtures.push({
        id: f.id,
        kind: f.kind as FixtureKind,
        x: f.x,
        y: f.y,
        width: f.width,
        height: f.height,
        ...(isFiniteNum(f.rotation) ? { rotation: f.rotation } : {}),
        ...(typeof f.label === "string" && f.label.trim() ? { label: f.label.trim() } : {}),
        ...(f.layout === "straight" || f.layout === "u-shaped" ? { layout: f.layout } : {}),
        ...(f.direction === "up" || f.direction === "down" ? { direction: f.direction } : {}),
        ...(typeof f.underLabel === "string" && f.underLabel.trim()
          ? { underLabel: f.underLabel.trim() }
          : {}),
        ...(isFinitePositive(f.landingDepth) ? { landingDepth: f.landingDepth } : {}),
      });
    }
  }

  return {
    ok: true,
    data: {
      title: rawTitle,
      unit: "m",
      width: floorWidth,
      height: floorHeight,
      walls,
      openings,
      rooms,
      columns,
      beams,
      ...(slabs.length > 0 ? { slabs } : {}),
      ...(grid ? { grid } : {}),
      fixtures,
    },
  };
}

export function validateFloorLevel(
  input: unknown,
  fallbackIndex = 0
): { ok: true; data: FloorLevel } | { ok: false; error: string } {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Floor must be an object." };
  }
  const raw = input as Record<string, unknown>;
  // AI floors often omit title/levelName; a floor's name never justifies rejecting the plan.
  const hasName =
    (typeof raw.title === "string" && raw.title.trim()) ||
    (typeof raw.levelName === "string" && raw.levelName.trim());
  const base = validateFloorplan(
    hasName ? raw : { ...raw, title: `Floor ${fallbackIndex + 1}` }
  );
  if (!base.ok) return base;
  const id =
    typeof raw.id === "string" && raw.id.trim()
      ? raw.id.trim()
      : `floor-${fallbackIndex + 1}`;
  const levelName =
    typeof raw.levelName === "string" && raw.levelName.trim()
      ? raw.levelName.trim()
      : fallbackIndex === 0
        ? "FIRST FLOOR PLAN (GROUND FLOOR)"
        : `FLOOR ${fallbackIndex + 1} PLAN`;
  const elevation = isFiniteNum(raw.elevation) ? raw.elevation : fallbackIndex * 3.0;

  return {
    ok: true,
    data: {
      ...base.data,
      id,
      levelName,
      elevation,
    },
  };
}

export function validateBuildingPlan(
  input: unknown
): { ok: true; data: BuildingPlan } | { ok: false; error: string } {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "BuildingPlan must be an object." };
  }
  const raw = input as Record<string, unknown>;
  const title =
    typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : "Custom Floorplan";
  if (!Array.isArray(raw.floors) || raw.floors.length === 0) {
    return { ok: false, error: "BuildingPlan must contain at least one floor." };
  }

  const buildingWidth = toPositiveNumber(raw.width);
  const buildingHeight = toPositiveNumber(raw.height);

  const seenIds = new Set<string>();
  const floors: FloorLevel[] = [];
  for (let i = 0; i < raw.floors.length; i++) {
    const rawFloor = raw.floors[i];
    const floorInput =
      rawFloor && typeof rawFloor === "object"
        ? (() => {
            const rf = rawFloor as Record<string, unknown>;
            return {
              ...rf,
              ...(toPositiveNumber(rf.width) === null && buildingWidth !== null
                ? { width: buildingWidth }
                : {}),
              ...(toPositiveNumber(rf.height) === null && buildingHeight !== null
                ? { height: buildingHeight }
                : {}),
            };
          })()
        : rawFloor;
    const res = validateFloorLevel(floorInput, i);
    if (!res.ok) {
      return { ok: false, error: `Floor ${i + 1}: ${res.error}` };
    }
    if (seenIds.has(res.data.id)) {
      return { ok: false, error: `Duplicate floor id "${res.data.id}".` };
    }
    seenIds.add(res.data.id);
    floors.push(res.data);
  }

  return {
    ok: true,
    data: {
      title,
      ...(typeof raw.subtitle === "string" && raw.subtitle.trim()
        ? { subtitle: raw.subtitle.trim() }
        : {}),
      unit: "m",
      floors,
    },
  };
}

function mergeById<T extends { id: string }>(existing: T[], additions: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of existing) byId.set(item.id, item);
  for (const item of additions) byId.set(item.id, item);
  return Array.from(byId.values());
}

export interface FloorPatchOptions {
  appendFixtures?: unknown[];
  appendColumns?: unknown[];
  appendSlabs?: unknown[];
  clearFields?: string[];
}

/**
 * Merges a partial AI floor patch onto an existing FloorLevel without wiping
 * omitted structural arrays (columns, beams, grid, fixtures, walls, openings, rooms).
 */
export function mergeFloorPatch(
  existing: FloorLevel,
  patch: Record<string, unknown> | undefined,
  options: FloorPatchOptions = {}
): { ok: true; data: FloorLevel } | { ok: false; error: string } {
  const clear = new Set(options.clearFields ?? []);
  const p = patch ?? {};

  const mergedCandidate: Record<string, unknown> = {
    id: existing.id,
    levelName:
      typeof p.levelName === "string" && p.levelName.trim()
        ? p.levelName.trim()
        : existing.levelName,
    elevation: isFiniteNum(p.elevation) ? p.elevation : existing.elevation,
    title:
      typeof p.title === "string" && p.title.trim() ? p.title.trim() : existing.title,
    unit: "m",
    width: isFinitePositive(p.width) ? p.width : existing.width,
    height: isFinitePositive(p.height) ? p.height : existing.height,
    walls: Array.isArray(p.walls) && p.walls.length > 0 ? p.walls : existing.walls,
    openings: Array.isArray(p.openings) ? p.openings : existing.openings,
    rooms: Array.isArray(p.rooms) && p.rooms.length > 0 ? p.rooms : existing.rooms,
    columns: clear.has("columns")
      ? []
      : Array.isArray(p.columns) && p.columns.length > 0
        ? p.columns
        : existing.columns ?? [],
    beams: clear.has("beams")
      ? []
      : Array.isArray(p.beams) && p.beams.length > 0
        ? p.beams
        : existing.beams ?? [],
    slabs: clear.has("slabs")
      ? []
      : Array.isArray(p.slabs) && p.slabs.length > 0
        ? p.slabs
        : existing.slabs ?? [],
    grid: clear.has("grid")
      ? undefined
      : p.grid && typeof p.grid === "object"
        ? p.grid
        : existing.grid,
    fixtures: clear.has("fixtures")
      ? []
      : Array.isArray(p.fixtures) && p.fixtures.length > 0
        ? p.fixtures
        : existing.fixtures ?? [],
  };

  if (Array.isArray(options.appendColumns) && options.appendColumns.length > 0) {
    const baseCols = (mergedCandidate.columns as Column[]) ?? [];
    mergedCandidate.columns = mergeById(
      baseCols,
      options.appendColumns as Column[]
    );
  }

  if (Array.isArray(options.appendSlabs) && options.appendSlabs.length > 0) {
    const baseSlabs = (mergedCandidate.slabs as Slab[]) ?? [];
    mergedCandidate.slabs = mergeById(
      baseSlabs,
      options.appendSlabs as Slab[]
    );
  }

  if (Array.isArray(options.appendFixtures) && options.appendFixtures.length > 0) {
    const baseFx = (mergedCandidate.fixtures as Fixture[]) ?? [];
    mergedCandidate.fixtures = mergeById(
      baseFx,
      options.appendFixtures as Fixture[]
    );
  }

  return validateFloorLevel(mergedCandidate, 0);
}

export function floorplanToBuilding(plan: Floorplan): BuildingPlan {
  return {
    title: plan.title,
    unit: "m",
    floors: [
      {
        ...plan,
        id: "floor-1",
        levelName: "FIRST FLOOR PLAN (GROUND FLOOR)",
        elevation: 0,
      },
    ],
  };
}
