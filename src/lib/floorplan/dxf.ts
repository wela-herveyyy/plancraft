import { compileBuildingPlan, compileFloorplan, type CompiledFloorplan } from "./geometry";
import { floorplanToBuilding, type BuildingPlan, type Floorplan } from "./schema";

function fmt(n: number): string {
  return Number.isInteger(n) ? n.toFixed(1) : n.toFixed(4);
}

function pair(code: number, value: string | number): string {
  return `${code}\n${value}`;
}

function dxfLayer(name: string, color: number): string[] {
  return [
    pair(0, "LAYER"),
    pair(2, name),
    pair(70, 0),
    pair(62, color),
    pair(6, "CONTINUOUS"),
  ];
}

function dxfLine(layer: string, x1: number, y1: number, x2: number, y2: number): string[] {
  return [
    pair(0, "LINE"),
    pair(8, layer),
    pair(10, fmt(x1)),
    pair(20, fmt(y1)),
    pair(30, "0.0"),
    pair(11, fmt(x2)),
    pair(21, fmt(y2)),
    pair(31, "0.0"),
  ];
}

function dxfClosedPoly(layer: string, pts: Array<[number, number]>): string[] {
  const out: string[] = [
    pair(0, "POLYLINE"),
    pair(8, layer),
    pair(66, 1),
    pair(70, 1),
  ];
  for (const [x, y] of pts) {
    out.push(pair(0, "VERTEX"), pair(8, layer), pair(10, fmt(x)), pair(20, fmt(y)), pair(30, "0.0"));
  }
  out.push(pair(0, "SEQEND"));
  return out;
}

function dxfCircle(layer: string, cx: number, cy: number, r: number): string[] {
  return [
    pair(0, "CIRCLE"),
    pair(8, layer),
    pair(10, fmt(cx)),
    pair(20, fmt(cy)),
    pair(30, "0.0"),
    pair(40, fmt(r)),
  ];
}

function dxfArc(
  layer: string,
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number
): string[] {
  return [
    pair(0, "ARC"),
    pair(8, layer),
    pair(10, fmt(cx)),
    pair(20, fmt(cy)),
    pair(30, "0.0"),
    pair(40, fmt(r)),
    pair(50, fmt(startDeg)),
    pair(51, fmt(endDeg)),
  ];
}

function dxfText(
  layer: string,
  x: number,
  y: number,
  height: number,
  text: string,
  rotationDeg = 0
): string[] {
  return [
    pair(0, "TEXT"),
    pair(8, layer),
    pair(10, fmt(x)),
    pair(20, fmt(y)),
    pair(30, "0.0"),
    pair(40, fmt(height)),
    pair(1, text),
    pair(50, fmt(rotationDeg)),
    pair(72, 1),
    pair(73, 2),
    pair(11, fmt(x)),
    pair(21, fmt(y)),
    pair(31, "0.0"),
  ];
}

function emitCompiledFloor(
  lines: string[],
  compiled: CompiledFloorplan,
  dx: number,
  footerLabel: string
) {
  const shiftPts = (pts: Array<[number, number]>): Array<[number, number]> =>
    pts.map(([x, y]) => [x + dx, y]);

  for (const g of compiled.gridLines) {
    lines.push(...dxfLine("S-GRID", g.line.x1 + dx, g.line.y1, g.line.x2 + dx, g.line.y2));
    lines.push(...dxfCircle("S-GRID-BUB", g.bubble.cx + dx, g.bubble.cy, g.bubble.r));
    lines.push(...dxfText("S-GRID-BUB", g.bubble.cx + dx, g.bubble.cy, 0.2, g.label));
  }

  for (const slab of compiled.slabs) {
    lines.push(...dxfClosedPoly("S-SLAB", shiftPts(slab.points)));
    lines.push(...dxfText("S-SLAB", slab.cx + dx, slab.cy, 0.14, slab.label));
  }

  for (const beam of compiled.beams) {
    lines.push(...dxfLine("S-BEAM", beam.line1.x1 + dx, beam.line1.y1, beam.line1.x2 + dx, beam.line1.y2));
    lines.push(...dxfLine("S-BEAM", beam.line2.x1 + dx, beam.line2.y1, beam.line2.x2 + dx, beam.line2.y2));
  }

  for (const fx of compiled.fixtures) {
    for (const r of fx.rects) {
      lines.push(...dxfClosedPoly(fx.layer, shiftPts(r)));
    }
    for (const seg of fx.lines) {
      lines.push(...dxfLine(fx.layer, seg.x1 + dx, seg.y1, seg.x2 + dx, seg.y2));
    }
    for (const c of fx.circles) {
      lines.push(...dxfCircle(fx.layer, c.cx + dx, c.cy, c.r));
    }
    for (const lbl of fx.labels) {
      lines.push(...dxfText(fx.layer, lbl.cx + dx, lbl.cy, lbl.size ?? 0.13, lbl.text));
    }
  }

  for (const h of compiled.wallHatches) {
    lines.push(...dxfLine("A-WALL-HATCH", h.x1 + dx, h.y1, h.x2 + dx, h.y2));
  }

  for (const wall of compiled.wallPolygons) {
    lines.push(...dxfClosedPoly("A-WALL", shiftPts(wall.points)));
  }

  for (const col of compiled.columns) {
    lines.push(...dxfClosedPoly("S-COLS", shiftPts(col.points)));
    lines.push(...dxfLine("S-COLS", col.diag1.x1 + dx, col.diag1.y1, col.diag1.x2 + dx, col.diag1.y2));
    lines.push(...dxfLine("S-COLS", col.diag2.x1 + dx, col.diag2.y1, col.diag2.x2 + dx, col.diag2.y2));
  }

  for (const door of compiled.doors) {
    lines.push(...dxfClosedPoly("A-DOOR", shiftPts(door.leaf)));
    lines.push(
      ...dxfArc(
        "A-DOOR",
        door.arc.cx + dx,
        door.arc.cy,
        door.arc.r,
        door.arc.startDeg,
        door.arc.endDeg
      )
    );
  }

  for (const win of compiled.windows) {
    for (const seg of win.lines) {
      lines.push(...dxfLine("A-GLAZ", seg.x1 + dx, seg.y1, seg.x2 + dx, seg.y2));
    }
  }

  for (const label of compiled.labels) {
    lines.push(...dxfText("A-ANNO-TEXT", label.cx + dx, label.cy + 0.14, 0.22, label.name));
    lines.push(...dxfText("A-ANNO-TEXT", label.cx + dx, label.cy - 0.16, 0.14, label.sizeText));
  }

  lines.push(
    ...dxfText(
      "A-ANNO-TEXT",
      dx + compiled.width / 2,
      -1.35,
      0.24,
      footerLabel
    )
  );

  for (const dim of compiled.dimensions) {
    if (dim.orientation === "horizontal") {
      const yDim = dim.offsetPoint[1];
      const extDir = yDim < dim.p1[1] ? -1 : 1;
      lines.push(...dxfLine("A-ANNO-DIMS", dim.p1[0] + dx, dim.p1[1] + extDir * 0.1, dim.p1[0] + dx, yDim + extDir * 0.15));
      lines.push(...dxfLine("A-ANNO-DIMS", dim.p2[0] + dx, dim.p2[1] + extDir * 0.1, dim.p2[0] + dx, yDim + extDir * 0.15));
      lines.push(...dxfLine("A-ANNO-DIMS", dim.p1[0] + dx, yDim, dim.p2[0] + dx, yDim));
      lines.push(...dxfLine("A-ANNO-DIMS", dim.p1[0] + dx - 0.07, yDim - 0.07, dim.p1[0] + dx + 0.07, yDim + 0.07));
      lines.push(...dxfLine("A-ANNO-DIMS", dim.p2[0] + dx - 0.07, yDim - 0.07, dim.p2[0] + dx + 0.07, yDim + 0.07));
      lines.push(...dxfText("A-ANNO-DIMS", (dim.p1[0] + dim.p2[0]) / 2 + dx, yDim + 0.18, 0.16, dim.text));
    } else {
      const xDim = dim.offsetPoint[0] + dx;
      const extDir = dim.offsetPoint[0] < dim.p1[0] ? -1 : 1;
      lines.push(...dxfLine("A-ANNO-DIMS", dim.p1[0] + dx + extDir * 0.1, dim.p1[1], xDim + extDir * 0.15, dim.p1[1]));
      lines.push(...dxfLine("A-ANNO-DIMS", dim.p2[0] + dx + extDir * 0.1, dim.p2[1], xDim + extDir * 0.15, dim.p2[1]));
      lines.push(...dxfLine("A-ANNO-DIMS", xDim, dim.p1[1], xDim, dim.p2[1]));
      lines.push(...dxfLine("A-ANNO-DIMS", xDim - 0.07, dim.p1[1] - 0.07, xDim + 0.07, dim.p1[1] + 0.07));
      lines.push(...dxfLine("A-ANNO-DIMS", xDim - 0.07, dim.p2[1] - 0.07, xDim + 0.07, dim.p2[1] + 0.07));
      lines.push(...dxfText("A-ANNO-DIMS", xDim - 0.18, (dim.p1[1] + dim.p2[1]) / 2, 0.16, dim.text, 90));
    }
  }
}

export function exportBuildingToDxf(building: BuildingPlan): string {
  const compiled = compileBuildingPlan(building);
  const lines: string[] = [];

  lines.push(
    pair(0, "SECTION"),
    pair(2, "HEADER"),
    pair(9, "$ACADVER"),
    pair(1, "AC1009"),
    pair(9, "$INSUNITS"),
    pair(70, 6),
    pair(9, "$EXTMIN"),
    pair(10, fmt(compiled.bounds.minX)),
    pair(20, fmt(compiled.bounds.minY)),
    pair(30, "0.0"),
    pair(9, "$EXTMAX"),
    pair(10, fmt(compiled.bounds.maxX)),
    pair(20, fmt(compiled.bounds.maxY + 0.8)),
    pair(30, "0.0"),
    pair(0, "ENDSEC")
  );

  lines.push(
    pair(0, "SECTION"),
    pair(2, "TABLES"),
    pair(0, "TABLE"),
    pair(2, "LTYPE"),
    pair(70, 1),
    pair(0, "LTYPE"),
    pair(2, "CONTINUOUS"),
    pair(70, 0),
    pair(3, "Solid line"),
    pair(72, 65),
    pair(73, 0),
    pair(40, "0.0"),
    pair(0, "ENDTAB"),
    pair(0, "TABLE"),
    pair(2, "LAYER"),
    pair(70, 14),
    ...dxfLayer("A-WALL", 7),
    ...dxfLayer("A-WALL-HATCH", 8),
    ...dxfLayer("A-DOOR", 3),
    ...dxfLayer("A-GLAZ", 4),
    ...dxfLayer("A-FURN", 8),
    ...dxfLayer("A-STAIR", 2),
    ...dxfLayer("A-PLMB", 4),
    ...dxfLayer("S-GRID", 8),
    ...dxfLayer("S-GRID-BUB", 2),
    ...dxfLayer("S-BEAM", 6),
    ...dxfLayer("S-SLAB", 9),
    ...dxfLayer("S-COLS", 1),
    ...dxfLayer("A-ANNO-TEXT", 7),
    ...dxfLayer("A-ANNO-DIMS", 2),
    pair(0, "ENDTAB"),
    pair(0, "ENDSEC")
  );

  lines.push(pair(0, "SECTION"), pair(2, "ENTITIES"));

  for (const entry of compiled.floors) {
    emitCompiledFloor(
      lines,
      entry.compiled,
      entry.offsetX,
      `${entry.levelName.toUpperCase()} (${entry.compiled.width.toFixed(2)}m x ${entry.compiled.height.toFixed(2)}m | ${entry.compiled.areaSqm.toFixed(1)} m2)`
    );
  }

  if (compiled.floors.length > 1) {
    const centerX = (compiled.bounds.minX + 2.4 + compiled.bounds.maxX - 1.2) / 2;
    lines.push(
      ...dxfText(
        "A-ANNO-TEXT",
        centerX,
        compiled.bounds.maxY + 0.15,
        0.34,
        `${compiled.title.toUpperCase()} | TOTAL FLOOR AREA: ${compiled.totalAreaSqm.toFixed(1)} m2 (${compiled.floors.length} FLOORS)`
      )
    );
  }

  lines.push(pair(0, "ENDSEC"), pair(0, "EOF"));
  return lines.join("\n") + "\n";
}

export function exportToDxf(plan: Floorplan): string {
  return exportBuildingToDxf(floorplanToBuilding(plan));
}
