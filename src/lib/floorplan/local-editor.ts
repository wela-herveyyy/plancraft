import {
  buildGridColumnsAndBeams,
  PRESET_1BR_BUILDING,
  PRESET_2BR_BUILDING,
  PRESET_2STOREY_BUILDING,
  PRESET_OFFICE_BUILDING,
} from "./presets";
import type { BuildingPlan, FloorLevel, GridSystem } from "./schema";

function scaleFloor(floor: FloorLevel, sx: number, sy: number): FloorLevel {
  const wallLengthScale = new Map<string, number>();

  const walls = floor.walls.map((w) => {
    const oldLen = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    const nx1 = Number((w.x1 * sx).toFixed(3));
    const ny1 = Number((w.y1 * sy).toFixed(3));
    const nx2 = Number((w.x2 * sx).toFixed(3));
    const ny2 = Number((w.y2 * sy).toFixed(3));
    const newLen = Math.hypot(nx2 - nx1, ny2 - ny1);
    wallLengthScale.set(w.id, oldLen > 0 ? newLen / oldLen : 1);
    return { ...w, x1: nx1, y1: ny1, x2: nx2, y2: ny2 };
  });

  const openings = floor.openings.map((o) => {
    const factor = wallLengthScale.get(o.wallId) ?? 1;
    return {
      ...o,
      offset: Number((o.offset * factor).toFixed(3)),
      width: o.kind === "door" ? o.width : Number((o.width * factor).toFixed(3)),
    };
  });

  const rooms = floor.rooms.map((r) => ({
    ...r,
    x: Number((r.x * sx).toFixed(3)),
    y: Number((r.y * sy).toFixed(3)),
    width: Number((r.width * sx).toFixed(3)),
    height: Number((r.height * sy).toFixed(3)),
  }));

  const columns = (floor.columns ?? []).map((c) => ({
    ...c,
    x: Number((c.x * sx).toFixed(3)),
    y: Number((c.y * sy).toFixed(3)),
  }));

  const beams = (floor.beams ?? []).map((b) => ({
    ...b,
    x1: Number((b.x1 * sx).toFixed(3)),
    y1: Number((b.y1 * sy).toFixed(3)),
    x2: Number((b.x2 * sx).toFixed(3)),
    y2: Number((b.y2 * sy).toFixed(3)),
  }));

  const grid = floor.grid
    ? {
        xAxes: floor.grid.xAxes.map((a) => ({
          ...a,
          pos: Number((a.pos * sx).toFixed(3)),
        })),
        yAxes: floor.grid.yAxes.map((a) => ({
          ...a,
          pos: Number((a.pos * sy).toFixed(3)),
        })),
      }
    : undefined;

  const fixtures = (floor.fixtures ?? []).map((f) => ({
    ...f,
    x: Number((f.x * sx).toFixed(3)),
    y: Number((f.y * sy).toFixed(3)),
    width: Number((f.width * sx).toFixed(3)),
    height: Number((f.height * sy).toFixed(3)),
  }));

  return {
    ...floor,
    width: Number((floor.width * sx).toFixed(2)),
    height: Number((floor.height * sy).toFixed(2)),
    walls,
    openings,
    rooms,
    columns,
    beams,
    ...(grid ? { grid } : {}),
    fixtures,
  };
}

function makeUpperFloorFromBase(base: FloorLevel, floorNum: number): FloorLevel {
  const w = base.width;
  const h = base.height;
  const midX = Number((w * 0.48).toFixed(2));
  const splitY = Number((h * 0.5).toFixed(2));
  const bathW = Number(Math.max(1.8, w * 0.22).toFixed(2));
  const p = `f${floorNum}`;

  return {
    id: `floor-${floorNum}`,
    levelName:
      floorNum === 2
        ? "SECOND FLOOR PLAN (3 BEDROOMS)"
        : `FLOOR ${floorNum} PLAN (3 BEDROOMS)`,
    elevation: (floorNum - 1) * 3.0,
    title: `Floor ${floorNum}`,
    unit: "m",
    width: w,
    height: h,
    grid: base.grid ? structuredClone(base.grid) : undefined,
    columns: base.columns ? structuredClone(base.columns) : [],
    beams: base.beams ? structuredClone(base.beams) : [],
    walls: [
      { id: `${p}-south`, x1: 0, y1: 0.1, x2: w, y2: 0.1, thickness: 0.2, kind: "exterior" },
      { id: `${p}-north`, x1: 0, y1: h - 0.1, x2: w, y2: h - 0.1, thickness: 0.2, kind: "exterior" },
      { id: `${p}-west`, x1: 0.1, y1: 0.2, x2: 0.1, y2: h - 0.2, thickness: 0.2, kind: "exterior" },
      { id: `${p}-east`, x1: w - 0.1, y1: 0.2, x2: w - 0.1, y2: h - 0.2, thickness: 0.2, kind: "exterior" },
      { id: `${p}-spine`, x1: midX, y1: 0.2, x2: midX, y2: h - 0.2, thickness: 0.12, kind: "interior" },
      { id: `${p}-left-div`, x1: 0.2, y1: splitY, x2: midX - 0.06, y2: splitY, thickness: 0.12, kind: "interior" },
      { id: `${p}-right-div`, x1: midX + 0.06, y1: splitY, x2: w - 0.2, y2: splitY, thickness: 0.12, kind: "interior" },
      { id: `${p}-cr-div`, x1: w - 0.2 - bathW, y1: splitY + 0.06, x2: w - 0.2 - bathW, y2: h - 0.2, thickness: 0.12, kind: "interior" },
    ],
    openings: [
      { id: `${p}-win-s1`, wallId: `${p}-south`, kind: "window", offset: 1.0, width: 1.8 },
      { id: `${p}-win-s2`, wallId: `${p}-south`, kind: "window", offset: Number((midX + 1.0).toFixed(2)), width: 1.8 },
      { id: `${p}-win-n1`, wallId: `${p}-north`, kind: "window", offset: 1.0, width: 1.8 },
      { id: `${p}-win-n2`, wallId: `${p}-north`, kind: "window", offset: Number((midX + 0.6).toFixed(2)), width: 1.4 },
      { id: `${p}-door-m`, wallId: `${p}-spine`, kind: "door", offset: Number((splitY - 1.2).toFixed(2)), width: 0.85, swing: "in-right" },
      { id: `${p}-door-b2`, wallId: `${p}-spine`, kind: "door", offset: Number((splitY + 0.3).toFixed(2)), width: 0.85, swing: "in-right" },
      { id: `${p}-door-b3`, wallId: `${p}-right-div`, kind: "door", offset: 0.4, width: 0.85, swing: "out-left" },
      { id: `${p}-door-cr`, wallId: `${p}-cr-div`, kind: "door", offset: 0.4, width: 0.75, swing: "out-left" },
    ],
    rooms: [
      { id: `${p}-master`, name: "MASTER BEDROOM", x: 0.2, y: 0.2, width: Number((midX - 0.26).toFixed(2)), height: Number((splitY - 0.26).toFixed(2)) },
      { id: `${p}-bed2`, name: "BEDROOM 2", x: 0.2, y: Number((splitY + 0.06).toFixed(2)), width: Number((midX - 0.26).toFixed(2)), height: Number((h - splitY - 0.26).toFixed(2)) },
      { id: `${p}-bed3`, name: "BEDROOM 3", x: Number((midX + 0.06).toFixed(2)), y: 0.2, width: Number((w - midX - 0.26).toFixed(2)), height: Number((splitY - 0.26).toFixed(2)) },
      { id: `${p}-hall`, name: "FAMILY HALL", x: Number((midX + 0.06).toFixed(2)), y: Number((splitY + 0.06).toFixed(2)), width: Number((w - midX - bathW - 0.32).toFixed(2)), height: Number((h - splitY - 0.26).toFixed(2)) },
      { id: `${p}-cr`, name: "COMMON CR", x: Number((w - 0.14 - bathW).toFixed(2)), y: Number((splitY + 0.06).toFixed(2)), width: Number((bathW - 0.06).toFixed(2)), height: Number((h - splitY - 0.26).toFixed(2)) },
    ],
    fixtures: [
      { id: `${p}-fx-m`, kind: "bed", x: 0.6, y: 0.5, width: 1.8, height: 2.0 },
      { id: `${p}-fx-b2`, kind: "bed", x: 0.6, y: Number((h - 2.3).toFixed(2)), width: 1.6, height: 1.9 },
      { id: `${p}-fx-b3`, kind: "bed", x: Number((w - 2.2).toFixed(2)), y: 0.5, width: 1.6, height: 1.9 },
      { id: `${p}-fx-st`, kind: "stairs", x: Number((midX + 0.25).toFixed(2)), y: Number((splitY + 0.3).toFixed(2)), width: 1.3, height: Number(Math.max(1.8, h - splitY - 0.8).toFixed(2)), label: "DN" },
      { id: `${p}-fx-wc`, kind: "toilet", x: Number((w - 0.75).toFixed(2)), y: Number((h - 1.0).toFixed(2)), width: 0.48, height: 0.65 },
    ],
  };
}

export function applyLocalEdit(
  message: string,
  current: BuildingPlan | null,
  activeFloorId?: string
): { reply: string; building: BuildingPlan } {
  const q = message.trim();
  const lower = q.toLowerCase();

  if (/\b(2[- ]?storey|two[- ]?storey|2[- ]?story|two[- ]?story)\b/.test(lower)) {
    return {
      reply: `Built the Proposed Two-Storey House plan (${PRESET_2STOREY_BUILDING.floors.length} floors, 144.0 m² total).`,
      building: structuredClone(PRESET_2STOREY_BUILDING),
    };
  }

  if (/\b(studio|1[- ]?bed|one bedroom)\b/.test(lower)) {
    return {
      reply: `Built the Compact 1-Bed Studio plan (8.0m × 6.0m).`,
      building: structuredClone(PRESET_1BR_BUILDING),
    };
  }

  if (/\b(office|workspace|conference)\b/.test(lower)) {
    return {
      reply: `Built the Small Studio Office plan (12.0m × 8.0m).`,
      building: structuredClone(PRESET_OFFICE_BUILDING),
    };
  }

  if (!current) {
    return {
      reply: `Built the Oakridge 2-Bed Loft plan (11.0m × 8.0m) with structural grid, columns, tie beams, and fixtures.`,
      building: structuredClone(PRESET_2BR_BUILDING),
    };
  }

  if (/\b(add|make|create|new)\b.*\b(another|second|2nd|third|3rd|next|upper)?\s*floor\b|\banother\s+floor\b|\b2nd\s+floor\b|\bsecond\s+floor\b/i.test(lower)) {
    const nextNum = current.floors.length + 1;
    const base = current.floors[0];
    const newFloor = makeUpperFloorFromBase(base, nextNum);
    return {
      reply: `Added ${newFloor.levelName} alongside Floor 1 with stacked structural columns & grid (existing floors kept intact).`,
      building: {
        ...current,
        floors: [...current.floors, newFloor],
      },
    };
  }

  if (/\b(2[- ]?bed|two bedroom|apartment|loft|reset)\b/.test(lower)) {
    return {
      reply: `Loaded the Oakridge 2-Bed Loft preset (11.0m × 8.0m).`,
      building: structuredClone(PRESET_2BR_BUILDING),
    };
  }

  const targetIndex = Math.max(
    0,
    current.floors.findIndex((f) => f.id === activeFloorId)
  );

  if (/\b(remove|hide|clear)\s+columns?\b/.test(lower)) {
    const floors = current.floors.map((f, i) =>
      i === targetIndex ? { ...f, columns: [], beams: [] } : f
    );
    return {
      reply: `Removed structural columns and tie beams on ${current.floors[targetIndex].levelName}.`,
      building: { ...current, floors },
    };
  }

  if (/\b(with|add)\s+columns?\b/.test(lower)) {
    const target = current.floors[targetIndex];
    const grid: GridSystem = target.grid ?? {
      xAxes: [
        { label: "A", pos: 0.1 },
        { label: "B", pos: Number((target.width / 2).toFixed(2)) },
        { label: "C", pos: Number((target.width - 0.1).toFixed(2)) },
      ],
      yAxes: [
        { label: "1", pos: 0.1 },
        { label: "2", pos: Number((target.height / 2).toFixed(2)) },
        { label: "3", pos: Number((target.height - 0.1).toFixed(2)) },
      ],
    };
    const { columns, beams } = buildGridColumnsAndBeams(grid, 0.3);
    const floors = current.floors.map((f, i) =>
      i === targetIndex ? { ...f, grid, columns, beams } : f
    );
    return {
      reply: `Added ${columns.length} structural columns (0.30m × 0.30m) and ${beams.length} tie beams to ${target.levelName}.`,
      building: { ...current, floors },
    };
  }

  const renameMatch = q.match(/rename\s+(.+?)\s+to\s+(.+)$/i);
  if (renameMatch) {
    const from = renameMatch[1].trim().toLowerCase();
    const to = renameMatch[2].trim().toUpperCase();
    let matched = false;
    const floors = current.floors.map((f) => ({
      ...f,
      rooms: f.rooms.map((r) => {
        if (r.name.toLowerCase().includes(from)) {
          matched = true;
          return { ...r, name: to };
        }
        return r;
      }),
    }));
    if (matched) {
      return {
        reply: `Renamed matching room to "${to}".`,
        building: { ...current, floors },
      };
    }
    return {
      reply: `Could not find a room matching "${renameMatch[1].trim()}".`,
      building: current,
    };
  }

  const widthMatch =
    lower.match(/(?:width|wide)\s*(?:to|=|of)?\s*(\d+(?:\.\d+)?)\s*m?/i) ??
    lower.match(/(\d+(?:\.\d+)?)\s*m\s*wide/i);
  const heightMatch = lower.match(
    /(?:height|deep|depth|tall|long)\s*(?:to|=|of)?\s*(\d+(?:\.\d+)?)\s*m?/i
  );

  if (widthMatch || heightMatch) {
    const ref = current.floors[0];
    const nextW = widthMatch ? Number(widthMatch[1]) : ref.width;
    const nextH = heightMatch ? Number(heightMatch[1]) : ref.height;
    if (nextW >= 4 && nextW <= 40 && nextH >= 4 && nextH <= 40) {
      const floors = current.floors.map((f) =>
        scaleFloor(f, nextW / f.width, nextH / f.height)
      );
      return {
        reply: `Scaled footprint across ${floors.length} floor(s) to ${nextW}m × ${nextH}m.`,
        building: { ...current, floors },
      };
    }
    return {
      reply: "Please choose dimensions between 4 m and 40 m.",
      building: current,
    };
  }

  return {
    reply:
      "Running in Local Fallback mode. Try: \"add a 2nd floor with 3 bedrooms\", \"with columns\", \"rename Bedroom 2 to Study\", or \"make it 12m wide\".",
    building: current,
  };
}
