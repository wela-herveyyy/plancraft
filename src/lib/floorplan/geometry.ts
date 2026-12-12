import type {
  BuildingPlan,
  DoorSwing,
  Fixture,
  Floorplan,
  Opening,
  Room,
} from "./schema";

export type Point2D = [number, number];

export interface WallPolygon {
  wallId: string;
  points: [Point2D, Point2D, Point2D, Point2D];
}

export interface CompiledDoor {
  openingId: string;
  leaf: [Point2D, Point2D, Point2D, Point2D];
  arc: {
    cx: number;
    cy: number;
    r: number;
    startDeg: number;
    endDeg: number;
    startPoint: Point2D;
    endPoint: Point2D;
  };
}

export interface CompiledLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface CompiledWindow {
  openingId: string;
  lines: CompiledLine[];
}

export interface CompiledColumn {
  id: string;
  cx: number;
  cy: number;
  points: [Point2D, Point2D, Point2D, Point2D];
  diag1: CompiledLine;
  diag2: CompiledLine;
  label?: string;
}

export interface CompiledBeam {
  id: string;
  line1: CompiledLine;
  line2: CompiledLine;
}

export interface CompiledSlab {
  id: string;
  points: [Point2D, Point2D, Point2D, Point2D];
  cx: number;
  cy: number;
  label: string;
}

export interface CompiledGridLine {
  axis: "x" | "y";
  label: string;
  line: CompiledLine;
  bubble: {
    cx: number;
    cy: number;
    r: number;
  };
}

export type FixtureLayer = "A-STAIR" | "A-PLMB" | "A-FURN";

export interface CompiledFixture {
  id: string;
  kind: Fixture["kind"];
  layer: FixtureLayer;
  rects: Array<[Point2D, Point2D, Point2D, Point2D]>;
  lines: CompiledLine[];
  circles: Array<{ cx: number; cy: number; r: number }>;
  labels: Array<{ text: string; cx: number; cy: number; size?: number }>;
}

export interface CompiledLabel {
  roomId: string;
  name: string;
  sizeText: string;
  cx: number;
  cy: number;
}

export interface CompiledDimension {
  p1: Point2D;
  p2: Point2D;
  offsetPoint: Point2D;
  text: string;
  orientation: "horizontal" | "vertical";
}

export interface CompiledFloorplan {
  title: string;
  width: number;
  height: number;
  areaSqm: number;
  wallPolygons: WallPolygon[];
  wallHatches: CompiledLine[];
  doors: CompiledDoor[];
  windows: CompiledWindow[];
  columns: CompiledColumn[];
  beams: CompiledBeam[];
  slabs: CompiledSlab[];
  gridLines: CompiledGridLine[];
  fixtures: CompiledFixture[];
  labels: CompiledLabel[];
  dimensions: CompiledDimension[];
}

export interface CompiledFloorEntry {
  floorId: string;
  levelName: string;
  elevation: number;
  offsetX: number;
  compiled: CompiledFloorplan;
  rooms: Room[];
}

export interface CompiledBuilding {
  title: string;
  subtitle?: string;
  totalAreaSqm: number;
  floors: CompiledFloorEntry[];
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  };
}

function normAngle(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function rectFromBox(x: number, y: number, w: number, h: number): [Point2D, Point2D, Point2D, Point2D] {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
}

function makeSegmentRect(
  x1: number,
  y1: number,
  ux: number,
  uy: number,
  nx: number,
  ny: number,
  t0: number,
  t1: number,
  ht: number
): [Point2D, Point2D, Point2D, Point2D] {
  return [
    [x1 + ux * t0 - nx * ht, y1 + uy * t0 - ny * ht],
    [x1 + ux * t1 - nx * ht, y1 + uy * t1 - ny * ht],
    [x1 + ux * t1 + nx * ht, y1 + uy * t1 + ny * ht],
    [x1 + ux * t0 + nx * ht, y1 + uy * t0 + ny * ht],
  ];
}

function getFixtureLayer(kind: Fixture["kind"]): FixtureLayer {
  if (kind === "stairs") return "A-STAIR";
  if (kind === "toilet" || kind === "sink" || kind === "shower") return "A-PLMB";
  return "A-FURN";
}

function addWallHatches(
  out: CompiledLine[],
  x1: number,
  y1: number,
  ux: number,
  uy: number,
  nx: number,
  ny: number,
  t0: number,
  t1: number,
  ht: number
) {
  if (t1 - t0 < 0.35) return;
  const skew = ht * 0.7;
  for (let t = t0 + 0.325; t <= t1 - 0.18; t += 0.65) {
    out.push({
      x1: x1 + ux * (t - skew) - nx * ht,
      y1: y1 + uy * (t - skew) - ny * ht,
      x2: x1 + ux * (t + skew) + nx * ht,
      y2: y1 + uy * (t + skew) + ny * ht,
    });
  }
}

function compileFixture(f: Fixture): CompiledFixture {
  const { x, y, width: w, height: h } = f;
  const rects: Array<[Point2D, Point2D, Point2D, Point2D]> = [rectFromBox(x, y, w, h)];
  const lines: CompiledLine[] = [];
  const circles: Array<{ cx: number; cy: number; r: number }> = [];
  const labels: CompiledFixture["labels"] = [];
  const layer = getFixtureLayer(f.kind);

  switch (f.kind) {
    case "bed": {
      const pw = Math.min(w * 0.36, 0.65);
      const ph = Math.min(h * 0.22, 0.4);
      const py = y + h - ph - 0.1;
      rects.push(rectFromBox(x + 0.1, py, pw, ph));
      rects.push(rectFromBox(x + w - pw - 0.1, py, pw, ph));
      lines.push({ x1: x, y1: y + h * 0.65, x2: x + w, y2: y + h * 0.65 });
      break;
    }
    case "sofa": {
      const arm = Math.min(w * 0.12, 0.22);
      const back = Math.min(h * 0.24, 0.25);
      rects.push(rectFromBox(x + arm, y, w - arm * 2, h - back));
      lines.push({ x1: x + w / 2, y1: y, x2: x + w / 2, y2: y + h - back });
      break;
    }
    case "dining": {
      const chair = 0.34;
      const cw = Math.min(w * 0.24, 0.45);
      rects.push(rectFromBox(x + w * 0.2 - cw / 2, y + h + 0.06, cw, chair));
      rects.push(rectFromBox(x + w * 0.8 - cw / 2, y + h + 0.06, cw, chair));
      rects.push(rectFromBox(x + w * 0.2 - cw / 2, y - chair - 0.06, cw, chair));
      rects.push(rectFromBox(x + w * 0.8 - cw / 2, y - chair - 0.06, cw, chair));
      break;
    }
    case "desk": {
      rects.push(rectFromBox(x + w * 0.35, y + h * 0.15, w * 0.3, h * 0.25));
      circles.push({ cx: x + w / 2, cy: y - 0.25, r: 0.2 });
      break;
    }
    case "kitchen-counter": {
      lines.push({ x1: x, y1: y + 0.06, x2: x + w, y2: y + 0.06 });
      break;
    }
    case "stove": {
      const r = Math.min(w, h) * 0.16;
      circles.push(
        { cx: x + w * 0.3, cy: y + h * 0.32, r },
        { cx: x + w * 0.7, cy: y + h * 0.32, r },
        { cx: x + w * 0.3, cy: y + h * 0.68, r },
        { cx: x + w * 0.7, cy: y + h * 0.68, r }
      );
      break;
    }
    case "sink": {
      rects.push(rectFromBox(x + 0.06, y + 0.06, w - 0.12, h - 0.12));
      circles.push({ cx: x + w / 2, cy: y + h / 2, r: Math.min(w, h) * 0.08 });
      break;
    }
    case "toilet": {
      const tankH = h * 0.32;
      rects.push(rectFromBox(x, y + h - tankH, w, tankH));
      circles.push({ cx: x + w / 2, cy: y + (h - tankH) * 0.48, r: Math.min(w, h) * 0.36 });
      break;
    }
    case "shower": {
      lines.push(
        { x1: x, y1: y, x2: x + w, y2: y + h },
        { x1: x + w, y1: y, x2: x, y2: y + h }
      );
      circles.push({ cx: x + w / 2, cy: y + h / 2, r: Math.min(w, h) * 0.07 });
      break;
    }
    case "stairs": {
      const isUShaped = f.layout === "u-shaped" || (!f.layout && w >= 1.4 && h >= 2.2);
      if (isUShaped) {
        const landingDepth = Math.min(f.landingDepth ?? Math.min(h * 0.34, 0.95), h * 0.45);
        const yLanding = y + h - landingDepth;
        const flightH = yLanding - y;
        const steps = Math.max(4, Math.round(flightH / 0.26));
        const stepH = flightH / steps;
        const midX = x + w / 2;

        // Top landing divider & center flight divider
        lines.push({ x1: x, y1: yLanding, x2: x + w, y2: yLanding });
        lines.push({ x1: midX, y1: y, x2: midX, y2: yLanding });
        for (let i = 1; i < steps; i++) {
          lines.push({ x1: x, y1: y + i * stepH, x2: x + w, y2: y + i * stepH });
        }

        if (f.direction === "down") {
          const cx = x + w * 0.75;
          const yTop = yLanding - 0.16;
          const yTip = y + 0.16;
          lines.push({ x1: cx, y1: yTop, x2: cx, y2: yTip });
          lines.push({ x1: cx, y1: yTip, x2: cx - 0.12, y2: yTip + 0.16 });
          lines.push({ x1: cx, y1: yTip, x2: cx + 0.12, y2: yTip + 0.16 });
          labels.push({ text: f.label ?? "DN", cx, cy: yLanding + 0.12, size: 0.13 });
        } else {
          const cx = x + w * 0.25;
          const yBot = y + 0.22;
          const yTip = yLanding - 0.16;
          lines.push({ x1: cx, y1: yBot, x2: cx, y2: yTip });
          lines.push({ x1: cx, y1: yTip, x2: cx - 0.12, y2: yTip - 0.16 });
          lines.push({ x1: cx, y1: yTip, x2: cx + 0.12, y2: yTip - 0.16 });
          labels.push({ text: f.label ?? "UP", cx, cy: y + 0.11, size: 0.13 });
          if (f.underLabel) {
            const parts = f.underLabel.split(" ");
            if (parts.length === 2) {
              labels.push({
                text: parts[0],
                cx: x + w * 0.75,
                cy: y + flightH * 0.52 + 0.07,
                size: 0.085,
              });
              labels.push({
                text: parts[1],
                cx: x + w * 0.75,
                cy: y + flightH * 0.52 - 0.07,
                size: 0.08,
              });
            } else {
              labels.push({
                text: f.underLabel,
                cx: x + w * 0.75,
                cy: y + flightH * 0.52,
                size: 0.08,
              });
            }
          }
        }
      } else {
        const steps = Math.max(4, Math.round(h / 0.26));
        const stepH = h / steps;
        for (let i = 1; i < steps; i++) {
          lines.push({ x1: x, y1: y + i * stepH, x2: x + w, y2: y + i * stepH });
        }
        const cx = x + w / 2;
        if (f.direction === "down") {
          lines.push({ x1: cx, y1: y + h - 0.15, x2: cx, y2: y + 0.15 });
          lines.push({ x1: cx, y1: y + 0.15, x2: cx - 0.11, y2: y + 0.3 });
          lines.push({ x1: cx, y1: y + 0.15, x2: cx + 0.11, y2: y + 0.3 });
          labels.push({ text: f.label ?? "DN", cx, cy: y + h - 0.25, size: 0.13 });
        } else {
          lines.push({ x1: cx, y1: y + 0.2, x2: cx, y2: y + h - 0.15 });
          lines.push({ x1: cx, y1: y + h - 0.15, x2: cx - 0.11, y2: y + h - 0.3 });
          lines.push({ x1: cx, y1: y + h - 0.15, x2: cx + 0.11, y2: y + h - 0.3 });
          labels.push({ text: f.label ?? "UP", cx, cy: y + 0.12, size: 0.13 });
        }
      }
      break;
    }
  }

  return { id: f.id, kind: f.kind, layer, rects, lines, circles, labels };
}

export function compileFloorplan(plan: Floorplan): CompiledFloorplan {
  const openingsByWall = new Map<string, Opening[]>();
  for (const op of plan.openings) {
    const list = openingsByWall.get(op.wallId) ?? [];
    list.push(op);
    openingsByWall.set(op.wallId, list);
  }

  const wallPolygons: WallPolygon[] = [];
  const wallHatches: CompiledLine[] = [];
  const doors: CompiledDoor[] = [];
  const windows: CompiledWindow[] = [];

  for (const wall of plan.walls) {
    const dx = wall.x2 - wall.x1;
    const dy = wall.y2 - wall.y1;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;

    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const ht = wall.thickness / 2;
    const theta = (Math.atan2(uy, ux) * 180) / Math.PI;

    const ops = [...(openingsByWall.get(wall.id) ?? [])].sort(
      (a, b) => a.offset - b.offset
    );

    let cursor = 0;
    for (const op of ops) {
      const start = Math.max(0, Math.min(len, op.offset));
      const end = Math.max(start, Math.min(len, op.offset + op.width));

      if (start - cursor > 1e-4) {
        wallPolygons.push({
          wallId: wall.id,
          points: makeSegmentRect(wall.x1, wall.y1, ux, uy, nx, ny, cursor, start, ht),
        });
        addWallHatches(wallHatches, wall.x1, wall.y1, ux, uy, nx, ny, cursor, start, ht);
      }

      if (op.kind === "window") {
        const offsets = [-ht, -ht * 0.3, ht * 0.3, ht];
        const lines: CompiledLine[] = offsets.map((off) => ({
          x1: wall.x1 + ux * start + nx * off,
          y1: wall.y1 + uy * start + ny * off,
          x2: wall.x1 + ux * end + nx * off,
          y2: wall.y1 + uy * end + ny * off,
        }));
        windows.push({ openingId: op.id, lines });
      } else if (op.kind === "door") {
        const swing: DoorSwing = op.swing ?? "in-left";
        const isIn = swing.startsWith("in");
        const isLeft = swing.endsWith("left");
        const sideSign = isIn ? 1 : -1;

        const hingeT = isLeft ? start : end;
        const hx = wall.x1 + ux * hingeT + nx * (sideSign * ht);
        const hy = wall.y1 + uy * hingeT + ny * (sideSign * ht);

        const openDirX = sideSign * nx;
        const openDirY = sideSign * ny;
        const leafThick = 0.04;
        const thickDirX = isLeft ? ux : -ux;
        const thickDirY = isLeft ? uy : -uy;

        const leaf: [Point2D, Point2D, Point2D, Point2D] = [
          [hx, hy],
          [hx + openDirX * op.width, hy + openDirY * op.width],
          [
            hx + openDirX * op.width + thickDirX * leafThick,
            hy + openDirY * op.width + thickDirY * leafThick,
          ],
          [hx + thickDirX * leafThick, hy + thickDirY * leafThick],
        ];

        let startDeg: number;
        let endDeg: number;
        if (isIn && isLeft) {
          startDeg = normAngle(theta);
          endDeg = normAngle(theta + 90);
        } else if (!isIn && isLeft) {
          startDeg = normAngle(theta - 90);
          endDeg = normAngle(theta);
        } else if (isIn && !isLeft) {
          startDeg = normAngle(theta + 90);
          endDeg = normAngle(theta + 180);
        } else {
          startDeg = normAngle(theta + 180);
          endDeg = normAngle(theta + 270);
        }

        const startPoint: Point2D = [
          hx + Math.cos(degToRad(startDeg)) * op.width,
          hy + Math.sin(degToRad(startDeg)) * op.width,
        ];
        const endPoint: Point2D = [
          hx + Math.cos(degToRad(endDeg)) * op.width,
          hy + Math.sin(degToRad(endDeg)) * op.width,
        ];

        doors.push({
          openingId: op.id,
          leaf,
          arc: {
            cx: hx,
            cy: hy,
            r: op.width,
            startDeg,
            endDeg,
            startPoint,
            endPoint,
          },
        });
      }

      cursor = end;
    }

    if (len - cursor > 1e-4) {
      wallPolygons.push({
        wallId: wall.id,
        points: makeSegmentRect(wall.x1, wall.y1, ux, uy, nx, ny, cursor, len, ht),
      });
      addWallHatches(wallHatches, wall.x1, wall.y1, ux, uy, nx, ny, cursor, len, ht);
    }
  }

  const columns: CompiledColumn[] = (plan.columns ?? []).map((c) => {
    const hw = c.width / 2;
    const hd = c.depth / 2;
    const x0 = c.x - hw;
    const x1 = c.x + hw;
    const y0 = c.y - hd;
    const y1 = c.y + hd;
    return {
      id: c.id,
      cx: c.x,
      cy: c.y,
      points: [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
      diag1: { x1: x0, y1: y0, x2: x1, y2: y1 },
      diag2: { x1: x1, y1: y0, x2: x0, y2: y1 },
      label: c.label,
    };
  });

  const beams: CompiledBeam[] = (plan.beams ?? []).flatMap((b) => {
    const dx = b.x2 - b.x1;
    const dy = b.y2 - b.y1;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return [];
    const nx = -dy / len;
    const ny = dx / len;
    const hw = (b.width ?? 0.2) / 2;
    return [
      {
        id: b.id,
        line1: {
          x1: b.x1 + nx * hw,
          y1: b.y1 + ny * hw,
          x2: b.x2 + nx * hw,
          y2: b.y2 + ny * hw,
        },
        line2: {
          x1: b.x1 - nx * hw,
          y1: b.y1 - ny * hw,
          x2: b.x2 - nx * hw,
          y2: b.y2 - ny * hw,
        },
      },
    ];
  });

  const slabs: CompiledSlab[] = (plan.slabs ?? []).map((s, idx) => {
    const baseLabel = s.label ?? `S-${idx + 1}`;
    const label = s.thicknessMm ? `${baseLabel} (${s.thicknessMm}mm)` : baseLabel;
    return {
      id: s.id,
      points: rectFromBox(s.x, s.y, s.width, s.height),
      cx: s.x + s.width / 2,
      cy: s.y + s.height / 2,
      label,
    };
  });

  const bubbleRadius = 0.28;
  const gridLines: CompiledGridLine[] = [];
  if (plan.grid) {
    for (const ax of plan.grid.xAxes) {
      const bubbleY = plan.height + 1.85;
      gridLines.push({
        axis: "x",
        label: ax.label,
        line: { x1: ax.pos, y1: -0.45, x2: ax.pos, y2: bubbleY - bubbleRadius },
        bubble: { cx: ax.pos, cy: bubbleY, r: bubbleRadius },
      });
    }
    for (const ay of plan.grid.yAxes) {
      const bubbleX = -1.65;
      gridLines.push({
        axis: "y",
        label: ay.label,
        line: { x1: bubbleX + bubbleRadius, y1: ay.pos, x2: plan.width + 0.45, y2: ay.pos },
        bubble: { cx: bubbleX, cy: ay.pos, r: bubbleRadius },
      });
    }
  }

  const fixtures: CompiledFixture[] = (plan.fixtures ?? []).map(compileFixture);

  const labels: CompiledLabel[] = plan.rooms.map((r) => {
    const area = r.width * r.height;
    const sizeText =
      r.width < 2.3
        ? `${r.width.toFixed(2)}x${r.height.toFixed(2)}m`
        : `${r.width.toFixed(2)} x ${r.height.toFixed(2)} m (${area.toFixed(1)} m²)`;
    return {
      roomId: r.id,
      name: r.name,
      sizeText,
      cx: r.x + r.width / 2,
      cy: r.y + r.height / 2,
    };
  });

  const dimensions: CompiledDimension[] = [];
  if (plan.grid && plan.grid.xAxes.length >= 2) {
    const xs = [...plan.grid.xAxes].sort((a, b) => a.pos - b.pos);
    for (let i = 0; i < xs.length - 1; i++) {
      const span = xs[i + 1].pos - xs[i].pos;
      dimensions.push({
        p1: [xs[i].pos, plan.height],
        p2: [xs[i + 1].pos, plan.height],
        offsetPoint: [(xs[i].pos + xs[i + 1].pos) / 2, plan.height + 0.6],
        text: `${span.toFixed(2)} m`,
        orientation: "horizontal",
      });
    }
    dimensions.push({
      p1: [0, plan.height],
      p2: [plan.width, plan.height],
      offsetPoint: [plan.width / 2, plan.height + 1.05],
      text: `${plan.width.toFixed(2)} m`,
      orientation: "horizontal",
    });
  }

  if (plan.grid && plan.grid.yAxes.length >= 2) {
    const ys = [...plan.grid.yAxes].sort((a, b) => a.pos - b.pos);
    for (let i = 0; i < ys.length - 1; i++) {
      const span = ys[i + 1].pos - ys[i].pos;
      dimensions.push({
        p1: [0, ys[i].pos],
        p2: [0, ys[i + 1].pos],
        offsetPoint: [-0.6, (ys[i].pos + ys[i + 1].pos) / 2],
        text: `${span.toFixed(2)} m`,
        orientation: "vertical",
      });
    }
    dimensions.push({
      p1: [0, 0],
      p2: [0, plan.height],
      offsetPoint: [-1.1, plan.height / 2],
      text: `${plan.height.toFixed(2)} m`,
      orientation: "vertical",
    });
  } else {
    dimensions.push({
      p1: [0, 0],
      p2: [0, plan.height],
      offsetPoint: [-0.75, plan.height / 2],
      text: `${plan.height.toFixed(2)} m`,
      orientation: "vertical",
    });
  }

  dimensions.push({
    p1: [0, 0],
    p2: [plan.width, 0],
    offsetPoint: [plan.width / 2, -0.75],
    text: `${plan.width.toFixed(2)} m`,
    orientation: "horizontal",
  });

  return {
    title: plan.title,
    width: plan.width,
    height: plan.height,
    areaSqm: plan.width * plan.height,
    wallPolygons,
    wallHatches,
    doors,
    windows,
    columns,
    beams,
    slabs,
    gridLines,
    fixtures,
    labels,
    dimensions,
  };
}

export function compileBuildingPlan(building: BuildingPlan): CompiledBuilding {
  const GUTTER = 4.5;
  const entries: CompiledFloorEntry[] = [];
  let cursorX = 0;
  let totalAreaSqm = 0;
  let maxHeight = 0;

  for (let i = 0; i < building.floors.length; i++) {
    const floor = building.floors[i];
    const compiled = compileFloorplan(floor);
    entries.push({
      floorId: floor.id,
      levelName: floor.levelName,
      elevation: floor.elevation,
      offsetX: cursorX,
      compiled,
      rooms: floor.rooms,
    });
    totalAreaSqm += compiled.areaSqm;
    maxHeight = Math.max(maxHeight, compiled.height);
    cursorX += compiled.width + (i < building.floors.length - 1 ? GUTTER : 0);
  }

  return {
    title: building.title,
    subtitle: building.subtitle,
    totalAreaSqm,
    floors: entries,
    bounds: {
      minX: -2.4,
      maxX: cursorX + 1.2,
      minY: -2.2,
      maxY: maxHeight + 2.9,
    },
  };
}
