import type {
  CadDocument,
  CadEntity,
  CadFloor,
  CadLayerName,
  FixtureEntity,
  OpeningEntity,
  WallEntity,
} from "./types";

export interface CompiledLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  layer: CadLayerName;
  handle: string;
  dashed?: boolean;
  color?: string;
}

export interface CompiledPoly {
  points: [number, number][];
  closed: boolean;
  layer: CadLayerName;
  handle: string;
  fill?: string;
  dashed?: boolean;
  color?: string;
}

export interface CompiledCircle {
  cx: number;
  cy: number;
  r: number;
  layer: CadLayerName;
  handle: string;
  dashed?: boolean;
  color?: string;
}

export interface CompiledArc {
  cx: number;
  cy: number;
  r: number;
  startAngle: number; // degrees CCW from +X
  endAngle: number;
  layer: CadLayerName;
  handle: string;
  dashed?: boolean;
  color?: string;
}

export interface CompiledText {
  x: number;
  y: number;
  text: string;
  size: number;
  layer: CadLayerName;
  handle: string;
  align?: "left" | "center" | "right";
  color?: string;
}

export interface CompiledFloor {
  id: string;
  levelName: string;
  elevation: number;
  width: number;
  height: number;
  offsetX: number;
  lines: CompiledLine[];
  polys: CompiledPoly[];
  circles: CompiledCircle[];
  arcs: CompiledArc[];
  texts: CompiledText[];
  hitBoxes: {
    handle: string;
    type: CadEntity["type"];
    layer: CadLayerName;
    x: number;
    y: number;
    width: number;
    height: number;
    summary: string;
  }[];
}

export interface CompiledDocument {
  title: string;
  floors: CompiledFloor[];
  totalWidth: number;
  totalHeight: number;
  totalAreaSqm: number;
}

function addWallSegment(
  lines: CompiledLine[],
  polys: CompiledPoly[],
  wall: WallEntity,
  t0: number,
  t1: number,
  ux: number,
  uy: number,
  nx: number,
  ny: number
) {
  const segLen = t1 - t0;
  if (segLen < 0.02) return;
  const ht = wall.thickness / 2;
  const sx = wall.x1 + ux * t0;
  const sy = wall.y1 + uy * t0;
  const ex = wall.x1 + ux * t1;
  const ey = wall.y1 + uy * t1;

  const p1: [number, number] = [sx + nx * ht, sy + ny * ht];
  const p2: [number, number] = [ex + nx * ht, ey + ny * ht];
  const p3: [number, number] = [ex - nx * ht, ey - ny * ht];
  const p4: [number, number] = [sx - nx * ht, sy - ny * ht];

  polys.push({
    points: [p1, p2, p3, p4],
    closed: true,
    layer: wall.layer,
    handle: wall.handle,
    fill: wall.kind === "exterior" ? "rgba(226,232,240,0.12)" : "rgba(226,232,240,0.06)",
  });

  // ANSI31-style diagonal cut marks inside wall segment
  const step = 0.65;
  for (let d = 0.25; d < segLen - 0.15; d += step) {
    const cx = sx + ux * d;
    const cy = sy + uy * d;
    const slash = Math.min(ht * 0.9, 0.1);
    lines.push({
      x1: cx - ux * slash - nx * ht * 0.85,
      y1: cy - uy * slash - ny * ht * 0.85,
      x2: cx + ux * slash + nx * ht * 0.85,
      y2: cy + uy * slash + ny * ht * 0.85,
      layer: "A-WALL-HATCH",
      handle: wall.handle,
    });
  }
}

function compileOpening(
  lines: CompiledLine[],
  arcs: CompiledArc[],
  opening: OpeningEntity,
  wall: WallEntity
) {
  const len = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
  if (len < 0.05) return;
  const ux = (wall.x2 - wall.x1) / len;
  const uy = (wall.y2 - wall.y1) / len;
  const nx = -uy;
  const ny = ux;
  const ht = wall.thickness / 2;

  const sx = wall.x1 + ux * opening.offset;
  const sy = wall.y1 + uy * opening.offset;
  const ex = wall.x1 + ux * (opening.offset + opening.width);
  const ey = wall.y1 + uy * (opening.offset + opening.width);

  if (opening.kind === "window") {
    for (const f of [-0.85, 0, 0.85]) {
      lines.push({
        x1: sx + nx * ht * f,
        y1: sy + ny * ht * f,
        x2: ex + nx * ht * f,
        y2: ey + ny * ht * f,
        layer: opening.layer,
        handle: opening.handle,
      });
    }
    lines.push(
      { x1: sx - nx * ht, y1: sy - ny * ht, x2: sx + nx * ht, y2: sy + ny * ht, layer: opening.layer, handle: opening.handle },
      { x1: ex - nx * ht, y1: ey - ny * ht, x2: ex + nx * ht, y2: ey + ny * ht, layer: opening.layer, handle: opening.handle }
    );
    return;
  }

  if (opening.kind === "passage") {
    lines.push({
      x1: sx,
      y1: sy,
      x2: ex,
      y2: ey,
      layer: opening.layer,
      handle: opening.handle,
      dashed: true,
    });
    return;
  }

  // Door leaf + 90-degree swing arc
  const swing = opening.swing ?? "in-left";
  const sign = swing.startsWith("out") ? -1 : 1;
  const hingeRight = swing.endsWith("right");
  const hx = hingeRight ? ex : sx;
  const hy = hingeRight ? ey : sy;
  const lx = hx + nx * sign * opening.width;
  const ly = hy + ny * sign * opening.width;

  lines.push({
    x1: hx,
    y1: hy,
    x2: lx,
    y2: ly,
    layer: opening.layer,
    handle: opening.handle,
  });

  const closedDx = (hingeRight ? sx : ex) - hx;
  const closedDy = (hingeRight ? sy : ey) - hy;
  const openDx = lx - hx;
  const openDy = ly - hy;
  const a1 = (Math.atan2(closedDy, closedDx) * 180) / Math.PI;
  const a2 = (Math.atan2(openDy, openDx) * 180) / Math.PI;

  // Pick shortest 90-degree CCW span
  const diff = ((a2 - a1) % 360 + 360) % 360;
  const startAngle = diff <= 180 ? a1 : a2;
  const endAngle = diff <= 180 ? a2 : a1;

  arcs.push({
    cx: hx,
    cy: hy,
    r: opening.width,
    startAngle,
    endAngle,
    layer: opening.layer,
    handle: opening.handle,
    dashed: true,
  });
}

function compileFixture(
  lines: CompiledLine[],
  polys: CompiledPoly[],
  circles: CompiledCircle[],
  texts: CompiledText[],
  fx: FixtureEntity
) {
  const { x, y, width: w, height: h, layer, handle } = fx;
  const rectPts: [number, number][] = [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];

  if (fx.kind === "stairs") {
    polys.push({ points: rectPts, closed: true, layer, handle });
    const isU = fx.layout === "u-shape" || (fx.layout !== "straight" && w >= 1.7);
    const dir = fx.direction ?? "up";

    if (isU) {
      const landingDepth = Math.min(h * 0.32, Math.max(0.85, w * 0.45));
      const runH = Math.max(0.6, h - landingDepth);
      const midX = x + w / 2;
      // Landing divider & center divider
      lines.push(
        { x1: x, y1: y + runH, x2: x + w, y2: y + runH, layer, handle },
        { x1: midX, y1: y, x2: midX, y2: y + runH, layer, handle }
      );
      const steps = Math.max(4, Math.min(12, Math.round(runH / 0.27)));
      for (let i = 1; i < steps; i++) {
        const ty = y + (runH * i) / steps;
        lines.push(
          { x1: x, y1: ty, x2: midX, y2: ty, layer, handle },
          { x1: midX, y1: ty, x2: x + w, y2: ty, layer, handle }
        );
      }
      // Direction arrow
      const arrowX = dir === "up" ? x + w * 0.25 : x + w * 0.75;
      const ay1 = dir === "up" ? y + 0.15 : y + runH - 0.15;
      const ay2 = dir === "up" ? y + runH - 0.15 : y + 0.15;
      const head = dir === "up" ? -0.18 : 0.18;
      lines.push(
        { x1: arrowX, y1: ay1, x2: arrowX, y2: ay2, layer, handle },
        { x1: arrowX - 0.14, y1: ay2 + head, x2: arrowX, y2: ay2, layer, handle },
        { x1: arrowX + 0.14, y1: ay2 + head, x2: arrowX, y2: ay2, layer, handle }
      );
      texts.push({
        x: arrowX,
        y: dir === "up" ? y + 0.22 : y + runH - 0.22,
        text: fx.label || (dir === "up" ? "UP" : "DN"),
        size: 0.18,
        layer,
        handle,
        align: "center",
      });
      if (fx.underLabel) {
        texts.push({
          x: x + w * 0.75,
          y: y + runH * 0.5,
          text: fx.underLabel,
          size: 0.13,
          layer,
          handle,
          align: "center",
        });
      }
    } else {
      const horiz = w > h;
      const run = horiz ? w : h;
      const steps = Math.max(5, Math.min(18, Math.round(run / 0.27)));
      for (let i = 1; i < steps; i++) {
        if (horiz) {
          const tx = x + (w * i) / steps;
          lines.push({ x1: tx, y1: y, x2: tx, y2: y + h, layer, handle });
        } else {
          const ty = y + (h * i) / steps;
          lines.push({ x1: x, y1: ty, x2: x + w, y2: ty, layer, handle });
        }
      }
      texts.push({
        x: x + w / 2,
        y: y + h / 2,
        text: fx.label || (dir === "up" ? "UP" : "DN"),
        size: 0.18,
        layer,
        handle,
        align: "center",
      });
    }
    return;
  }

  polys.push({ points: rectPts, closed: true, layer, handle });

  if (fx.kind === "bed") {
    const pW = w * 0.36;
    const pH = Math.min(0.42, h * 0.22);
    const py = y + h - pH - 0.08;
    polys.push(
      {
        points: [
          [x + w * 0.08, py],
          [x + w * 0.08 + pW, py],
          [x + w * 0.08 + pW, py + pH],
          [x + w * 0.08, py + pH],
        ],
        closed: true,
        layer,
        handle,
      },
      {
        points: [
          [x + w * 0.92 - pW, py],
          [x + w * 0.92, py],
          [x + w * 0.92, py + pH],
          [x + w * 0.92 - pW, py + pH],
        ],
        closed: true,
        layer,
        handle,
      }
    );
    lines.push({ x1: x, y1: y + h * 0.65, x2: x + w, y2: y + h * 0.65, layer, handle });
  } else if (fx.kind === "sofa") {
    lines.push(
      { x1: x, y1: y + h * 0.72, x2: x + w, y2: y + h * 0.72, layer, handle },
      { x1: x + w / 2, y1: y, x2: x + w / 2, y2: y + h * 0.72, layer, handle }
    );
  } else if (fx.kind === "dining") {
    const cSz = Math.min(0.32, w * 0.25);
    const cols = Math.max(2, Math.floor(w / 0.65));
    for (let i = 0; i < cols; i++) {
      const cx = x + ((i + 0.5) * w) / cols - cSz / 2;
      polys.push(
        {
          points: [
            [cx, y - cSz - 0.05],
            [cx + cSz, y - cSz - 0.05],
            [cx + cSz, y - 0.05],
            [cx, y - 0.05],
          ],
          closed: true,
          layer,
          handle,
        },
        {
          points: [
            [cx, y + h + 0.05],
            [cx + cSz, y + h + 0.05],
            [cx + cSz, y + h + cSz + 0.05],
            [cx, y + h + cSz + 0.05],
          ],
          closed: true,
          layer,
          handle,
        }
      );
    }
  } else if (fx.kind === "toilet") {
    lines.push({ x1: x, y1: y + h * 0.72, x2: x + w, y2: y + h * 0.72, layer, handle });
    circles.push({ cx: x + w / 2, cy: y + h * 0.36, r: Math.min(w, h) * 0.34, layer, handle });
  } else if (fx.kind === "sink") {
    circles.push({ cx: x + w / 2, cy: y + h / 2, r: Math.min(w, h) * 0.28, layer, handle });
  } else if (fx.kind === "shower") {
    lines.push(
      { x1: x, y1: y, x2: x + w, y2: y + h, layer, handle },
      { x1: x + w, y1: y, x2: x, y2: y + h, layer, handle }
    );
    circles.push({ cx: x + w / 2, cy: y + h / 2, r: 0.06, layer, handle });
  } else if (fx.kind === "stove") {
    const r = Math.min(w, h) * 0.16;
    for (const fx1 of [0.3, 0.7]) {
      for (const fy1 of [0.3, 0.7]) {
        circles.push({ cx: x + w * fx1, cy: y + h * fy1, r, layer, handle });
      }
    }
  } else if (fx.kind === "wardrobe") {
    lines.push(
      { x1: x, y1: y, x2: x + w, y2: y + h, layer, handle, dashed: true },
      { x1: x + w, y1: y, x2: x, y2: y + h, layer, handle, dashed: true }
    );
  }
}

export function compileFloor(floor: CadFloor, offsetX = 0): CompiledFloor {
  const lines: CompiledLine[] = [];
  const polys: CompiledPoly[] = [];
  const circles: CompiledCircle[] = [];
  const arcs: CompiledArc[] = [];
  const texts: CompiledText[] = [];
  const hitBoxes: CompiledFloor["hitBoxes"] = [];

  const walls = floor.entities.filter((e): e is WallEntity => e.type === "wall");
  const openings = floor.entities.filter((e): e is OpeningEntity => e.type === "opening");
  const openingsByWall = new Map<string, OpeningEntity[]>();
  for (const o of openings) {
    const list = openingsByWall.get(o.wallHandle) ?? [];
    list.push(o);
    openingsByWall.set(o.wallHandle, list);
  }

  for (const e of floor.entities) {
    switch (e.type) {
      case "wall": {
        const len = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
        if (len < 0.02) break;
        const ux = (e.x2 - e.x1) / len;
        const uy = (e.y2 - e.y1) / len;
        const nx = -uy;
        const ny = ux;
        const wallOpenings = (openingsByWall.get(e.handle) ?? []).sort((a, b) => a.offset - b.offset);

        let cursor = 0;
        for (const op of wallOpenings) {
          addWallSegment(lines, polys, e, cursor, Math.max(cursor, op.offset), ux, uy, nx, ny);
          cursor = Math.max(cursor, op.offset + op.width);
        }
        addWallSegment(lines, polys, e, cursor, len, ux, uy, nx, ny);

        const pad = Math.max(e.thickness / 2, 0.14);
        hitBoxes.push({
          handle: e.handle,
          type: e.type,
          layer: e.layer,
          x: Math.min(e.x1, e.x2) - pad,
          y: Math.min(e.y1, e.y2) - pad,
          width: Math.abs(e.x2 - e.x1) + pad * 2,
          height: Math.abs(e.y2 - e.y1) + pad * 2,
          summary: `${e.kind} wall (${e.x1},${e.y1})→(${e.x2},${e.y2}) t=${e.thickness}m`,
        });
        break;
      }

      case "opening": {
        const wall = walls.find((w) => w.handle === e.wallHandle);
        if (wall) {
          compileOpening(lines, arcs, e, wall);
          const len = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1) || 1;
          const ux = (wall.x2 - wall.x1) / len;
          const uy = (wall.y2 - wall.y1) / len;
          const sx = wall.x1 + ux * e.offset;
          const sy = wall.y1 + uy * e.offset;
          const ex = wall.x1 + ux * (e.offset + e.width);
          const ey = wall.y1 + uy * (e.offset + e.width);
          hitBoxes.push({
            handle: e.handle,
            type: e.type,
            layer: e.layer,
            x: Math.min(sx, ex) - 0.2,
            y: Math.min(sy, ey) - 0.2,
            width: Math.abs(ex - sx) + 0.4,
            height: Math.abs(ey - sy) + 0.4,
            summary: `${e.kind} on #${e.wallHandle} @ ${e.offset}m (w=${e.width}m)`,
          });
        }
        break;
      }

      case "room": {
        const area = (e.width * e.height).toFixed(1);
        texts.push(
          {
            x: e.x + e.width / 2,
            y: e.y + e.height / 2 + 0.14,
            text: e.name.toUpperCase(),
            size: 0.24,
            layer: e.layer,
            handle: e.handle,
            align: "center",
          },
          {
            x: e.x + e.width / 2,
            y: e.y + e.height / 2 - 0.16,
            text: `${e.width.toFixed(2)}m × ${e.height.toFixed(2)}m (${area} m²)`,
            size: 0.14,
            layer: e.layer,
            handle: e.handle,
            align: "center",
            color: "#94a3b8",
          }
        );
        hitBoxes.push({
          handle: e.handle,
          type: e.type,
          layer: e.layer,
          x: e.x,
          y: e.y,
          width: e.width,
          height: e.height,
          summary: `${e.name} (${e.width}×${e.height}m = ${area} m²)`,
        });
        break;
      }

      case "column": {
        const hw = e.width / 2;
        const hd = e.depth / 2;
        polys.push({
          points: [
            [e.x - hw, e.y - hd],
            [e.x + hw, e.y - hd],
            [e.x + hw, e.y + hd],
            [e.x - hw, e.y + hd],
          ],
          closed: true,
          layer: e.layer,
          handle: e.handle,
          fill: "rgba(248,113,113,0.22)",
        });
        lines.push(
          { x1: e.x - hw, y1: e.y - hd, x2: e.x + hw, y2: e.y + hd, layer: e.layer, handle: e.handle },
          { x1: e.x + hw, y1: e.y - hd, x2: e.x - hw, y2: e.y + hd, layer: e.layer, handle: e.handle }
        );
        hitBoxes.push({
          handle: e.handle,
          type: e.type,
          layer: e.layer,
          x: e.x - hw,
          y: e.y - hd,
          width: e.width,
          height: e.depth,
          summary: `RC Column ${e.label || ""} @ (${e.x},${e.y}) ${e.width}×${e.depth}m`,
        });
        break;
      }

      case "beam": {
        const len = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
        if (len < 0.02) break;
        const nx = -(e.y2 - e.y1) / len;
        const ny = (e.x2 - e.x1) / len;
        const hw = e.width / 2;
        lines.push(
          { x1: e.x1 + nx * hw, y1: e.y1 + ny * hw, x2: e.x2 + nx * hw, y2: e.y2 + ny * hw, layer: e.layer, handle: e.handle, dashed: true },
          { x1: e.x1 - nx * hw, y1: e.y1 - ny * hw, x2: e.x2 - nx * hw, y2: e.y2 - ny * hw, layer: e.layer, handle: e.handle, dashed: true }
        );
        break;
      }

      case "slab": {
        polys.push({
          points: [
            [e.x, e.y],
            [e.x + e.width, e.y],
            [e.x + e.width, e.y + e.height],
            [e.x, e.y + e.height],
          ],
          closed: true,
          layer: e.layer,
          handle: e.handle,
          dashed: true,
          fill: "rgba(129,140,248,0.06)",
        });
        texts.push({
          x: e.x + e.width / 2,
          y: e.y + e.height / 2 - 0.45,
          text: `${e.label || "SLAB"}${e.thicknessMm ? ` (${e.thicknessMm}mm)` : ""}`,
          size: 0.14,
          layer: e.layer,
          handle: e.handle,
          align: "center",
        });
        break;
      }

      case "grid": {
        const bubbleR = 0.28;
        if (e.orientation === "x") {
          lines.push({
            x1: e.pos,
            y1: -0.7,
            x2: e.pos,
            y2: floor.height + 0.9,
            layer: e.layer,
            handle: e.handle,
            dashed: true,
          });
          circles.push({ cx: e.pos, cy: floor.height + 0.9 + bubbleR, r: bubbleR, layer: e.layer, handle: e.handle });
          texts.push({ x: e.pos, y: floor.height + 0.9 + bubbleR, text: e.label, size: 0.2, layer: e.layer, handle: e.handle, align: "center" });
        } else {
          lines.push({
            x1: -0.9,
            y1: e.pos,
            x2: floor.width + 0.7,
            y2: e.pos,
            layer: e.layer,
            handle: e.handle,
            dashed: true,
          });
          circles.push({ cx: -0.9 - bubbleR, cy: e.pos, r: bubbleR, layer: e.layer, handle: e.handle });
          texts.push({ x: -0.9 - bubbleR, y: e.pos, text: e.label, size: 0.2, layer: e.layer, handle: e.handle, align: "center" });
        }
        break;
      }

      case "fixture": {
        compileFixture(lines, polys, circles, texts, e);
        hitBoxes.push({
          handle: e.handle,
          type: e.type,
          layer: e.layer,
          x: e.x,
          y: e.y,
          width: e.width,
          height: e.height,
          summary: `${e.kind}${e.label ? ` (${e.label})` : ""} @ (${e.x},${e.y}) ${e.width}×${e.height}m`,
        });
        break;
      }

      case "line": {
        lines.push({ x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2, layer: e.layer, handle: e.handle, dashed: e.dashed, color: e.color });
        hitBoxes.push({
          handle: e.handle,
          type: e.type,
          layer: e.layer,
          x: Math.min(e.x1, e.x2) - 0.1,
          y: Math.min(e.y1, e.y2) - 0.1,
          width: Math.abs(e.x2 - e.x1) + 0.2,
          height: Math.abs(e.y2 - e.y1) + 0.2,
          summary: `Line (${e.x1},${e.y1})→(${e.x2},${e.y2})`,
        });
        break;
      }

      case "polyline": {
        polys.push({ points: e.points, closed: Boolean(e.closed), layer: e.layer, handle: e.handle, dashed: e.dashed, color: e.color });
        break;
      }

      case "rect": {
        polys.push({
          points: [
            [e.x, e.y],
            [e.x + e.width, e.y],
            [e.x + e.width, e.y + e.height],
            [e.x, e.y + e.height],
          ],
          closed: true,
          layer: e.layer,
          handle: e.handle,
          dashed: e.dashed,
          fill: e.fill,
          color: e.color,
        });
        hitBoxes.push({
          handle: e.handle,
          type: e.type,
          layer: e.layer,
          x: e.x,
          y: e.y,
          width: e.width,
          height: e.height,
          summary: `Rect @ (${e.x},${e.y}) ${e.width}×${e.height}m`,
        });
        break;
      }

      case "circle": {
        circles.push({ cx: e.cx, cy: e.cy, r: e.r, layer: e.layer, handle: e.handle, dashed: e.dashed, color: e.color });
        hitBoxes.push({
          handle: e.handle,
          type: e.type,
          layer: e.layer,
          x: e.cx - e.r,
          y: e.cy - e.r,
          width: e.r * 2,
          height: e.r * 2,
          summary: `Circle @ (${e.cx},${e.cy}) r=${e.r}m`,
        });
        break;
      }

      case "arc": {
        arcs.push({ cx: e.cx, cy: e.cy, r: e.r, startAngle: e.startAngle, endAngle: e.endAngle, layer: e.layer, handle: e.handle, dashed: e.dashed, color: e.color });
        break;
      }

      case "text": {
        texts.push({ x: e.x, y: e.y, text: e.text, size: e.size ?? 0.22, layer: e.layer, handle: e.handle, align: e.align ?? "center", color: e.color });
        break;
      }

      case "hatch": {
        const sp = e.spacing ?? 0.35;
        for (let d = -e.height; d < e.width + e.height; d += sp) {
          const x1 = Math.max(e.x, e.x + d);
          const y1 = Math.max(e.y, e.y - d);
          const x2 = Math.min(e.x + e.width, e.x + d + e.height);
          const y2 = Math.min(e.y + e.height, e.y + e.width - d);
          if (x2 > x1 && y2 > y1) {
            lines.push({ x1, y1, x2, y2, layer: e.layer, handle: e.handle });
          }
        }
        break;
      }

      case "dim": {
        const dx = e.x2 - e.x1;
        const dy = e.y2 - e.y1;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.05) break;
        const nx = -dy / dist;
        const ny = dx / dist;
        const off = e.offset ?? 0.6;
        const ax = e.x1 + nx * off;
        const ay = e.y1 + ny * off;
        const bx = e.x2 + nx * off;
        const by = e.y2 + ny * off;
        lines.push(
          { x1: e.x1, y1: e.y1, x2: ax, y2: ay, layer: e.layer, handle: e.handle },
          { x1: e.x2, y1: e.y2, x2: bx, y2: by, layer: e.layer, handle: e.handle },
          { x1: ax, y1: ay, x2: bx, y2: by, layer: e.layer, handle: e.handle }
        );
        texts.push({
          x: (ax + bx) / 2,
          y: (ay + by) / 2 + 0.16,
          text: e.label || `${dist.toFixed(2)} m`,
          size: 0.17,
          layer: e.layer,
          handle: e.handle,
          align: "center",
        });
        break;
      }
    }
  }

  // Automatic overall exterior width/height dimensions when walls exist
  if (walls.length > 0) {
    const dimOff = -0.75;
    lines.push(
      { x1: 0, y1: 0, x2: 0, y2: dimOff, layer: "A-DIM", handle: "AUTO-DIM-W" },
      { x1: floor.width, y1: 0, x2: floor.width, y2: dimOff, layer: "A-DIM", handle: "AUTO-DIM-W" },
      { x1: 0, y1: dimOff, x2: floor.width, y2: dimOff, layer: "A-DIM", handle: "AUTO-DIM-W" },
      { x1: 0, y1: 0, x2: dimOff, y2: 0, layer: "A-DIM", handle: "AUTO-DIM-H" },
      { x1: 0, y1: floor.height, x2: dimOff, y2: floor.height, layer: "A-DIM", handle: "AUTO-DIM-H" },
      { x1: dimOff, y1: 0, x2: dimOff, y2: floor.height, layer: "A-DIM", handle: "AUTO-DIM-H" }
    );
    texts.push(
      { x: floor.width / 2, y: dimOff - 0.22, text: `${floor.width.toFixed(2)} m`, size: 0.18, layer: "A-DIM", handle: "AUTO-DIM-W", align: "center" },
      { x: dimOff - 0.35, y: floor.height / 2, text: `${floor.height.toFixed(2)} m`, size: 0.18, layer: "A-DIM", handle: "AUTO-DIM-H", align: "center" }
    );
  }

  // Floor title banner below plan
  texts.push({
    x: floor.width / 2,
    y: -1.45,
    text: `${floor.levelName.toUpperCase()}  (${floor.width.toFixed(2)}m × ${floor.height.toFixed(2)}m)`,
    size: 0.24,
    layer: "A-ANNO",
    handle: `TITLE-${floor.id}`,
    align: "center",
  });

  return {
    id: floor.id,
    levelName: floor.levelName,
    elevation: floor.elevation,
    width: floor.width,
    height: floor.height,
    offsetX,
    lines,
    polys,
    circles,
    arcs,
    texts,
    hitBoxes,
  };
}

export function compileDocument(doc: CadDocument, onlyFloorId?: string): CompiledDocument {
  const targets =
    onlyFloorId && onlyFloorId !== "all"
      ? doc.floors.filter((f) => f.id === onlyFloorId)
      : doc.floors;
  const list = targets.length > 0 ? targets : doc.floors;

  const gap = 3.5;
  let cursorX = 0;
  let maxH = 0;
  let totalArea = 0;

  const compiledFloors = list.map((f) => {
    const cf = compileFloor(f, cursorX);
    cursorX += f.width + gap;
    maxH = Math.max(maxH, f.height);
    totalArea += f.width * f.height;
    return cf;
  });

  return {
    title: doc.title,
    floors: compiledFloors,
    totalWidth: Math.max(1, cursorX - gap),
    totalHeight: Math.max(1, maxH),
    totalAreaSqm: Math.round(totalArea * 10) / 10,
  };
}

/**
 * Renders a compact 2D ASCII spatial map of a floor so any LLM (even text-only
 * models without Vision) can visually inspect walls (#), doors (D), windows (W),
 * stairs (S), columns (C), fixtures (f), and room centroids in 2D space.
 */
export function renderAsciiBlueprint(doc: CadDocument, floorId?: string): string {
  const floor =
    doc.floors.find((f) => f.id === (floorId || doc.activeFloorId)) ?? doc.floors[0];
  if (!floor) return "(empty drawing)";

  const cols = Math.min(44, Math.max(16, Math.round(floor.width * 2.5)));
  const rows = Math.min(26, Math.max(12, Math.round(floor.height * 2.0)));
  const grid: string[][] = Array.from({ length: rows }, () => Array(cols).fill(" "));

  const toCol = (x: number) =>
    Math.max(0, Math.min(cols - 1, Math.round((x / Math.max(1, floor.width)) * (cols - 1))));
  const toRow = (y: number) =>
    Math.max(0, Math.min(rows - 1, rows - 1 - Math.round((y / Math.max(1, floor.height)) * (rows - 1))));

  const plot = (x: number, y: number, ch: string) => {
    const c = toCol(x);
    const r = toRow(y);
    grid[r][c] = ch;
  };

  // Fill room interiors lightly with '.'
  for (const e of floor.entities) {
    if (e.type !== "room") continue;
    const c0 = toCol(e.x);
    const c1 = toCol(e.x + e.width);
    const r1 = toRow(e.y);
    const r0 = toRow(e.y + e.height);
    for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) {
      for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) {
        if (grid[r][c] === " ") grid[r][c] = ".";
      }
    }
  }

  // Plot fixtures & stairs
  for (const e of floor.entities) {
    if (e.type !== "fixture") continue;
    const ch = e.kind === "stairs" ? "S" : "f";
    const c0 = toCol(e.x);
    const c1 = toCol(e.x + e.width);
    const r1 = toRow(e.y);
    const r0 = toRow(e.y + e.height);
    for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) {
      for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) {
        grid[r][c] = ch;
      }
    }
  }

  // Plot walls
  const walls = floor.entities.filter((e): e is WallEntity => e.type === "wall");
  for (const w of walls) {
    const steps = Math.max(2, Math.ceil(Math.hypot(w.x2 - w.x1, w.y2 - w.y1) * 4));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      plot(w.x1 + (w.x2 - w.x1) * t, w.y1 + (w.y2 - w.y1) * t, "#");
    }
  }

  // Plot openings on walls
  for (const e of floor.entities) {
    if (e.type !== "opening") continue;
    const w = walls.find((x) => x.handle === e.wallHandle);
    if (!w) continue;
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1;
    const ux = (w.x2 - w.x1) / len;
    const uy = (w.y2 - w.y1) / len;
    const ch = e.kind === "window" ? "W" : e.kind === "passage" ? ":" : "D";
    const steps = Math.max(2, Math.ceil(e.width * 4));
    for (let i = 0; i <= steps; i++) {
      const d = e.offset + (e.width * i) / steps;
      plot(w.x1 + ux * d, w.y1 + uy * d, ch);
    }
  }

  // Plot columns
  for (const e of floor.entities) {
    if (e.type === "column") plot(e.x, e.y, "C");
  }

  const lines = grid.map((row, idx) => {
    const yVal = (((rows - 1 - idx) / Math.max(1, rows - 1)) * floor.height).toFixed(1).padStart(4);
    return `${yVal}m |${row.join("")}|`;
  });
  return [
    `${floor.levelName} (${floor.width}m × ${floor.height}m) — Legend: #=wall D=door W=window :=passage C=col S=stair f=fixture .=room`,
    ...lines,
    `      0.0m${" ".repeat(Math.max(1, cols - 10))}${floor.width.toFixed(1)}m`,
  ].join("\n");
}
