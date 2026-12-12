import { buildGridColumnsAndBeams } from "./presets";
import type {
  BuildingPlan,
  Fixture,
  FloorLevel,
  GridSystem,
  Opening,
  Room,
  Slab,
  Wall,
} from "./schema";

export interface ArchitecturalSpec {
  title?: string;
  width: number;
  height: number;
  floors: number;
  style: "residential" | "studio" | "office";
  bedrooms: number;
  bathrooms?: number;
  hasStudy?: boolean;
  hasBalcony?: boolean;
  includeSlabs?: boolean;
  stairDirectionTop?: "down" | "up";
  roomRenames?: Record<string, string>;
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
  spec: ArchitecturalSpec;
  totalAreaSqm: number;
  structuralNote: string;
  floors: FloorPlanSummary[];
}

const r2 = (n: number) => Number(n.toFixed(2));
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export function parseSpecFromPrompt(
  prompt: string,
  current?: BuildingPlan | null
): ArchitecturalSpec {
  const lower = prompt.toLowerCase();
  const f0 = current?.floors[0];

  const dimMatch = prompt.match(
    /(\d+(?:\.\d+)?)\s*(?:m|meters?)?\s*[x×by]+\s*(\d+(?:\.\d+)?)\s*(?:m|meters?)?/i
  );
  let width = dimMatch ? Number(dimMatch[1]) : f0?.width ?? 11;
  let height = dimMatch ? Number(dimMatch[2]) : f0?.height ?? 8;

  let style: ArchitecturalSpec["style"] = "residential";
  if (/\b(office|workspace|studio office|cowork)\b/i.test(lower)) {
    style = "office";
  } else if (/\bstudio\b/i.test(lower)) {
    style = "studio";
  }

  let floors = current?.floors.length ?? 1;
  const floorWordMatch = lower.match(/\b(\d+)\s*[-\s]?(?:storey|story|storeys|stories|floor|floors|level|levels)\b/);
  if (floorWordMatch) {
    floors = Number(floorWordMatch[1]);
  } else if (/\b(two|2)[-\s]?(storey|story)\b|\b2nd floor\b|\bsecond floor\b|\banother floor\b/i.test(lower)) {
    floors = 2;
  } else if (/\b(three|3)[-\s]?(storey|story)\b|\b3rd floor\b/i.test(lower)) {
    floors = 3;
  }

  let bedrooms = style === "studio" ? 1 : 2;
  const brMatch = lower.match(/\b(\d+)\s*[-\s]?(?:br|bed|beds|bedroom|bedrooms)\b/);
  if (brMatch) {
    bedrooms = Number(brMatch[1]);
  } else if (/\b(three|triple)\s+bed/i.test(lower)) {
    bedrooms = 3;
  } else if (/\b(one|single)\s+bed/i.test(lower)) {
    bedrooms = 1;
  } else if (floors >= 2 && !brMatch) {
    bedrooms = 3;
  }

  if (!dimMatch && !current) {
    if (style === "studio") {
      width = 8;
      height = 6;
    } else if (style === "office") {
      width = 12;
      height = floors >= 2 ? 9 : 8;
    } else if (floors >= 2) {
      width = 9;
      height = 9;
    } else if (bedrooms >= 3) {
      width = 12;
      height = 9;
    }
  }

  return {
    width: clamp(r2(width), 7, 20),
    height: clamp(r2(height), 6, 16),
    floors: Math.round(clamp(floors, 1, 3)),
    style,
    bedrooms: Math.round(clamp(bedrooms, 0, 4)),
    hasStudy: /\b(study|home office|work nook)\b/i.test(lower),
    hasBalcony: /\b(balcony|terrace)\b/i.test(lower),
    includeSlabs: /\b(slabs?|decking)\b/i.test(lower),
    stairDirectionTop: /\b(roof|rooftop|penthouse|roof deck)\b/i.test(lower) ? "up" : "down",
  };
}

function exteriorWalls(prefix: string, w: number, h: number): Wall[] {
  return [
    { id: `${prefix}w-south`, x1: 0, y1: 0.1, x2: w, y2: 0.1, thickness: 0.2, kind: "exterior" },
    { id: `${prefix}w-north`, x1: 0, y1: r2(h - 0.1), x2: w, y2: r2(h - 0.1), thickness: 0.2, kind: "exterior" },
    { id: `${prefix}w-west`, x1: 0.1, y1: 0.2, x2: 0.1, y2: r2(h - 0.2), thickness: 0.2, kind: "exterior" },
    { id: `${prefix}w-east`, x1: r2(w - 0.1), y1: 0.2, x2: r2(w - 0.1), y2: r2(h - 0.2), thickness: 0.2, kind: "exterior" },
  ];
}

function buildSlabs(grid: GridSystem, prefix: string): Slab[] {
  const slabs: Slab[] = [];
  let idx = 1;
  for (let yi = 0; yi < grid.yAxes.length - 1; yi++) {
    for (let xi = 0; xi < grid.xAxes.length - 1; xi++) {
      const x1 = grid.xAxes[xi].pos;
      const x2 = grid.xAxes[xi + 1].pos;
      const y1 = grid.yAxes[yi].pos;
      const y2 = grid.yAxes[yi + 1].pos;
      if (x2 - x1 < 1 || y2 - y1 < 1) continue;
      slabs.push({
        id: `${prefix}slab-${idx}`,
        x: x1,
        y: y1,
        width: r2(x2 - x1),
        height: r2(y2 - y1),
        thicknessMm: 100,
        label: `S-${idx}`,
      });
      idx++;
    }
  }
  return slabs;
}

function buildStudioFloor(w: number, h: number, spec: ArchitecturalSpec): FloorLevel {
  const splitX = r2(clamp(w * 0.56, 3.6, w - 3.0));
  const bathY = r2(clamp(h * 0.58, 3.0, h - 2.3));
  const grid: GridSystem = {
    xAxes: [
      { label: "A", pos: 0.1 },
      { label: "B", pos: splitX },
      { label: "C", pos: r2(w - 0.1) },
    ],
    yAxes: [
      { label: "1", pos: 0.1 },
      { label: "2", pos: bathY },
      { label: "3", pos: r2(h - 0.1) },
    ],
  };
  const { columns, beams } = buildGridColumnsAndBeams(grid, 0.3);

  const walls: Wall[] = [
    ...exteriorWalls("", w, h),
    { id: "w-bed", x1: splitX, y1: 0.2, x2: splitX, y2: r2(h - 0.2), thickness: 0.12, kind: "interior" },
    { id: "w-bath", x1: r2(splitX + 0.06), y1: bathY, x2: r2(w - 0.2), y2: bathY, thickness: 0.12, kind: "interior" },
  ];

  const openings: Opening[] = [
    { id: "door-entry", wallId: "w-south", kind: "door", offset: 0.8, width: 0.9, swing: "in-left" },
    { id: "win-living-s", wallId: "w-south", kind: "window", offset: 2.2, width: r2(Math.min(1.8, splitX - 2.4)) },
    { id: "win-bed-s", wallId: "w-south", kind: "window", offset: r2(splitX + 0.6), width: r2(Math.min(1.6, w - splitX - 1.2)) },
    { id: "win-kitchen-n", wallId: "w-north", kind: "window", offset: 1.0, width: r2(Math.min(1.8, splitX - 1.4)) },
    { id: "win-bath-n", wallId: "w-north", kind: "window", offset: r2(splitX + 0.8), width: 0.9 },
    { id: "win-living-w", wallId: "w-west", kind: "window", offset: 0.8, width: r2(Math.min(2.0, h - 2.0)) },
    { id: "door-bed", wallId: "w-bed", kind: "door", offset: 0.7, width: 0.85, swing: "out-left" },
    { id: "door-bath", wallId: "w-bath", kind: "door", offset: 0.45, width: 0.75, swing: "in-left" },
  ];

  const rooms: Room[] = [
    { id: "r-living", name: "LIVING & KITCHEN", x: 0.2, y: 0.2, width: r2(splitX - 0.26), height: r2(h - 0.4) },
    { id: "r-bed", name: spec.hasStudy ? "BEDROOM / STUDY" : "BEDROOM", x: r2(splitX + 0.06), y: 0.2, width: r2(w - splitX - 0.26), height: r2(bathY - 0.26) },
    { id: "r-bath", name: "BATHROOM", x: r2(splitX + 0.06), y: r2(bathY + 0.06), width: r2(w - splitX - 0.26), height: r2(h - bathY - 0.26) },
  ];

  const counterW = r2(Math.min(3.2, splitX - 0.8));
  const fixtures: Fixture[] = [
    { id: "fx-k-counter", kind: "kitchen-counter", x: 0.35, y: r2(h - 0.85), width: counterW, height: 0.6 },
    { id: "fx-k-sink", kind: "sink", x: 0.6, y: r2(h - 0.78), width: 0.65, height: 0.44 },
    { id: "fx-k-stove", kind: "stove", x: r2(0.5 + counterW * 0.55), y: r2(h - 0.78), width: 0.65, height: 0.44 },
    { id: "fx-sofa", kind: "sofa", x: 0.45, y: 1.9, width: r2(Math.min(2.0, splitX - 1.2)), height: 0.85 },
    { id: "fx-bed", kind: "bed", x: r2(w - 2.05), y: 0.45, width: 1.7, height: 1.9 },
    { id: "fx-shower", kind: "shower", x: r2(w - 1.15), y: r2(h - 1.15), width: 0.9, height: 0.9 },
    { id: "fx-toilet", kind: "toilet", x: r2(w - 1.9), y: r2(h - 0.95), width: 0.48, height: 0.65 },
  ];

  return {
    id: "floor-1",
    levelName: "STUDIO FLOOR PLAN",
    elevation: 0,
    title: spec.title ?? "Compact Studio Plan",
    unit: "m",
    width: w,
    height: h,
    grid,
    columns,
    beams,
    ...(spec.includeSlabs ? { slabs: buildSlabs(grid, "") } : {}),
    walls,
    openings,
    rooms,
    fixtures,
  };
}

function buildOfficeFloor(w: number, h: number, spec: ArchitecturalSpec): FloorLevel {
  const wcX = r2(clamp(w * 0.24, 2.3, 3.2));
  const zoneX = r2(clamp(w * 0.61, 6.2, w - 4.0));
  const confY = r2(clamp(h * 0.52, 3.5, h - 3.2));
  const wcY = r2(clamp(h * 0.68, 4.4, h - 2.3));

  const grid: GridSystem = {
    xAxes: [
      { label: "A", pos: 0.1 },
      { label: "B", pos: wcX },
      { label: "C", pos: zoneX },
      { label: "D", pos: r2(w - 0.1) },
    ],
    yAxes: [
      { label: "1", pos: 0.1 },
      { label: "2", pos: confY },
      { label: "3", pos: wcY },
      { label: "4", pos: r2(h - 0.1) },
    ],
  };
  const rawStruct = buildGridColumnsAndBeams(grid, 0.3);
  const columns = rawStruct.columns.filter((c) => c.id !== "col-B2");

  const walls: Wall[] = [
    ...exteriorWalls("", w, h),
    { id: "w-zone", x1: zoneX, y1: 0.2, x2: zoneX, y2: r2(h - 0.2), thickness: 0.12, kind: "interior" },
    { id: "w-conf", x1: r2(zoneX + 0.06), y1: confY, x2: r2(w - 0.2), y2: confY, thickness: 0.12, kind: "interior" },
    { id: "w-wc", x1: 0.2, y1: wcY, x2: r2(wcX + 0.06), y2: wcY, thickness: 0.12, kind: "interior" },
    { id: "w-wc-east", x1: wcX, y1: r2(wcY + 0.06), x2: wcX, y2: r2(h - 0.2), thickness: 0.12, kind: "interior" },
  ];

  const openings: Opening[] = [
    { id: "door-main", wallId: "w-south", kind: "door", offset: 1.0, width: 1.0, swing: "in-left" },
    { id: "win-open-s", wallId: "w-south", kind: "window", offset: r2(wcX + 0.35), width: r2(Math.min(3.0, zoneX - wcX - 0.7)) },
    { id: "win-office-s", wallId: "w-south", kind: "window", offset: r2(zoneX + 0.8), width: r2(Math.min(2.4, w - zoneX - 1.4)) },
    { id: "win-open-n", wallId: "w-north", kind: "window", offset: r2(wcX + 0.8), width: r2(Math.min(2.6, zoneX - wcX - 1.2)) },
    { id: "win-conf-n", wallId: "w-north", kind: "window", offset: r2(zoneX + 0.8), width: r2(Math.min(2.4, w - zoneX - 1.4)) },
    { id: "win-open-w", wallId: "w-west", kind: "window", offset: 0.9, width: r2(Math.min(2.4, wcY - 1.6)) },
    { id: "win-conf-e", wallId: "w-east", kind: "window", offset: r2(wcY + 0.15), width: r2(Math.min(1.6, h - wcY - 0.6)) },
    { id: "door-office", wallId: "w-zone", kind: "door", offset: 1.6, width: 0.9, swing: "out-right" },
    { id: "door-conf", wallId: "w-zone", kind: "door", offset: r2(wcY + 0.25), width: 0.85, swing: "out-left" },
    { id: "door-wc", wallId: "w-wc-east", kind: "door", offset: 0.45, width: 0.8, swing: "in-left" },
  ];

  const rooms: Room[] = [
    { id: "r-open", name: "OPEN WORKSPACE", x: 0.2, y: 0.2, width: r2(zoneX - 0.26), height: r2(wcY - 0.26) },
    { id: "r-wc", name: "RESTROOM", x: 0.2, y: r2(wcY + 0.06), width: r2(wcX - 0.26), height: r2(h - wcY - 0.26) },
    { id: "r-break", name: "LOUNGE / PANTRY", x: r2(wcX + 0.06), y: r2(wcY + 0.06), width: r2(zoneX - wcX - 0.12), height: r2(h - wcY - 0.26) },
    { id: "r-office", name: "PRIVATE OFFICE", x: r2(zoneX + 0.06), y: 0.2, width: r2(w - zoneX - 0.26), height: r2(confY - 0.26) },
    { id: "r-conf", name: "CONFERENCE ROOM", x: r2(zoneX + 0.06), y: r2(confY + 0.06), width: r2(w - zoneX - 0.26), height: r2(h - confY - 0.26) },
  ];

  const fixtures: Fixture[] = [
    { id: "fx-desk-1", kind: "desk", x: 0.65, y: r2(wcY - 1.3), width: 1.6, height: 0.75 },
    { id: "fx-desk-2", kind: "desk", x: r2(Math.min(3.2, zoneX - 2.2)), y: r2(wcY - 1.3), width: 1.6, height: 0.75 },
    { id: "fx-pantry", kind: "kitchen-counter", x: r2(wcX + 0.6), y: r2(h - 0.85), width: r2(Math.min(2.8, zoneX - wcX - 1.1)), height: 0.6 },
    { id: "fx-wc-toilet", kind: "toilet", x: 0.4, y: r2(h - 0.95), width: 0.48, height: 0.65 },
    { id: "fx-wc-sink", kind: "sink", x: 1.2, y: r2(h - 0.75), width: 0.55, height: 0.42 },
    { id: "fx-exec-desk", kind: "desk", x: r2(w - 2.3), y: 1.4, width: 1.7, height: 0.8 },
    { id: "fx-conf-table", kind: "dining", x: r2(zoneX + 0.9), y: r2(confY + 1.1), width: r2(Math.min(2.4, w - zoneX - 1.6)), height: 1.1 },
  ];

  return {
    id: "floor-1",
    levelName: "OFFICE FLOOR PLAN",
    elevation: 0,
    title: spec.title ?? "Studio Office",
    unit: "m",
    width: w,
    height: h,
    grid,
    columns,
    beams: rawStruct.beams,
    ...(spec.includeSlabs ? { slabs: buildSlabs(grid, "") } : {}),
    walls,
    openings,
    rooms,
    fixtures,
  };
}

function buildSingleStoreyResidential(w: number, h: number, spec: ArchitecturalSpec): FloorLevel {
  const bedrooms = Math.round(clamp(spec.bedrooms, 1, 4));
  const hallW = 1.65;
  const hallX1 = r2(clamp(w * 0.42, 3.6, w - hallW - 3.1));
  const hallX2 = r2(hallX1 + hallW);
  const yLiving =
    bedrooms === 2
      ? r2(clamp(h * 0.54, 4.1, h - 2.45))
      : r2(clamp(h * 0.63, 4.2, h - 2.35));
  const bathW = r2(clamp(hallX1 * 0.42, 1.8, 2.4));
  const bathX = r2(hallX1 - bathW);

  // Evenly subdivide the East bay [0.2 .. h - 0.2] into bedrooms (aligned to yLiving for 2BR)
  const bedTops: number[] = [];
  if (bedrooms === 2) {
    bedTops.push(yLiving);
  } else {
    for (let i = 1; i < bedrooms; i++) {
      bedTops.push(r2(0.2 + ((h - 0.4) * i) / bedrooms));
    }
  }
  const uniqueY = Array.from(
    new Set([0.1, ...bedTops.filter((y) => Math.abs(y - yLiving) >= 0.45), yLiving, r2(h - 0.1)])
  ).sort((a, b) => a - b);

  const grid: GridSystem = {
    xAxes: [
      { label: "A", pos: 0.1 },
      { label: "B", pos: hallX1 },
      { label: "C", pos: hallX2 },
      { label: "D", pos: r2(w - 0.1) },
    ],
    yAxes: uniqueY.map((pos, idx) => ({ label: String(idx + 1), pos })),
  };
  const { columns: rawColumns, beams } = buildGridColumnsAndBeams(grid, 0.3);
  const columns = rawColumns.filter((c) => {
    const isCornerY = c.y <= 0.15 || c.y >= h - 0.15;
    if (isCornerY) return true;
    if (c.x <= 0.15) return Math.abs(c.y - yLiving) < 0.05;
    if (c.x >= w - 0.15) return bedTops.some((bt) => Math.abs(c.y - bt) < 0.05);
    return true;
  });

  const walls: Wall[] = [
    ...exteriorWalls("", w, h),
    { id: "w-hall-west", x1: hallX1, y1: 0.2, x2: hallX1, y2: r2(h - 0.2), thickness: 0.12, kind: "interior" },
    { id: "w-hall-east", x1: hallX2, y1: 0.2, x2: hallX2, y2: r2(h - 0.2), thickness: 0.12, kind: "interior" },
    { id: "w-kitchen-s", x1: 0.2, y1: yLiving, x2: r2(hallX1 - 0.06), y2: yLiving, thickness: 0.12, kind: "interior" },
    { id: "w-bath-w", x1: bathX, y1: r2(yLiving + 0.06), x2: bathX, y2: r2(h - 0.2), thickness: 0.12, kind: "interior" },
    ...bedTops.map((y, idx) => ({
      id: `w-bed-div-${idx + 1}`,
      x1: r2(hallX2 + 0.06),
      y1: y,
      x2: r2(w - 0.2),
      y2: y,
      thickness: 0.12,
      kind: "interior" as const,
    })),
  ];

  // Clear column positions along w-hall-west / w-hall-east so openings avoid columns
  const clearAlongWall = (yTargets: number[], start: number, span: number) => {
    for (const yt of yTargets) {
      if (start < yt + 0.22 && start + span > yt - 0.22) {
        return false;
      }
    }
    return true;
  };

  const passKitchenOffset = r2(clamp(bathX * 0.45, 0.3, Math.max(0.4, bathX - 1.5)));
  const passLivingOffset = 0.9;
  const bathDoorY = r2(clamp(yLiving + 0.45, yLiving + 0.3, h - 1.15));

  const openings: Opening[] = [
    { id: "door-entry", wallId: "w-south", kind: "door", offset: r2(hallX1 + 0.35), width: 0.9, swing: "in-left" },
    { id: "win-living-s", wallId: "w-south", kind: "window", offset: 0.8, width: r2(Math.min(2.0, hallX1 - 1.3)) },
    { id: "win-bed1-s", wallId: "w-south", kind: "window", offset: r2(hallX2 + 0.6), width: r2(Math.min(1.8, w - hallX2 - 1.2)) },
    { id: "win-kitchen-n", wallId: "w-north", kind: "window", offset: 0.6, width: r2(Math.min(1.6, bathX - 1.0)) },
    { id: "win-bath-n", wallId: "w-north", kind: "window", offset: r2(bathX + 0.4), width: r2(Math.min(0.8, bathW - 0.7)) },
    { id: "win-bedtop-n", wallId: "w-north", kind: "window", offset: r2(hallX2 + 0.6), width: r2(Math.min(1.8, w - hallX2 - 1.2)) },
    { id: "win-living-w", wallId: "w-west", kind: "window", offset: 1.0, width: r2(Math.min(2.0, yLiving - 1.6)) },
    { id: "pass-kitchen", wallId: "w-kitchen-s", kind: "passage", offset: passKitchenOffset, width: r2(Math.min(1.3, bathX - passKitchenOffset - 0.25)) },
    { id: "pass-living", wallId: "w-hall-west", kind: "passage", offset: passLivingOffset, width: r2(Math.min(1.4, yLiving - passLivingOffset - 0.4)) },
    { id: "door-bath", wallId: "w-hall-west", kind: "door", offset: r2(bathDoorY - 0.2), width: 0.75, swing: "out-left" },
  ];

  const rooms: Room[] = [
    { id: "r-living", name: "LIVING / DINING", x: 0.2, y: 0.2, width: r2(hallX1 - 0.26), height: r2(yLiving - 0.26) },
    { id: "r-kitchen", name: "KITCHEN", x: 0.2, y: r2(yLiving + 0.06), width: r2(bathX - 0.26), height: r2(h - yLiving - 0.26) },
    { id: "r-bath", name: "BATHROOM", x: r2(bathX + 0.06), y: r2(yLiving + 0.06), width: r2(bathW - 0.12), height: r2(h - yLiving - 0.26) },
    { id: "r-hall", name: "HALLWAY", x: r2(hallX1 + 0.06), y: 0.2, width: r2(hallW - 0.12), height: r2(h - 0.4) },
  ];

  const fixtures: Fixture[] = [
    { id: "fx-sofa", kind: "sofa", x: 0.45, y: 0.55, width: r2(Math.min(2.0, hallX1 - 1.1)), height: 0.85 },
    { id: "fx-dining", kind: "dining", x: 0.95, y: r2(Math.max(2.1, yLiving - 1.7)), width: r2(Math.min(1.7, hallX1 - 1.5)), height: 0.9 },
    { id: "fx-k-counter", kind: "kitchen-counter", x: 0.3, y: r2(h - 0.85), width: r2(Math.min(2.3, bathX - 0.45)), height: 0.6 },
    { id: "fx-k-sink", kind: "sink", x: 0.45, y: r2(h - 0.78), width: 0.55, height: 0.42 },
    { id: "fx-k-stove", kind: "stove", x: r2(Math.min(bathX - 0.8, 1.45)), y: r2(h - 0.78), width: 0.55, height: 0.42 },
    { id: "fx-toilet", kind: "toilet", x: r2(bathX + 0.22), y: r2(h - 0.92), width: 0.48, height: 0.65 },
    { id: "fx-shower", kind: "shower", x: r2(hallX1 - 0.98), y: r2(h - 1.12), width: 0.85, height: 0.85 },
  ];

  const yBands = [0.2, ...bedTops, r2(h - 0.2)];
  const eastW = r2(w - hallX2 - 0.26);
  for (let i = 0; i < bedrooms; i++) {
    const y0 = yBands[i] === 0.2 ? 0.2 : r2(yBands[i] + 0.06);
    const y1 = yBands[i + 1] === r2(h - 0.2) ? r2(h - 0.2) : r2(yBands[i + 1] - 0.06);
    const bandH = r2(y1 - y0);
    const isLast = i === bedrooms - 1;
    const roomName = isLast && spec.hasStudy ? "HOME OFFICE" : `BEDROOM ${i + 1}`;
    rooms.push({
      id: `r-bed-${i + 1}`,
      name: roomName,
      x: r2(hallX2 + 0.06),
      y: y0,
      width: eastW,
      height: bandH,
    });

    // Pick door position inside bedroom band without hitting columns on uniqueY
    const rawOffset = r2(y0 - 0.2 + clamp(bandH * 0.35, 0.25, Math.max(0.25, bandH - 1.05)));
    const doorOffset = clearAlongWall(uniqueY, rawOffset + 0.2, 0.8)
      ? rawOffset
      : r2(y0 - 0.2 + 0.3);
    openings.push({
      id: `door-bed-${i + 1}`,
      wallId: "w-hall-east",
      kind: "door",
      offset: doorOffset,
      width: 0.8,
      swing: "in-right",
    });

    openings.push({
      id: `win-bed-e-${i + 1}`,
      wallId: "w-east",
      kind: "window",
      offset: r2(y0 - 0.2 + Math.max(0.25, bandH * 0.22)),
      width: r2(Math.min(1.4, Math.max(0.7, bandH * 0.48))),
    });

    const bedW = r2(Math.min(1.6, eastW * 0.45));
    const bedH = r2(Math.min(1.85, bandH - 0.4));
    fixtures.push({
      id: `fx-bed-${i + 1}`,
      kind: isLast && spec.hasStudy ? "desk" : "bed",
      x: r2(w - 0.28 - bedW),
      y: r2(y0 + 0.2),
      width: bedW,
      height: isLast && spec.hasStudy ? 0.75 : bedH,
    });
  }

  return {
    id: "floor-1",
    levelName: "GROUND FLOOR PLAN",
    elevation: 0,
    title: spec.title ?? `${bedrooms}-Bedroom Residence`,
    unit: "m",
    width: w,
    height: h,
    grid,
    columns,
    beams,
    ...(spec.includeSlabs ? { slabs: buildSlabs(grid, "") } : {}),
    walls,
    openings,
    rooms,
    fixtures,
  };
}

function buildMultiStoreyResidential(w: number, h: number, spec: ArchitecturalSpec): FloorLevel[] {
  const numFloors = Math.round(clamp(spec.floors, 2, 3));
  const midX = r2(clamp(w * 0.5, 3.6, w - 4.0));
  const y1 = r2(clamp(h * 0.33, 2.6, 3.4));
  const y2 = r2(clamp(Math.max(y1 + 2.95, h * 0.67), 5.6, h - 2.3));

  const grid: GridSystem = {
    xAxes: [
      { label: "A", pos: 0.1 },
      { label: "B", pos: midX },
      { label: "C", pos: r2(w - 0.1) },
    ],
    yAxes: [
      { label: "1", pos: 0.1 },
      { label: "2", pos: y1 },
      { label: "3", pos: y2 },
      { label: "4", pos: r2(h - 0.1) },
    ],
  };
  const { columns, beams } = buildGridColumnsAndBeams(grid, 0.3);

  // Vertically stacked U-shaped stair box tucked cleanly at (midX, y1) inside [y1..y2]
  const stairX = r2(midX + 0.18);
  const stairY = r2(y1 + 0.18);
  const stairW = 1.65;
  const stairH = r2(clamp(y2 - y1 - 0.34, 2.6, 2.8));

  const tbWestX = r2(Math.max(stairX + stairW + 0.12, w - 2.2));
  const tbNorthY = r2(y1 + stairH + 0.08);
  const f1TbTopY = r2(Math.min(y2 - 0.4, Math.max(y1 + 1.9, tbNorthY)));

  const groundFloor: FloorLevel = {
    id: "floor-1",
    levelName: "FIRST FLOOR PLAN (GROUND FLOOR)",
    elevation: 0,
    title: "Ground Floor",
    unit: "m",
    width: w,
    height: h,
    grid,
    columns,
    beams,
    ...(spec.includeSlabs ? { slabs: buildSlabs(grid, "f1-") } : {}),
    walls: [
      ...exteriorWalls("", w, h),
      { id: "w-spine", x1: midX, y1: 0.2, x2: midX, y2: r2(h - 0.2), thickness: 0.12, kind: "interior" },
      { id: "w-kitchen-s", x1: r2(midX + 0.06), y1: y2, x2: r2(w - 0.2), y2: y2, thickness: 0.12, kind: "interior" },
      { id: "w-tb-n", x1: r2(tbWestX - 0.06), y1: f1TbTopY, x2: r2(w - 0.2), y2: f1TbTopY, thickness: 0.12, kind: "interior" },
      { id: "w-tb-w", x1: tbWestX, y1: y1, x2: tbWestX, y2: r2(f1TbTopY - 0.06), thickness: 0.12, kind: "interior" },
      { id: "w-tb-s", x1: r2(midX + 0.06), y1: y1, x2: r2(w - 0.2), y2: y1, thickness: 0.12, kind: "interior" },
    ],
    openings: [
      { id: "door-main", wallId: "w-south", kind: "door", offset: 1.5, width: 1.0, swing: "in-left" },
      { id: "win-foyer-s", wallId: "w-south", kind: "window", offset: r2(midX + 1.0), width: r2(Math.min(1.8, w - midX - 1.5)) },
      { id: "win-dining-n", wallId: "w-north", kind: "window", offset: 1.0, width: r2(Math.min(1.8, midX - 1.4)) },
      { id: "door-service", wallId: "w-north", kind: "door", offset: r2(midX + 0.5), width: 0.8, swing: "out-left" },
      { id: "win-living-w", wallId: "w-west", kind: "window", offset: 0.8, width: r2(Math.min(1.8, y1 - 1.2)) },
      { id: "win-dining-w", wallId: "w-west", kind: "window", offset: r2(y2 + 0.2), width: r2(Math.min(1.8, h - y2 - 0.6)) },
      { id: "win-kitchen-e", wallId: "w-east", kind: "window", offset: r2(y2 + 0.3), width: r2(Math.min(1.5, h - y2 - 0.7)) },
      { id: "pass-living-foyer", wallId: "w-spine", kind: "passage", offset: 0.7, width: r2(Math.min(1.7, y1 - 1.0)) },
      { id: "pass-dining-kitchen", wallId: "w-spine", kind: "passage", offset: r2(y2 + 0.2), width: r2(Math.min(2.0, h - y2 - 0.6)) },
      { id: "door-tb", wallId: "w-tb-w", kind: "door", offset: 0.45, width: 0.75, swing: "out-left" },
      { id: "pass-stairs", wallId: "w-tb-s", kind: "passage", offset: 0.14, width: stairW },
    ],
    rooms: [
      { id: "r-living", name: "SALA / LIVING", x: 0.2, y: 0.2, width: r2(midX - 0.26), height: r2(y2 - 0.4) },
      { id: "r-dining", name: "DINING AREA", x: 0.2, y: r2(y2 - 0.2), width: r2(midX - 0.26), height: r2(h - y2) },
      { id: "r-foyer", name: "FOYER / ENTRY", x: r2(midX + 0.06), y: 0.2, width: r2(w - midX - 0.26), height: r2(y1 - 0.26) },
      { id: "r-tb1", name: "T&B 1 (CR)", x: r2(tbWestX + 0.06), y: r2(y1 + 0.06), width: r2(w - tbWestX - 0.26), height: r2(f1TbTopY - y1 - 0.12) },
      { id: "r-kitchen", name: "KITCHEN", x: r2(midX + 0.06), y: r2(y2 + 0.06), width: r2(w - midX - 0.26), height: r2(h - y2 - 0.26) },
    ],
    fixtures: [
      { id: "fx-sofa", kind: "sofa", x: 0.55, y: 1.2, width: r2(Math.min(2.1, midX - 1.0)), height: 0.88 },
      { id: "fx-dining", kind: "dining", x: 0.9, y: r2(y2 + 0.65), width: r2(Math.min(1.8, midX - 1.3)), height: 0.95 },
      {
        id: "fx-stairs-1",
        kind: "stairs",
        layout: "u-shaped",
        direction: "up",
        x: stairX,
        y: stairY,
        width: stairW,
        height: stairH,
        label: "UP",
        underLabel: "STORAGE (UNDER)",
      },
      { id: "fx-k-counter", kind: "kitchen-counter", x: r2(w - 2.55), y: r2(h - 0.85), width: 2.25, height: 0.6 },
      { id: "fx-k-sink", kind: "sink", x: r2(w - 2.35), y: r2(h - 0.78), width: 0.65, height: 0.45 },
      { id: "fx-k-stove", kind: "stove", x: r2(w - 1.25), y: r2(h - 0.78), width: 0.65, height: 0.45 },
      { id: "fx-tb-toilet", kind: "toilet", x: r2(w - 0.8), y: r2(y1 + 0.25), width: 0.48, height: 0.65 },
      { id: "fx-tb-sink", kind: "sink", x: r2(w - 0.85), y: r2(f1TbTopY - 0.6), width: 0.5, height: 0.4 },
    ],
  };

  const upperFloors: FloorLevel[] = [];
  const masterN = r2((y1 + y2) / 2);
  const cr2SouthY = r2(Math.max(y2 + 0.25, h - 2.4));

  for (let idx = 1; idx < numFloors; idx++) {
    const p = `f${idx + 1}-`;
    const isTop = idx === numFloors - 1;
    const stairDir = isTop && spec.stairDirectionTop === "up" ? "up" : "down";
    const crWestX = r2(Math.max(stairX + stairW + 0.15, w - 2.1));
    const upperRooms: Room[] =
      idx === 1
        ? [
            { id: `${p}r-master`, name: "MASTER BEDROOM", x: 0.2, y: 0.2, width: r2(midX - 0.26), height: r2(masterN - 0.26) },
            { id: `${p}r-br2`, name: "BEDROOM 2", x: 0.2, y: r2(masterN + 0.06), width: r2(midX - 0.26), height: r2(h - masterN - 0.26) },
            { id: `${p}r-br3`, name: "BEDROOM 3", x: r2(midX + 0.06), y: 0.2, width: r2(w - midX - 0.26), height: r2(y1 - 0.26) },
            { id: `${p}r-hall`, name: "FAMILY HALL", x: r2(midX + 0.06), y: r2(y1 + 0.06), width: r2(w - midX - 0.26), height: r2(cr2SouthY - y1 - 0.12) },
            { id: `${p}r-cr2`, name: "COMMON CR", x: r2(crWestX + 0.06), y: r2(cr2SouthY + 0.06), width: r2(w - crWestX - 0.26), height: r2(h - cr2SouthY - 0.26) },
          ]
        : [
            { id: `${p}r-master`, name: "GUEST BEDROOM", x: 0.2, y: 0.2, width: r2(midX - 0.26), height: r2(masterN - 0.26) },
            { id: `${p}r-br2`, name: "STUDY / HOME OFFICE", x: 0.2, y: r2(masterN + 0.06), width: r2(midX - 0.26), height: r2(h - masterN - 0.26) },
            { id: `${p}r-br3`, name: "FAMILY LOUNGE", x: r2(midX + 0.06), y: 0.2, width: r2(w - midX - 0.26), height: r2(y1 - 0.26) },
            { id: `${p}r-hall`, name: "UPPER HALL", x: r2(midX + 0.06), y: r2(y1 + 0.06), width: r2(w - midX - 0.26), height: r2(cr2SouthY - y1 - 0.12) },
            { id: `${p}r-cr2`, name: "COMMON CR 2", x: r2(crWestX + 0.06), y: r2(cr2SouthY + 0.06), width: r2(w - crWestX - 0.26), height: r2(h - cr2SouthY - 0.26) },
          ];
    const thirdFx: Fixture =
      idx === 1
        ? { id: `${p}fx-bed-3`, kind: "bed", x: r2(w - 2.0), y: 0.45, width: 1.55, height: 1.8 }
        : { id: `${p}fx-lounge-sofa`, kind: "sofa", x: r2(w - 2.2), y: 0.5, width: 1.8, height: 0.85 };
    const br2Fx: Fixture =
      idx === 1
        ? { id: `${p}fx-bed-2`, kind: "bed", x: 0.6, y: r2(h - 2.35), width: r2(Math.min(1.6, midX - 1.2)), height: 1.85 }
        : { id: `${p}fx-study-desk`, kind: "desk", x: 0.65, y: r2(h - 1.65), width: 1.6, height: 0.75 };

    upperFloors.push({
      id: `floor-${idx + 1}`,
      levelName:
        idx === 1
          ? "SECOND FLOOR PLAN (3 BEDROOMS)"
          : "THIRD FLOOR PLAN (GUEST & STUDY)",
      elevation: idx * 3.0,
      title: idx === 1 ? "Second Floor" : `Floor ${idx + 1}`,
      unit: "m",
      width: w,
      height: h,
      grid,
      columns,
      beams,
      ...(spec.includeSlabs ? { slabs: buildSlabs(grid, p) } : {}),
      walls: [
        ...exteriorWalls(p, w, h),
        { id: `${p}w-spine`, x1: midX, y1: 0.2, x2: midX, y2: r2(h - 0.2), thickness: 0.12, kind: "interior" },
        { id: `${p}w-master-n`, x1: 0.2, y1: masterN, x2: r2(midX - 0.06), y2: masterN, thickness: 0.12, kind: "interior" },
        { id: `${p}w-br3-n`, x1: r2(midX + 0.06), y1: y1, x2: r2(w - 0.2), y2: y1, thickness: 0.12, kind: "interior" },
        { id: `${p}w-cr2-s`, x1: r2(crWestX - 0.06), y1: cr2SouthY, x2: r2(w - 0.2), y2: cr2SouthY, thickness: 0.12, kind: "interior" },
        { id: `${p}w-cr2-w`, x1: crWestX, y1: r2(cr2SouthY + 0.06), x2: crWestX, y2: r2(h - 0.2), thickness: 0.12, kind: "interior" },
      ],
      openings: [
        { id: `${p}win-m-s`, wallId: `${p}w-south`, kind: "window", offset: 0.9, width: r2(Math.min(1.8, midX - 1.3)) },
        { id: `${p}win-b3-s`, wallId: `${p}w-south`, kind: "window", offset: r2(midX + 0.8), width: r2(Math.min(1.8, w - midX - 1.3)) },
        { id: `${p}win-b2-n`, wallId: `${p}w-north`, kind: "window", offset: 0.9, width: r2(Math.min(1.8, midX - 1.3)) },
        { id: `${p}win-cr-n`, wallId: `${p}w-north`, kind: "window", offset: r2(crWestX + 0.35), width: 0.85 },
        { id: `${p}win-m-w`, wallId: `${p}w-west`, kind: "window", offset: 0.7, width: r2(Math.min(1.6, y1 - 1.15)) },
        { id: `${p}win-b2-w`, wallId: `${p}w-west`, kind: "window", offset: r2(y2 + 0.1), width: r2(Math.min(1.6, h - y2 - 0.6)) },
        { id: `${p}win-b3-e`, wallId: `${p}w-east`, kind: "window", offset: 0.7, width: r2(Math.min(1.5, y1 - 1.1)) },
        { id: `${p}door-master`, wallId: `${p}w-spine`, kind: "door", offset: r2(masterN - 1.15), width: 0.85, swing: "in-left" },
        { id: `${p}door-br2`, wallId: `${p}w-spine`, kind: "door", offset: r2(masterN - 0.05), width: 0.85, swing: "in-right" },
        { id: `${p}door-br3`, wallId: `${p}w-br3-n`, kind: "door", offset: r2(w - midX - 1.9), width: 0.85, swing: "in-left" },
        { id: `${p}door-cr2`, wallId: `${p}w-cr2-s`, kind: "door", offset: 0.25, width: 0.75, swing: "in-left" },
      ],
      rooms: upperRooms,
      fixtures: [
        { id: `${p}fx-bed-m`, kind: "bed", x: 0.6, y: 0.55, width: r2(Math.min(1.8, midX - 1.2)), height: 1.95 },
        br2Fx,
        thirdFx,
        {
          id: `${p}fx-stairs`,
          kind: "stairs",
          layout: "u-shaped",
          direction: stairDir,
          x: stairX,
          y: stairY,
          width: stairW,
          height: stairH,
          label: stairDir === "up" ? "UP" : "DN",
        },
        { id: `${p}fx-cr-toilet`, kind: "toilet", x: r2(w - 0.8), y: r2(h - 1.05), width: 0.48, height: 0.65 },
        { id: `${p}fx-cr-shower`, kind: "shower", x: r2(crWestX + 0.15), y: r2(h - 1.15), width: 0.85, height: 0.85 },
      ],
    });
  }

  return [groundFloor, ...upperFloors];
}

function buildMultiStoreyOffice(w: number, h: number, spec: ArchitecturalSpec): FloorLevel[] {
  const baseFloors = buildMultiStoreyResidential(w, h, spec);
  const f0 = baseFloors[0];
  const f0Mid = f0.grid?.xAxes[1].pos ?? r2(w * 0.5);
  const f0Y1 = f0.grid?.yAxes[1].pos ?? r2(h * 0.33);
  const f0Y2 = f0.grid?.yAxes[2].pos ?? r2(h * 0.67);

  const groundOffice: FloorLevel = {
    ...f0,
    levelName: "GROUND FLOOR PLAN (LOBBY & OPEN WORKSPACE)",
    title: "Ground Floor Office",
    rooms: [
      { id: "r-open", name: "OPEN WORKSPACE", x: 0.2, y: 0.2, width: r2(f0Mid - 0.26), height: r2(f0Y2 - 0.4) },
      { id: "r-pantry", name: "LOUNGE / PANTRY", x: 0.2, y: r2(f0Y2 - 0.2), width: r2(f0Mid - 0.26), height: r2(h - f0Y2) },
      { id: "r-lobby", name: "LOBBY / RECEPTION", x: r2(f0Mid + 0.06), y: 0.2, width: r2(w - f0Mid - 0.26), height: r2(f0Y1 - 0.26) },
      f0.rooms[3] ? { ...f0.rooms[3], name: "RESTROOM 1" } : f0.rooms[3],
      { id: "r-meet-gf", name: "COLLABORATION HUB", x: r2(f0Mid + 0.06), y: r2(f0Y2 + 0.06), width: r2(w - f0Mid - 0.26), height: r2(h - f0Y2 - 0.26) },
    ].filter(Boolean) as Room[],
    fixtures: [
      { id: "fx-desk-gf1", kind: "desk", x: 0.6, y: 1.75, width: r2(Math.min(1.8, f0Mid - 1.2)), height: 0.75 },
      { id: "fx-sofa-gf", kind: "sofa", x: 0.6, y: r2(f0Y2 + 0.8), width: r2(Math.min(2.0, f0Mid - 1.2)), height: 0.85 },
      ...(f0.fixtures ?? []).filter((fx) => fx.kind === "stairs" || fx.id.startsWith("fx-tb-")),
      { id: "fx-pantry-c", kind: "kitchen-counter", x: r2(w - 2.55), y: r2(h - 0.85), width: 2.25, height: 0.6 },
      { id: "fx-pantry-s", kind: "sink", x: r2(w - 2.2), y: r2(h - 0.78), width: 0.65, height: 0.45 },
      { id: "fx-hub-table", kind: "dining", x: r2(f0Mid + 0.9), y: r2(f0Y2 + 0.7), width: r2(Math.min(1.8, w - f0Mid - 3.6)), height: 0.9 },
    ],
  };

  const upperOffices = baseFloors.slice(1).map((fl, idx) => {
    const isTop = idx === baseFloors.length - 2;
    const stairDir = isTop && spec.stairDirectionTop === "up" ? "up" : "down";
    const levelNames = [
      "SECOND FLOOR PLAN (OFFICES & CONFERENCE)",
      "THIRD FLOOR PLAN (EXECUTIVE SUITE & BOARDROOM)",
    ];
    const roomNameMaps = [
      ["PRIVATE OFFICE 1", "CONFERENCE ROOM", "PRIVATE OFFICE 2", "OFFICE HALL", "RESTROOM 2"],
      ["EXECUTIVE SUITE", "BOARDROOM", "BREAKOUT LOUNGE", "EXECUTIVE HALL", "RESTROOM 3"],
    ];
    const names = roomNameMaps[Math.min(idx, roomNameMaps.length - 1)];
    const crRoom = fl.rooms[4];
    const stairFx = fl.fixtures?.find((f) => f.kind === "stairs");

    const confW = r2(Math.min(2.0, (fl.rooms[1]?.width ?? 3.5) - 1.2));
    const confX = r2(0.55);
    const confY = r2((fl.rooms[1]?.y ?? 5.0) + 0.75);

    const upperFixtures: Fixture[] = [
      { id: `${fl.id}-desk-1`, kind: "desk", x: 0.65, y: 1.2, width: 1.7, height: 0.75 },
      { id: `${fl.id}-conf-tbl`, kind: "dining", x: confX, y: confY, width: confW, height: 0.95 },
      idx === 0
        ? { id: `${fl.id}-desk-2`, kind: "desk", x: r2(w - 2.2), y: 1.0, width: 1.6, height: 0.75 }
        : { id: `${fl.id}-sofa-brk`, kind: "sofa", x: r2(w - 2.3), y: 0.55, width: 1.8, height: 0.85 },
      ...(stairFx
        ? [{ ...stairFx, direction: stairDir as "up" | "down", label: stairDir === "up" ? "UP" : "DN" }]
        : []),
      { id: `${fl.id}-wc-toilet`, kind: "toilet", x: r2(w - 0.8), y: r2(h - 1.05), width: 0.48, height: 0.65 },
      { id: `${fl.id}-wc-sink`, kind: "sink", x: r2((crRoom?.x ?? w - 1.9) + 0.25), y: r2(h - 0.8), width: 0.55, height: 0.45 },
    ];

    return {
      ...fl,
      levelName: levelNames[Math.min(idx, levelNames.length - 1)],
      title: `Floor ${idx + 2}`,
      rooms: fl.rooms.map((r, rIdx) => ({ ...r, name: names[rIdx] ?? r.name })),
      fixtures: upperFixtures,
    };
  });

  return [groundOffice, ...upperOffices];
}

export function summarizeBuildingDesignPlan(
  spec: ArchitecturalSpec,
  building: BuildingPlan,
  summaryText?: string
): BuildingDesignPlan {
  const totalAreaSqm = r2(
    building.floors.reduce((sum, fl) => sum + fl.width * fl.height, 0)
  );
  const f0 = building.floors[0];
  const colsCount = f0?.columns?.length ?? 0;
  const beamsCount = f0?.beams?.length ?? 0;

  const floors: FloorPlanSummary[] = building.floors.map((fl, idx) => {
    const doorsCount = fl.openings.filter((o) => o.kind === "door").length;
    const windowsCount = fl.openings.filter((o) => o.kind === "window").length;
    const fixtures = fl.fixtures ?? [];
    const stairs = fixtures.filter((f) => f.kind === "stairs");
    const furniture = Array.from(
      new Set(
        fixtures
          .filter((f) => !["stairs", "toilet", "sink", "shower"].includes(f.kind))
          .map((f) => f.kind)
      )
    );
    const plumbing = Array.from(
      new Set(
        fixtures
          .filter((f) => ["toilet", "sink", "shower"].includes(f.kind))
          .map((f) => f.kind)
      )
    );
    const stairDir = stairs[0]?.direction === "down" ? "DN" : "UP";
    const stairNote =
      stairs.length > 0
        ? `U-shaped ${stairDir}${stairs[0]?.underLabel ? ` + ${stairs[0].underLabel}` : ""}`
        : undefined;

    return {
      floorNumber: idx + 1,
      levelName: fl.levelName,
      elevation: fl.elevation,
      rooms: fl.rooms.map((r) => r.name),
      doorsCount,
      windowsCount,
      furniture,
      plumbing,
      hasStairs: stairs.length > 0,
      ...(stairNote ? { stairNote } : {}),
    };
  });

  return {
    title: building.title,
    summary:
      summaryText?.trim() ||
      `Planned a ${building.floors.length}-storey ${spec.style} building (${f0.width}m × ${f0.height}m, ${totalAreaSqm} m²) ready for review before drafting CAD geometry.`,
    spec: {
      ...spec,
      title: building.title,
      width: f0.width,
      height: f0.height,
      floors: building.floors.length,
    },
    totalAreaSqm,
    structuralNote: `${colsCount} wall-aligned RC columns · ${beamsCount} tie beams per floor${spec.includeSlabs ? " · structural floor slabs" : ""}`,
    floors,
  };
}

export function generateParametricBuilding(
  rawSpec: Partial<ArchitecturalSpec>
): BuildingPlan {
  const style: ArchitecturalSpec["style"] =
    rawSpec.style === "office" || rawSpec.style === "studio"
      ? rawSpec.style
      : "residential";
  const floorsCount = Math.round(clamp(rawSpec.floors ?? 1, 1, 3));
  const minW = floorsCount >= 2 ? 8 : 7;
  const minH = floorsCount >= 2 ? 8.5 : 6;

  const spec: ArchitecturalSpec = {
    title: rawSpec.title,
    width: clamp(r2(rawSpec.width ?? (style === "studio" ? 8 : style === "office" ? 12 : 11)), minW, 20),
    height: clamp(r2(rawSpec.height ?? (style === "studio" ? 6 : floorsCount >= 2 ? 9 : 8)), minH, 16),
    floors: floorsCount,
    style,
    bedrooms: Math.round(clamp(rawSpec.bedrooms ?? (style === "studio" ? 1 : 2), 0, 4)),
    bathrooms: rawSpec.bathrooms,
    hasStudy: rawSpec.hasStudy,
    hasBalcony: rawSpec.hasBalcony,
    includeSlabs: rawSpec.includeSlabs,
    stairDirectionTop: rawSpec.stairDirectionTop ?? "down",
    roomRenames: rawSpec.roomRenames,
  };

  let floors: FloorLevel[];
  let defaultTitle: string;
  if (spec.style === "office") {
    floors =
      spec.floors >= 2
        ? buildMultiStoreyOffice(spec.width, spec.height, spec)
        : [buildOfficeFloor(spec.width, spec.height, spec)];
    defaultTitle =
      spec.floors >= 2
        ? `${spec.floors}-Storey Office Building`
        : "Studio Office Plan";
  } else if (spec.style === "studio" || spec.bedrooms === 0) {
    floors = [buildStudioFloor(spec.width, spec.height, spec)];
    defaultTitle = "Compact Studio Plan";
  } else if (spec.floors >= 2) {
    floors = buildMultiStoreyResidential(spec.width, spec.height, spec);
    defaultTitle = "Proposed Multi-Storey Residence";
  } else {
    floors = [buildSingleStoreyResidential(spec.width, spec.height, spec)];
    defaultTitle = `${spec.bedrooms}-Bedroom Residence`;
  }

  if (spec.roomRenames && Object.keys(spec.roomRenames).length > 0) {
    const renameEntries = Object.entries(spec.roomRenames);
    floors = floors.map((fl) => ({
      ...fl,
      rooms: fl.rooms.map((r) => {
        for (const [from, to] of renameEntries) {
          if (r.name.toLowerCase().includes(from.toLowerCase()) && to.trim()) {
            return { ...r, name: to.trim().toUpperCase() };
          }
        }
        return r;
      }),
    }));
  }

  const title = spec.title?.trim() || defaultTitle;
  return {
    title,
    subtitle: `${spec.width.toFixed(1)}m × ${spec.height.toFixed(1)}m · ${floors.length} Floor${floors.length > 1 ? "s" : ""}`,
    unit: "m",
    floors,
  };
}
