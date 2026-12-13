import { compileDocument } from "./render";
import type { CadDocument, CadLayerName } from "./types";

const LAYER_ACI: Record<string, number> = {
  "A-WALL": 7,
  "A-WALL-HATCH": 8,
  "A-DOOR": 3,
  "A-WIND": 4,
  "A-STAIR": 2,
  "A-PLMB": 4,
  "A-FURN": 8,
  "A-ANNO": 2,
  "A-DIM": 30,
  "S-COLS": 1,
  "S-BEAM": 6,
  "S-SLAB": 5,
  "S-GRID": 2,
  "0": 7,
};

function fmt(n: number): string {
  return Number.isFinite(n) ? n.toFixed(4) : "0.0000";
}

function sanitizeText(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/²/g, "2").replace(/×/g, "x");
}

function pair(code: number, value: string | number): string {
  return `${code}\n${value}\n`;
}

export function exportDocumentToDxf(doc: CadDocument): string {
  const compiled = compileDocument(doc, "all");
  const out: string[] = [];

  // HEADER
  out.push(pair(0, "SECTION"), pair(2, "HEADER"));
  out.push(pair(9, "$ACADVER"), pair(1, "AC1009"));
  out.push(pair(9, "$INSUNITS"), pair(70, 6)); // Metres
  out.push(pair(0, "ENDSEC"));

  // TABLES -> LAYER
  out.push(pair(0, "SECTION"), pair(2, "TABLES"));
  out.push(pair(0, "TABLE"), pair(2, "LAYER"), pair(70, doc.layers.length));
  for (const layer of doc.layers) {
    const aci = LAYER_ACI[layer.name] ?? 7;
    out.push(
      pair(0, "LAYER"),
      pair(2, layer.name),
      pair(70, 0),
      pair(62, aci),
      pair(6, "CONTINUOUS")
    );
  }
  out.push(pair(0, "ENDTAB"), pair(0, "ENDSEC"));

  // ENTITIES
  out.push(pair(0, "SECTION"), pair(2, "ENTITIES"));

  const emitLine = (x1: number, y1: number, x2: number, y2: number, layer: CadLayerName) => {
    out.push(
      pair(0, "LINE"),
      pair(8, layer),
      pair(10, fmt(x1)),
      pair(20, fmt(y1)),
      pair(30, "0.0"),
      pair(11, fmt(x2)),
      pair(21, fmt(y2)),
      pair(31, "0.0")
    );
  };

  for (const floor of compiled.floors) {
    const ox = floor.offsetX;

    for (const ln of floor.lines) {
      emitLine(ln.x1 + ox, ln.y1, ln.x2 + ox, ln.y2, ln.layer);
    }

    for (const poly of floor.polys) {
      if (poly.points.length < 2) continue;
      for (let i = 0; i < poly.points.length - 1; i++) {
        emitLine(
          poly.points[i][0] + ox,
          poly.points[i][1],
          poly.points[i + 1][0] + ox,
          poly.points[i + 1][1],
          poly.layer
        );
      }
      if (poly.closed && poly.points.length >= 3) {
        const last = poly.points[poly.points.length - 1];
        const first = poly.points[0];
        emitLine(last[0] + ox, last[1], first[0] + ox, first[1], poly.layer);
      }
    }

    for (const c of floor.circles) {
      out.push(
        pair(0, "CIRCLE"),
        pair(8, c.layer),
        pair(10, fmt(c.cx + ox)),
        pair(20, fmt(c.cy)),
        pair(30, "0.0"),
        pair(40, fmt(c.r))
      );
    }

    for (const a of floor.arcs) {
      out.push(
        pair(0, "ARC"),
        pair(8, a.layer),
        pair(10, fmt(a.cx + ox)),
        pair(20, fmt(a.cy)),
        pair(30, "0.0"),
        pair(40, fmt(a.r)),
        pair(50, fmt(a.startAngle)),
        pair(51, fmt(a.endAngle))
      );
    }

    for (const t of floor.texts) {
      out.push(
        pair(0, "TEXT"),
        pair(8, t.layer),
        pair(10, fmt(t.x + ox)),
        pair(20, fmt(t.y)),
        pair(30, "0.0"),
        pair(40, fmt(t.size)),
        pair(1, sanitizeText(t.text))
      );
    }
  }

  // Overall sheet title
  out.push(
    pair(0, "TEXT"),
    pair(8, "A-ANNO"),
    pair(10, fmt(compiled.totalWidth / 2)),
    pair(20, fmt(-2.2)),
    pair(30, "0.0"),
    pair(40, "0.3000"),
    pair(1, sanitizeText(`${doc.title.toUpperCase()} — TOTAL FLOOR AREA: ${compiled.totalAreaSqm.toFixed(1)} m2 (${doc.floors.length} FLOORS)`))
  );

  out.push(pair(0, "ENDSEC"), pair(0, "EOF"));
  return out.join("");
}
