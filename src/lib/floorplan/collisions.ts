import { compileFloorplan } from "./geometry";
import type { Fixture, FloorLevel, Floorplan } from "./schema";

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

function fixtureBox(f: Fixture): AABB {
  return {
    minX: f.x,
    minY: f.y,
    maxX: f.x + f.width,
    maxY: f.y + f.height,
  };
}

function findSingleFixtureViolation(
  f: Fixture,
  plan: Floorplan,
  wallBoxes: Array<{ wallId: string; box: AABB }>,
  doorBoxes: Array<{ openingId: string; box: AABB }>,
  colBoxes: Array<{ id: string; box: AABB }>,
  priorFixtures: Fixture[]
): string | null {
  const raw = fixtureBox(f);

  // 1. Envelope bounds (allow flush against 0.20 m exterior wall)
  if (
    raw.minX < 0.18 ||
    raw.minY < 0.18 ||
    raw.maxX > plan.width - 0.18 ||
    raw.maxY > plan.height - 0.18
  ) {
    return `Fixture "${f.id}" (${f.kind}) extends outside interior building envelope.`;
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

  // 5. Fixture-to-fixture overlap (sink/stove may sit on kitchen-counter)
  for (const other of priorFixtures) {
    if (canShareCounter(f, other)) continue;
    if (intersects(wallCheckBox, shrinkBox(fixtureBox(other), 0.03))) {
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

export function checkFloorCollisions(plan: Floorplan): SpatialViolation[] {
  const fixtures = plan.fixtures ?? [];
  if (fixtures.length === 0) return [];

  const { wallBoxes, doorBoxes, colBoxes } = buildObstacleBoxes(plan);
  const violations: SpatialViolation[] = [];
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
