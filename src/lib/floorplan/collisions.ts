import { compileFloorplan } from "./geometry";
import type {
  Beam,
  Column,
  Fixture,
  FloorLevel,
  Floorplan,
  GridAxis,
  Room,
  Wall,
} from "./schema";

export interface SpatialViolation {
  fixtureId: string;
  reason: string;
}

interface AABB {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function aabbFromPoints(pts: Array<[number, number]>): AABB {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

function shrinkBox(box: AABB, margin: number): AABB {
  const w = box.maxX - box.minX;
  const h = box.maxY - box.minY;
  const mx = Math.min(margin, w * 0.25);
  const my = Math.min(margin, h * 0.25);
  return {
    minX: box.minX + mx,
    minY: box.minY + my,
    maxX: box.maxX - mx,
    maxY: box.maxY - my,
  };
}

function intersects(a: AABB, b: AABB): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

function canShareCounter(a: Fixture, b: Fixture): boolean {
  const onCounterA = a.kind === "sink" || a.kind === "stove";
  const onCounterB = b.kind === "sink" || b.kind === "stove";
  return (
    (a.kind === "kitchen-counter" && onCounterB) ||
    (b.kind === "kitchen-counter" && onCounterA)
  );
}

/**
 * Computes the true floor footprint of a fixture, including drawn chairs
 * for dining tables (+0.40 m top/bottom) and desks (+0.45 m bottom).
 */
export function fixtureCollisionBox(f: Fixture): AABB {
  if (f.kind === "dining") {
    return {
      minX: f.x,
      minY: f.y - 0.4,
      maxX: f.x + f.width,
      maxY: f.y + f.height + 0.4,
    };
  }
  if (f.kind === "desk") {
    return {
      minX: f.x,
      minY: f.y - 0.45,
      maxX: f.x + f.width,
      maxY: f.y + f.height,
    };
  }
  return {
    minX: f.x,
    minY: f.y,
    maxX: f.x + f.width,
    maxY: f.y + f.height,
  };
}

function pointToSegmentDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function roomAtPoint(rooms: Room[], px: number, py: number): Room | undefined {
  return rooms.find(
    (r) => px >= r.x && px <= r.x + r.width && py >= r.y && py <= r.y + r.height
  );
}

function findSingleFixtureViolation(
  f: Fixture,
  plan: Floorplan,
  wallBoxes: Array<{ wallId: string; box: AABB }>,
  doorBoxes: Array<{ openingId: string; box: AABB }>,
  colBoxes: Array<{ id: string; box: AABB }>,
  priorFixtures: Fixture[]
): string | null {
  const raw = fixtureCollisionBox(f);

  // 1. Envelope bounds (allow flush against 0.20 m exterior wall)
  if (
    raw.minX < 0.18 ||
    raw.minY < 0.18 ||
    raw.maxX > plan.width - 0.18 ||
    raw.maxY > plan.height - 0.18
  ) {
    return `Fixture "${f.id}" (${f.kind}) or its chairs extend outside the interior envelope.`;
  }

  // 2. Wall penetration
  const wallCheckBox = shrinkBox(raw, 0.03);
  for (const w of wallBoxes) {
    if (intersects(wallCheckBox, w.box)) {
      return `Fixture "${f.id}" (${f.kind}) intersects wall "${w.wallId}".`;
    }
  }

  // 3. Door swing clearance
  for (const d of doorBoxes) {
    if (intersects(raw, d.box)) {
      return `Fixture "${f.id}" (${f.kind}) blocks door swing "${d.openingId}".`;
    }
  }

  // 4. Structural column collision
  const colCheckBox = shrinkBox(raw, 0.04);
  for (const c of colBoxes) {
    if (intersects(colCheckBox, c.box)) {
      return `Fixture "${f.id}" (${f.kind}) intersects structural column "${c.id}".`;
    }
  }

  // 5. Stair buildability & bottom landing clearance
  if (f.kind === "stairs") {
    const isUShaped =
      f.layout === "u-shaped" || (!f.layout && f.width >= 1.4 && f.height >= 2.2);
    if (!isUShaped && f.height < 3.5) {
      return `Straight stair "${f.id}" (${f.height.toFixed(2)}m run) is too steep for a 3.0m storey; use layout: "u-shaped" (width >= 1.5m, height >= 2.4m) or >= 3.5m run.`;
    }
    if (isUShaped && (f.width < 1.5 || f.height < 2.4)) {
      return `U-shaped stair "${f.id}" (${f.width.toFixed(2)}m x ${f.height.toFixed(2)}m) is too compact; minimum 1.5m x 2.4m.`;
    }
    const landingBox: AABB = {
      minX: f.x + 0.05,
      minY: f.y - 0.8,
      maxX: f.x + f.width - 0.05,
      maxY: f.y - 0.04,
    };
    for (const d of doorBoxes) {
      if (intersects(landingBox, d.box)) {
        return `Door "${d.openingId}" swings into the foot of stair "${f.id}" without a bottom landing.`;
      }
    }
  }

  // 6. Fixture-to-fixture overlap (sink/stove may sit on kitchen-counter)
  for (const other of priorFixtures) {
    if (canShareCounter(f, other)) continue;
    if (intersects(wallCheckBox, shrinkBox(fixtureCollisionBox(other), 0.03))) {
      return `Fixture "${f.id}" (${f.kind}) overlaps fixture "${other.id}" (${other.kind}).`;
    }
  }

  return null;
}

function buildObstacleBoxes(plan: Floorplan) {
  const compiled = compileFloorplan(plan);
  const wallBoxes = compiled.wallPolygons.map((w) => ({
    wallId: w.wallId,
    box: aabbFromPoints(w.points),
  }));
  const doorBoxes = compiled.doors.map((d) => ({
    openingId: d.openingId,
    box: shrinkBox(
      aabbFromPoints([
        [d.arc.cx, d.arc.cy],
        d.arc.startPoint,
        d.arc.endPoint,
      ]),
      0.05
    ),
  }));
  const colBoxes = compiled.columns.map((c) => ({
    id: c.id,
    box: aabbFromPoints(c.points),
  }));
  return { wallBoxes, doorBoxes, colBoxes };
}

function checkColumnAlignmentAndOpenings(
  plan: Floorplan,
  doorBoxes: Array<{ openingId: string; box: AABB }>
): SpatialViolation[] {
  const violations: SpatialViolation[] = [];
  const wallById = new Map<string, Wall>();
  for (const w of plan.walls) wallById.set(w.id, w);

  for (const col of plan.columns ?? []) {
    // 1. Must sit on at least one wall centerline
    let onAnyWall = false;
    for (const w of plan.walls) {
      const dist = pointToSegmentDist(col.x, col.y, w.x1, w.y1, w.x2, w.y2);
      if (dist <= w.thickness / 2 + 0.08) {
        onAnyWall = true;
        break;
      }
    }
    if (!onAnyWall) {
      violations.push({
        fixtureId: col.id,
        reason: `Structural column "${col.id}" at (${col.x}, ${col.y}) floats off wall centerlines; align columns where walls meet.`,
      });
    }

    // 2. Must not sit inside any door/window/passage opening along a host wall
    const halfSpan = Math.max(col.width, col.depth) / 2;
    for (const op of plan.openings) {
      const w = wallById.get(op.wallId);
      if (!w) continue;
      const dx = w.x2 - w.x1;
      const dy = w.y2 - w.y1;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const ux = dx / len;
      const uy = dy / len;
      const nx = -uy;
      const ny = ux;
      const rx = col.x - w.x1;
      const ry = col.y - w.y1;
      const perp = Math.abs(rx * nx + ry * ny);
      if (perp > w.thickness / 2 + halfSpan + 0.02) continue;

      const along = rx * ux + ry * uy;
      const cStart = along - halfSpan;
      const cEnd = along + halfSpan;
      if (cStart < op.offset + op.width - 0.03 && cEnd > op.offset + 0.03) {
        violations.push({
          fixtureId: col.id,
          reason: `Structural column "${col.id}" sits inside ${op.kind} opening "${op.id}" on wall "${w.id}".`,
        });
      }
    }

    // 3. Must not block door swing arc
    const colBox = shrinkBox(
      {
        minX: col.x - col.width / 2,
        minY: col.y - col.depth / 2,
        maxX: col.x + col.width / 2,
        maxY: col.y + col.depth / 2,
      },
      0.03
    );
    for (const d of doorBoxes) {
      if (intersects(colBox, d.box)) {
        violations.push({
          fixtureId: col.id,
          reason: `Structural column "${col.id}" blocks door swing "${d.openingId}".`,
        });
      }
    }
  }

  return violations;
}

function checkRoomsAndCirculation(plan: Floorplan): SpatialViolation[] {
  const violations: SpatialViolation[] = [];

  // Duplicate room names on same floor
  const seenNames = new Set<string>();
  for (const r of plan.rooms) {
    const key = r.name.trim().toUpperCase();
    if (seenNames.has(key)) {
      violations.push({
        fixtureId: r.id,
        reason: `Duplicate room name "${r.name}" on the same floor; give every room a unique name.`,
      });
    } else {
      seenNames.add(key);
    }
  }

  // Bedroom and bathroom doors should not open directly into a kitchen,
  // and hallways/corridors must serve at least 2 doors.
  const wallById = new Map<string, Wall>();
  for (const w of plan.walls) wallById.set(w.id, w);

  const isHallway = (name: string) => /\b(HALLWAY|CORRIDOR)\b/i.test(name);
  const isBath = (name: string) =>
    /\b(BATH|BATHROOM|CR|T&B|WC|TOILET|RESTROOM)\b/i.test(name);
  const isDedicatedKitchen = (name: string) =>
    /\bKITCHEN\b/i.test(name) && !/\bLIVING\b/i.test(name);

  const hallDoorCount = new Map<string, number>();

  for (const op of plan.openings) {
    if (op.kind !== "door") continue;
    const w = wallById.get(op.wallId);
    if (!w) continue;
    const dx = w.x2 - w.x1;
    const dy = w.y2 - w.y1;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const midT = op.offset + op.width / 2;
    const mx = w.x1 + ux * midT;
    const my = w.y1 + uy * midT;

    const rA = roomAtPoint(plan.rooms, mx + nx * 0.35, my + ny * 0.35);
    const rB = roomAtPoint(plan.rooms, mx - nx * 0.35, my - ny * 0.35);

    if (rA && isHallway(rA.name)) {
      hallDoorCount.set(rA.id, (hallDoorCount.get(rA.id) ?? 0) + 1);
    }
    if (rB && isHallway(rB.name) && rB.id !== rA?.id) {
      hallDoorCount.set(rB.id, (hallDoorCount.get(rB.id) ?? 0) + 1);
    }

    if (rA && rB) {
      const aBed = /\bBED/i.test(rA.name);
      const bBed = /\bBED/i.test(rB.name);
      const aKit = isDedicatedKitchen(rA.name);
      const bKit = isDedicatedKitchen(rB.name);
      if ((aBed && bKit) || (bBed && aKit)) {
        violations.push({
          fixtureId: op.id,
          reason: `Door "${op.id}" connects a bedroom directly to a kitchen; route bedroom doors onto a hallway or living zone.`,
        });
      }
      if ((isBath(rA.name) && bKit) || (isBath(rB.name) && aKit)) {
        violations.push({
          fixtureId: op.id,
          reason: `Door "${op.id}" connects a bathroom directly to a kitchen; route bathroom doors onto a hallway or living zone.`,
        });
      }
    }
  }

  for (const r of plan.rooms) {
    if (!isHallway(r.name)) continue;
    const count = hallDoorCount.get(r.id) ?? 0;
    if (count < 2) {
      violations.push({
        fixtureId: r.id,
        reason: `Room "${r.name}" only serves ${count} door(s); a real hallway must connect at least 2 doors (e.g. bedrooms and bathroom) as a central circulation spine, not a dead-end alcove.`,
      });
    }
  }

  return violations;
}

export function checkFloorBuildability(plan: Floorplan): SpatialViolation[] {
  const { wallBoxes, doorBoxes, colBoxes } = buildObstacleBoxes(plan);
  const violations: SpatialViolation[] = [
    ...checkColumnAlignmentAndOpenings(plan, doorBoxes),
    ...checkRoomsAndCirculation(plan),
  ];

  const fixtures = plan.fixtures ?? [];
  const accepted: Fixture[] = [];

  for (const f of fixtures) {
    const reason = findSingleFixtureViolation(
      f,
      plan,
      wallBoxes,
      doorBoxes,
      colBoxes,
      accepted
    );
    if (reason) {
      violations.push({ fixtureId: f.id, reason });
    } else {
      accepted.push(f);
    }
  }

  return violations;
}

export const checkFloorCollisions = checkFloorBuildability;

export function sanitizeCollidingFixtures(floor: FloorLevel): {
  floor: FloorLevel;
  removed: SpatialViolation[];
} {
  const fixtures = floor.fixtures ?? [];
  if (fixtures.length === 0) return { floor, removed: [] };

  const { wallBoxes, doorBoxes, colBoxes } = buildObstacleBoxes(floor);
  const kept: Fixture[] = [];
  const removed: SpatialViolation[] = [];

  for (const f of fixtures) {
    const reason = findSingleFixtureViolation(
      f,
      floor,
      wallBoxes,
      doorBoxes,
      colBoxes,
      kept
    );
    if (reason) {
      removed.push({ fixtureId: f.id, reason });
    } else {
      kept.push(f);
    }
  }

  if (removed.length === 0) return { floor, removed };
  return {
    floor: { ...floor, fixtures: kept },
    removed,
  };
}

function dedupeSorted(values: number[], tol = 0.02): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) {
    const r = Number(v.toFixed(3));
    if (out.length === 0 || Math.abs(r - out[out.length - 1]) > tol) {
      out.push(r);
    }
  }
  return out;
}

function snapCoord(value: number, lines: number[], maxDist = 0.75): number {
  let best = value;
  let bestDist = maxDist;
  for (const line of lines) {
    const d = Math.abs(line - value);
    if (d <= bestDist) {
      bestDist = d;
      best = line;
    }
  }
  return best;
}

function snapAxisWithValidAnchors(
  axes: GridAxis[],
  lines: number[],
  anchoredPositions: number[]
): GridAxis[] {
  const out: GridAxis[] = [];
  for (const axis of axes) {
    const pos = resolveCoord(axis.pos, lines, anchoredPositions);
    if (!out.some((a) => Math.abs(a.pos - pos) <= 0.02)) {
      out.push({ ...axis, pos });
    }
  }
  return out;
}

function resolveCoord(
  value: number,
  lines: number[],
  anchoredPositions: number[]
): number {
  if (lines.some((l) => Math.abs(l - value) <= 0.02)) return value;
  if (anchoredPositions.some((p) => Math.abs(p - value) <= 0.05)) return value;
  return snapCoord(value, lines);
}

/**
 * Snap misaligned structural grid axes, columns, and beams onto actual wall
 * centerlines while preserving already-valid columns and dropping columns that
 * sit inside wall openings or block door swings.
 */
export function snapStructureToWalls(floor: FloorLevel): FloorLevel {
  const xLines = dedupeSorted(
    floor.walls
      .filter((w) => Math.abs(w.x1 - w.x2) < 0.05)
      .map((w) => (w.x1 + w.x2) / 2)
  );
  const yLines = dedupeSorted(
    floor.walls
      .filter((w) => Math.abs(w.y1 - w.y2) < 0.05)
      .map((w) => (w.y1 + w.y2) / 2)
  );

  const { doorBoxes } = buildObstacleBoxes(floor);
  const isColValid = (col: Column) =>
    checkColumnAlignmentAndOpenings({ ...floor, columns: [col] }, doorBoxes)
      .length === 0;

  const validOriginals = (floor.columns ?? []).filter(isColValid);
  const anchoredX = validOriginals.map((c) => c.x);
  const anchoredY = validOriginals.map((c) => c.y);

  const columns: Column[] = [];
  for (const col of floor.columns ?? []) {
    const sx = snapCoord(col.x, xLines);
    const sy = snapCoord(col.y, yLines);
    const candidates: Column[] = isColValid(col)
      ? [col]
      : [
          { ...col, x: sx, y: sy },
          { ...col, x: sx, y: col.y },
          { ...col, x: col.x, y: sy },
        ];
    const resolved = candidates.find(isColValid);
    if (!resolved) continue;
    if (columns.some((c) => Math.hypot(c.x - resolved.x, c.y - resolved.y) < 0.15)) {
      continue;
    }
    columns.push(resolved);
  }

  const grid = floor.grid
    ? {
        xAxes: snapAxisWithValidAnchors(floor.grid.xAxes, xLines, anchoredX),
        yAxes: snapAxisWithValidAnchors(floor.grid.yAxes, yLines, anchoredY),
      }
    : undefined;

  const beams: Beam[] = [];
  for (const beam of floor.beams ?? []) {
    const x1 = resolveCoord(beam.x1, xLines, anchoredX);
    const y1 = resolveCoord(beam.y1, yLines, anchoredY);
    const x2 = resolveCoord(beam.x2, xLines, anchoredX);
    const y2 = resolveCoord(beam.y2, yLines, anchoredY);
    if (Math.hypot(x2 - x1, y2 - y1) < 0.05) continue;
    beams.push({ ...beam, x1, y1, x2, y2 });
  }

  return {
    ...floor,
    ...(grid ? { grid } : {}),
    ...(floor.columns ? { columns } : {}),
    ...(floor.beams ? { beams } : {}),
  };
}
