import type {
  Beam,
  BuildingPlan,
  Column,
  FloorLevel,
  Floorplan,
  GridSystem,
} from "./schema";

export function buildGridColumnsAndBeams(grid: GridSystem, colSize = 0.3): {
  columns: Column[];
  beams: Beam[];
} {
  const columns: Column[] = [];
  const beams: Beam[] = [];

  for (const y of grid.yAxes) {
    for (const x of grid.xAxes) {
      columns.push({
        id: `col-${x.label}${y.label}`,
        x: x.pos,
        y: y.pos,
        width: colSize,
        depth: colSize,
      });
    }
  }

  const xMin = Math.min(...grid.xAxes.map((a) => a.pos));
  const xMax = Math.max(...grid.xAxes.map((a) => a.pos));
  const yMin = Math.min(...grid.yAxes.map((a) => a.pos));
  const yMax = Math.max(...grid.yAxes.map((a) => a.pos));

  for (const y of grid.yAxes) {
    beams.push({
      id: `beam-h-${y.label}`,
      x1: xMin,
      y1: y.pos,
      x2: xMax,
      y2: y.pos,
      width: 0.2,
    });
  }

  for (const x of grid.xAxes) {
    beams.push({
      id: `beam-v-${x.label}`,
      x1: x.pos,
      y1: yMin,
      x2: x.pos,
      y2: yMax,
      width: 0.2,
    });
  }

  return { columns, beams };
}

const GRID_2BR: GridSystem = {
  xAxes: [
    { label: "A", pos: 0.1 },
    { label: "B", pos: 4.66 },
    { label: "C", pos: 6.58 },
    { label: "D", pos: 10.9 },
  ],
  yAxes: [
    { label: "1", pos: 0.1 },
    { label: "2", pos: 4.06 },
    { label: "3", pos: 5.26 },
    { label: "4", pos: 7.9 },
  ],
};
const STRUCT_2BR = buildGridColumnsAndBeams(GRID_2BR, 0.3);

export const PRESET_2BR_APARTMENT: Floorplan = {
  title: "Oakridge 2-Bed Loft",
  unit: "m",
  width: 11.0,
  height: 8.0,
  grid: GRID_2BR,
  columns: STRUCT_2BR.columns,
  beams: STRUCT_2BR.beams,
  walls: [
    { id: "w-south", x1: 0.0, y1: 0.1, x2: 11.0, y2: 0.1, thickness: 0.2, kind: "exterior" },
    { id: "w-north", x1: 0.0, y1: 7.9, x2: 11.0, y2: 7.9, thickness: 0.2, kind: "exterior" },
    { id: "w-west", x1: 0.1, y1: 0.2, x2: 0.1, y2: 7.8, thickness: 0.2, kind: "exterior" },
    { id: "w-east", x1: 10.9, y1: 0.2, x2: 10.9, y2: 7.8, thickness: 0.2, kind: "exterior" },
    { id: "w-hall-west", x1: 4.66, y1: 0.2, x2: 4.66, y2: 7.8, thickness: 0.12, kind: "interior" },
    { id: "w-hall-east", x1: 6.58, y1: 0.2, x2: 6.58, y2: 7.8, thickness: 0.12, kind: "interior" },
    { id: "w-kitchen", x1: 0.2, y1: 5.26, x2: 4.6, y2: 5.26, thickness: 0.12, kind: "interior" },
    { id: "w-bath", x1: 4.72, y1: 5.26, x2: 6.52, y2: 5.26, thickness: 0.12, kind: "interior" },
    { id: "w-bed-div", x1: 6.64, y1: 4.06, x2: 10.8, y2: 4.06, thickness: 0.12, kind: "interior" },
  ],
  openings: [
    { id: "win-living-s", wallId: "w-south", kind: "window", offset: 1.2, width: 2.2 },
    { id: "door-entry", wallId: "w-south", kind: "door", offset: 5.15, width: 0.95, swing: "in-left" },
    { id: "win-bed1-s", wallId: "w-south", kind: "window", offset: 7.7, width: 2.0 },
    { id: "win-kitchen-n", wallId: "w-north", kind: "window", offset: 1.4, width: 1.8 },
    { id: "win-bath-n", wallId: "w-north", kind: "window", offset: 5.22, width: 0.8 },
    { id: "win-bed2-n", wallId: "w-north", kind: "window", offset: 7.7, width: 2.0 },
    { id: "win-living-w", wallId: "w-west", kind: "window", offset: 1.4, width: 2.2 },
    { id: "win-bed1-e", wallId: "w-east", kind: "window", offset: 1.1, width: 1.6 },
    { id: "win-bed2-e", wallId: "w-east", kind: "window", offset: 5.4, width: 1.5 },
    { id: "pass-living", wallId: "w-hall-west", kind: "passage", offset: 1.6, width: 1.4 },
    { id: "pass-kitchen", wallId: "w-kitchen", kind: "passage", offset: 2.4, width: 1.8 },
    { id: "door-bath", wallId: "w-bath", kind: "door", offset: 0.28, width: 0.75, swing: "in-left" },
    { id: "door-bed1", wallId: "w-hall-east", kind: "door", offset: 2.8, width: 0.85, swing: "out-right" },
    { id: "door-bed2", wallId: "w-hall-east", kind: "door", offset: 4.05, width: 0.85, swing: "out-left" },
  ],
  rooms: [
    { id: "r-living", name: "LIVING / DINING", x: 0.2, y: 0.2, width: 4.4, height: 5.0, notes: "Open-concept south-facing living room with dining zone." },
    { id: "r-kitchen", name: "KITCHEN", x: 0.2, y: 5.32, width: 4.4, height: 2.48, notes: "Galley prep wall with 4-burner stove and sink." },
    { id: "r-hall", name: "HALLWAY", x: 4.72, y: 0.2, width: 1.8, height: 5.0, notes: "Central entry spine connecting living & bedrooms." },
    { id: "r-bath", name: "BATHROOM", x: 4.72, y: 5.32, width: 1.8, height: 2.48, notes: "Walk-in shower, WC, and vanity basin." },
    { id: "r-bed1", name: "BEDROOM 1", x: 6.64, y: 0.2, width: 4.16, height: 3.8, notes: "Primary bedroom with dual-aspect glazing." },
    { id: "r-bed2", name: "BEDROOM 2", x: 6.64, y: 4.12, width: 4.16, height: 3.68, notes: "Second bedroom or flexible home office suite." },
  ],
  fixtures: [
    { id: "fx-sofa", kind: "sofa", x: 0.45, y: 0.55, width: 2.1, height: 0.9 },
    { id: "fx-dining", kind: "dining", x: 1.15, y: 3.35, width: 1.8, height: 1.0 },
    { id: "fx-k-counter", kind: "kitchen-counter", x: 0.25, y: 7.15, width: 3.8, height: 0.6 },
    { id: "fx-k-sink", kind: "sink", x: 1.75, y: 7.22, width: 0.75, height: 0.46 },
    { id: "fx-k-stove", kind: "stove", x: 2.95, y: 7.22, width: 0.7, height: 0.46 },
    { id: "fx-bath-shower", kind: "shower", x: 5.55, y: 6.8, width: 0.92, height: 0.92 },
    { id: "fx-bath-toilet", kind: "toilet", x: 4.82, y: 7.05, width: 0.48, height: 0.68 },
    { id: "fx-bath-sink", kind: "sink", x: 4.8, y: 6.25, width: 0.55, height: 0.42 },
    { id: "fx-bed1", kind: "bed", x: 8.45, y: 0.45, width: 1.8, height: 2.0 },
    { id: "fx-bed2", kind: "bed", x: 8.45, y: 5.55, width: 1.8, height: 2.0 },
  ],
};

const GRID_STUDIO: GridSystem = {
  xAxes: [
    { label: "A", pos: 0.1 },
    { label: "B", pos: 4.56 },
    { label: "C", pos: 7.9 },
  ],
  yAxes: [
    { label: "1", pos: 0.1 },
    { label: "2", pos: 3.56 },
    { label: "3", pos: 5.9 },
  ],
};
const STRUCT_STUDIO = buildGridColumnsAndBeams(GRID_STUDIO, 0.28);

export const PRESET_1BR_STUDIO: Floorplan = {
  title: "Compact 1-Bed Studio",
  unit: "m",
  width: 8.0,
  height: 6.0,
  grid: GRID_STUDIO,
  columns: STRUCT_STUDIO.columns,
  beams: STRUCT_STUDIO.beams,
  walls: [
    { id: "w-south", x1: 0.0, y1: 0.1, x2: 8.0, y2: 0.1, thickness: 0.2, kind: "exterior" },
    { id: "w-north", x1: 0.0, y1: 5.9, x2: 8.0, y2: 5.9, thickness: 0.2, kind: "exterior" },
    { id: "w-west", x1: 0.1, y1: 0.2, x2: 0.1, y2: 5.8, thickness: 0.2, kind: "exterior" },
    { id: "w-east", x1: 7.9, y1: 0.2, x2: 7.9, y2: 5.8, thickness: 0.2, kind: "exterior" },
    { id: "w-bed", x1: 4.56, y1: 0.2, x2: 4.56, y2: 5.8, thickness: 0.12, kind: "interior" },
    { id: "w-bath", x1: 4.62, y1: 3.56, x2: 7.8, y2: 3.56, thickness: 0.12, kind: "interior" },
  ],
  openings: [
    { id: "door-entry", wallId: "w-south", kind: "door", offset: 0.8, width: 0.9, swing: "in-left" },
    { id: "win-living-s", wallId: "w-south", kind: "window", offset: 2.3, width: 1.8 },
    { id: "win-bed-s", wallId: "w-south", kind: "window", offset: 5.4, width: 1.6 },
    { id: "win-kitchen-n", wallId: "w-north", kind: "window", offset: 1.2, width: 2.0 },
    { id: "win-bath-n", wallId: "w-north", kind: "window", offset: 5.6, width: 1.0 },
    { id: "win-living-w", wallId: "w-west", kind: "window", offset: 0.8, width: 2.0 },
    { id: "door-bed", wallId: "w-bed", kind: "door", offset: 2.1, width: 0.85, swing: "out-left" },
    { id: "door-bath", wallId: "w-bath", kind: "door", offset: 0.4, width: 0.75, swing: "in-left" },
  ],
  rooms: [
    { id: "r-living", name: "LIVING & KITCHEN", x: 0.2, y: 0.2, width: 4.3, height: 5.6, notes: "Combined studio living and open kitchen." },
    { id: "r-bed", name: "BEDROOM", x: 4.62, y: 0.2, width: 3.18, height: 3.3, notes: "Private sleeping zone with south window." },
    { id: "r-bath", name: "BATHROOM", x: 4.62, y: 3.62, width: 3.18, height: 2.18, notes: "Full bath with corner shower." },
  ],
  fixtures: [
    { id: "fx-k-counter", kind: "kitchen-counter", x: 0.3, y: 5.15, width: 3.4, height: 0.6 },
    { id: "fx-k-sink", kind: "sink", x: 1.4, y: 5.22, width: 0.7, height: 0.44 },
    { id: "fx-k-stove", kind: "stove", x: 2.5, y: 5.22, width: 0.65, height: 0.44 },
    { id: "fx-sofa", kind: "sofa", x: 0.5, y: 1.9, width: 1.9, height: 0.85 },
    { id: "fx-bed", kind: "bed", x: 5.85, y: 0.45, width: 1.7, height: 1.95 },
    { id: "fx-shower", kind: "shower", x: 6.85, y: 4.85, width: 0.9, height: 0.9 },
    { id: "fx-toilet", kind: "toilet", x: 6.1, y: 5.05, width: 0.48, height: 0.65 },
  ],
};

const GRID_OFFICE: GridSystem = {
  xAxes: [
    { label: "A", pos: 0.1 },
    { label: "B", pos: 2.74 },
    { label: "C", pos: 7.26 },
    { label: "D", pos: 11.9 },
  ],
  yAxes: [
    { label: "1", pos: 0.1 },
    { label: "2", pos: 4.16 },
    { label: "3", pos: 5.46 },
    { label: "4", pos: 7.9 },
  ],
};
const RAW_STRUCT_OFFICE = buildGridColumnsAndBeams(GRID_OFFICE, 0.3);
// Omit col-B2 so no column floats inside the open workspace
const STRUCT_OFFICE = {
  columns: RAW_STRUCT_OFFICE.columns.filter((c) => c.id !== "col-B2"),
  beams: RAW_STRUCT_OFFICE.beams,
};

export const PRESET_SMALL_OFFICE: Floorplan = {
  title: "Small Studio Office",
  unit: "m",
  width: 12.0,
  height: 8.0,
  grid: GRID_OFFICE,
  columns: STRUCT_OFFICE.columns,
  beams: STRUCT_OFFICE.beams,
  walls: [
    { id: "w-south", x1: 0.0, y1: 0.1, x2: 12.0, y2: 0.1, thickness: 0.2, kind: "exterior" },
    { id: "w-north", x1: 0.0, y1: 7.9, x2: 12.0, y2: 7.9, thickness: 0.2, kind: "exterior" },
    { id: "w-west", x1: 0.1, y1: 0.2, x2: 0.1, y2: 7.8, thickness: 0.2, kind: "exterior" },
    { id: "w-east", x1: 11.9, y1: 0.2, x2: 11.9, y2: 7.8, thickness: 0.2, kind: "exterior" },
    { id: "w-zone", x1: 7.26, y1: 0.2, x2: 7.26, y2: 7.8, thickness: 0.12, kind: "interior" },
    { id: "w-conf", x1: 7.32, y1: 4.16, x2: 11.8, y2: 4.16, thickness: 0.12, kind: "interior" },
    { id: "w-wc", x1: 0.2, y1: 5.46, x2: 2.8, y2: 5.46, thickness: 0.12, kind: "interior" },
    { id: "w-wc-east", x1: 2.74, y1: 5.52, x2: 2.74, y2: 7.8, thickness: 0.12, kind: "interior" },
  ],
  openings: [
    { id: "door-main", wallId: "w-south", kind: "door", offset: 1.0, width: 1.0, swing: "in-left" },
    { id: "win-open-s", wallId: "w-south", kind: "window", offset: 3.0, width: 3.4 },
    { id: "win-office-s", wallId: "w-south", kind: "window", offset: 8.2, width: 2.6 },
    { id: "win-open-n", wallId: "w-north", kind: "window", offset: 3.6, width: 2.8 },
    { id: "win-conf-n", wallId: "w-north", kind: "window", offset: 8.2, width: 2.6 },
    { id: "win-open-w", wallId: "w-west", kind: "window", offset: 1.0, width: 2.4 },
    { id: "win-conf-e", wallId: "w-east", kind: "window", offset: 5.5, width: 1.8 },
    { id: "door-office", wallId: "w-zone", kind: "door", offset: 2.4, width: 0.9, swing: "out-right" },
    { id: "door-conf", wallId: "w-zone", kind: "door", offset: 4.2, width: 0.85, swing: "out-left" },
    { id: "door-wc", wallId: "w-wc-east", kind: "door", offset: 0.6, width: 0.8, swing: "in-left" },
  ],
  rooms: [
    { id: "r-open", name: "OPEN WORKSPACE", x: 0.2, y: 0.2, width: 7.0, height: 5.2, notes: "Collaborative open-plan studio desks." },
    { id: "r-wc", name: "RESTROOM", x: 0.2, y: 5.52, width: 2.48, height: 2.28 },
    { id: "r-break", name: "LOUNGE / PANTRY", x: 2.8, y: 5.52, width: 4.4, height: 2.28 },
    { id: "r-office", name: "PRIVATE OFFICE", x: 7.32, y: 0.2, width: 4.48, height: 3.9 },
    { id: "r-conf", name: "CONFERENCE ROOM", x: 7.32, y: 4.22, width: 4.48, height: 3.58 },
  ],
  fixtures: [
    { id: "fx-desk-1", kind: "desk", x: 0.7, y: 3.2, width: 1.6, height: 0.75 },
    { id: "fx-desk-2", kind: "desk", x: 3.2, y: 3.2, width: 1.6, height: 0.75 },
    { id: "fx-desk-3", kind: "desk", x: 3.2, y: 1.2, width: 1.6, height: 0.75 },
    { id: "fx-pantry", kind: "kitchen-counter", x: 3.4, y: 7.15, width: 3.2, height: 0.6 },
    { id: "fx-wc-toilet", kind: "toilet", x: 0.4, y: 7.05, width: 0.48, height: 0.65 },
    { id: "fx-wc-sink", kind: "sink", x: 1.2, y: 7.25, width: 0.55, height: 0.42 },
    { id: "fx-exec-desk", kind: "desk", x: 9.2, y: 1.4, width: 1.8, height: 0.85 },
    { id: "fx-conf-table", kind: "dining", x: 8.3, y: 5.4, width: 2.6, height: 1.2 },
  ],
};

// Two-Storey Residential Building (8.0m x 9.0m per floor = 144.0 m2 total)
const GRID_2STOREY: GridSystem = {
  xAxes: [
    { label: "A", pos: 0.1 },
    { label: "B", pos: 4.0 },
    { label: "C", pos: 7.9 },
  ],
  yAxes: [
    { label: "1", pos: 0.1 },
    { label: "2", pos: 3.0 },
    { label: "3", pos: 6.0 },
    { label: "4", pos: 8.9 },
  ],
};
const STRUCT_2STOREY = buildGridColumnsAndBeams(GRID_2STOREY, 0.3);

const FLOOR_1_HOUSE: FloorLevel = {
  id: "floor-1",
  levelName: "FIRST FLOOR PLAN (GROUND FLOOR)",
  elevation: 0,
  title: "Ground Floor",
  unit: "m",
  width: 8.0,
  height: 9.0,
  grid: GRID_2STOREY,
  columns: STRUCT_2STOREY.columns,
  beams: STRUCT_2STOREY.beams,
  walls: [
    { id: "w-south", x1: 0.0, y1: 0.1, x2: 8.0, y2: 0.1, thickness: 0.2, kind: "exterior" },
    { id: "w-north", x1: 0.0, y1: 8.9, x2: 8.0, y2: 8.9, thickness: 0.2, kind: "exterior" },
    { id: "w-west", x1: 0.1, y1: 0.2, x2: 0.1, y2: 8.8, thickness: 0.2, kind: "exterior" },
    { id: "w-east", x1: 7.9, y1: 0.2, x2: 7.9, y2: 8.8, thickness: 0.2, kind: "exterior" },
    { id: "w-spine", x1: 4.0, y1: 0.2, x2: 4.0, y2: 8.8, thickness: 0.12, kind: "interior" },
    { id: "w-kitchen-s", x1: 4.06, y1: 6.0, x2: 7.8, y2: 6.0, thickness: 0.12, kind: "interior" },
    { id: "w-tb-n", x1: 5.8, y1: 5.0, x2: 7.8, y2: 5.0, thickness: 0.12, kind: "interior" },
    { id: "w-tb-w", x1: 5.86, y1: 3.0, x2: 5.86, y2: 4.94, thickness: 0.12, kind: "interior" },
    { id: "w-tb-s", x1: 4.06, y1: 3.0, x2: 7.8, y2: 3.0, thickness: 0.12, kind: "interior" },
  ],
  openings: [
    { id: "door-main", wallId: "w-south", kind: "door", offset: 1.6, width: 1.0, swing: "in-left" },
    { id: "win-foyer-s", wallId: "w-south", kind: "window", offset: 5.2, width: 1.8 },
    { id: "win-dining-n", wallId: "w-north", kind: "window", offset: 1.1, width: 1.8 },
    { id: "door-service", wallId: "w-north", kind: "door", offset: 4.5, width: 0.8, swing: "out-left" },
    { id: "win-living-w", wallId: "w-west", kind: "window", offset: 0.8, width: 1.8 },
    { id: "win-dining-w", wallId: "w-west", kind: "window", offset: 6.2, width: 1.8 },
    { id: "win-kitchen-e", wallId: "w-east", kind: "window", offset: 6.5, width: 1.5 },
    { id: "pass-living-foyer", wallId: "w-spine", kind: "passage", offset: 0.8, width: 1.8 },
    { id: "pass-dining-kitchen", wallId: "w-spine", kind: "passage", offset: 6.2, width: 2.2 },
    { id: "door-tb", wallId: "w-tb-w", kind: "door", offset: 0.5, width: 0.75, swing: "out-left" },
    { id: "pass-stairs", wallId: "w-tb-s", kind: "passage", offset: 0.1, width: 1.6 },
  ],
  rooms: [
    { id: "r-living", name: "SALA / LIVING", x: 0.2, y: 0.2, width: 3.74, height: 5.6 },
    { id: "r-dining", name: "DINING AREA", x: 0.2, y: 5.8, width: 3.74, height: 3.0 },
    { id: "r-foyer", name: "FOYER / ENTRY", x: 4.06, y: 0.2, width: 3.74, height: 2.74 },
    { id: "r-tb1", name: "T&B 1 (CR)", x: 5.92, y: 3.06, width: 1.88, height: 1.88 },
    { id: "r-kitchen", name: "KITCHEN", x: 4.06, y: 6.06, width: 3.74, height: 2.74 },
  ],
  fixtures: [
    { id: "fx-sofa", kind: "sofa", x: 0.55, y: 1.4, width: 2.2, height: 0.9 },
    { id: "fx-dining", kind: "dining", x: 1.1, y: 6.8, width: 1.8, height: 1.0 },
    {
      id: "fx-stairs-1",
      kind: "stairs",
      layout: "u-shaped",
      direction: "up",
      x: 4.15,
      y: 3.15,
      width: 1.65,
      height: 2.75,
      label: "UP",
      underLabel: "STORAGE (UNDER)",
    },
    { id: "fx-k-counter", kind: "kitchen-counter", x: 5.45, y: 8.15, width: 2.3, height: 0.6 },
    { id: "fx-k-sink", kind: "sink", x: 5.65, y: 8.22, width: 0.68, height: 0.45 },
    { id: "fx-k-stove", kind: "stove", x: 6.75, y: 8.22, width: 0.7, height: 0.45 },
    { id: "fx-tb-toilet", kind: "toilet", x: 7.2, y: 3.25, width: 0.48, height: 0.65 },
    { id: "fx-tb-sink", kind: "sink", x: 7.15, y: 4.4, width: 0.5, height: 0.4 },
  ],
};

const FLOOR_2_HOUSE: FloorLevel = {
  id: "floor-2",
  levelName: "SECOND FLOOR PLAN (3 BEDROOMS)",
  elevation: 3.0,
  title: "Second Floor",
  unit: "m",
  width: 8.0,
  height: 9.0,
  grid: GRID_2STOREY,
  columns: STRUCT_2STOREY.columns,
  beams: STRUCT_2STOREY.beams,
  walls: [
    { id: "w2-south", x1: 0.0, y1: 0.1, x2: 8.0, y2: 0.1, thickness: 0.2, kind: "exterior" },
    { id: "w2-north", x1: 0.0, y1: 8.9, x2: 8.0, y2: 8.9, thickness: 0.2, kind: "exterior" },
    { id: "w2-west", x1: 0.1, y1: 0.2, x2: 0.1, y2: 8.8, thickness: 0.2, kind: "exterior" },
    { id: "w2-east", x1: 7.9, y1: 0.2, x2: 7.9, y2: 8.8, thickness: 0.2, kind: "exterior" },
    { id: "w2-spine", x1: 4.0, y1: 0.2, x2: 4.0, y2: 8.8, thickness: 0.12, kind: "interior" },
    { id: "w2-master-n", x1: 0.2, y1: 4.8, x2: 3.94, y2: 4.8, thickness: 0.12, kind: "interior" },
    { id: "w2-br3-n", x1: 4.06, y1: 3.2, x2: 7.8, y2: 3.2, thickness: 0.12, kind: "interior" },
    { id: "w2-cr2-s", x1: 5.9, y1: 6.5, x2: 7.8, y2: 6.5, thickness: 0.12, kind: "interior" },
    { id: "w2-cr2-w", x1: 5.96, y1: 6.56, x2: 5.96, y2: 8.8, thickness: 0.12, kind: "interior" },
  ],
  openings: [
    { id: "win2-master-s", wallId: "w2-south", kind: "window", offset: 1.0, width: 2.0 },
    { id: "win2-br3-s", wallId: "w2-south", kind: "window", offset: 5.0, width: 1.8 },
    { id: "win2-br2-n", wallId: "w2-north", kind: "window", offset: 1.1, width: 1.8 },
    { id: "win2-cr2-n", wallId: "w2-north", kind: "window", offset: 6.3, width: 0.9 },
    { id: "win2-master-w", wallId: "w2-west", kind: "window", offset: 0.8, width: 1.8 },
    { id: "win2-br2-w", wallId: "w2-west", kind: "window", offset: 6.1, width: 1.8 },
    { id: "win2-br3-e", wallId: "w2-east", kind: "window", offset: 0.9, width: 1.5 },
    { id: "door2-master", wallId: "w2-spine", kind: "door", offset: 3.6, width: 0.85, swing: "in-left" },
    { id: "door2-br2", wallId: "w2-spine", kind: "door", offset: 4.8, width: 0.85, swing: "in-right" },
    { id: "door2-br3", wallId: "w2-br3-n", kind: "door", offset: 1.8, width: 0.85, swing: "in-left" },
    { id: "door2-cr2", wallId: "w2-cr2-s", kind: "door", offset: 0.3, width: 0.75, swing: "in-left" },
  ],
  rooms: [
    { id: "r2-master", name: "MASTER BEDROOM", x: 0.2, y: 0.2, width: 3.74, height: 4.54 },
    { id: "r2-br2", name: "BEDROOM 2", x: 0.2, y: 4.86, width: 3.74, height: 3.94 },
    { id: "r2-br3", name: "BEDROOM 3", x: 4.06, y: 0.2, width: 3.74, height: 2.94 },
    { id: "r2-hall", name: "FAMILY HALL", x: 4.06, y: 3.26, width: 3.74, height: 3.18 },
    { id: "r2-cr2", name: "COMMON CR", x: 6.02, y: 6.56, width: 1.78, height: 2.24 },
  ],
  fixtures: [
    { id: "fx2-bed-m", kind: "bed", x: 0.65, y: 0.6, width: 1.8, height: 2.0 },
    { id: "fx2-bed-2", kind: "bed", x: 0.65, y: 6.55, width: 1.6, height: 1.9 },
    { id: "fx2-bed-3", kind: "bed", x: 5.85, y: 0.5, width: 1.6, height: 1.9 },
    {
      id: "fx2-stairs-2",
      kind: "stairs",
      layout: "u-shaped",
      direction: "down",
      x: 4.15,
      y: 3.4,
      width: 1.65,
      height: 2.75,
      label: "DN",
    },
    { id: "fx2-cr-toilet", kind: "toilet", x: 7.2, y: 7.9, width: 0.48, height: 0.65 },
    { id: "fx2-cr-shower", kind: "shower", x: 6.1, y: 7.75, width: 0.9, height: 0.9 },
  ],
};

export const PRESET_2BR_BUILDING: BuildingPlan = {
  title: "Oakridge 2-Bed Loft",
  subtitle: "2-Bedroom Apartment · Structural & Architectural Plan",
  unit: "m",
  floors: [
    {
      ...PRESET_2BR_APARTMENT,
      id: "floor-1",
      levelName: "FIRST FLOOR PLAN (GROUND FLOOR)",
      elevation: 0,
    },
  ],
};

export const PRESET_2STOREY_BUILDING: BuildingPlan = {
  title: "Proposed Two-Storey House",
  subtitle: "Complete Architectural & Structural Plans",
  unit: "m",
  floors: [FLOOR_1_HOUSE, FLOOR_2_HOUSE],
};

export const PRESET_1BR_BUILDING: BuildingPlan = {
  title: "Compact 1-Bed Studio",
  unit: "m",
  floors: [
    {
      ...PRESET_1BR_STUDIO,
      id: "floor-1",
      levelName: "FIRST FLOOR PLAN (STUDIO)",
      elevation: 0,
    },
  ],
};

export const PRESET_OFFICE_BUILDING: BuildingPlan = {
  title: "Small Studio Office",
  unit: "m",
  floors: [
    {
      ...PRESET_SMALL_OFFICE,
      id: "floor-1",
      levelName: "OFFICE FLOOR PLAN",
      elevation: 0,
    },
  ],
};

export const BUILDING_PRESETS = [
  { id: "2br", label: "Oakridge 2-Bed Loft", plan: PRESET_2BR_BUILDING },
  { id: "2storey", label: "2-Storey House", plan: PRESET_2STOREY_BUILDING },
  { id: "studio", label: "1-Bed Studio", plan: PRESET_1BR_BUILDING },
  { id: "office", label: "Small Office", plan: PRESET_OFFICE_BUILDING },
] as const;

export const PRESETS = [
  { id: "2br", label: "2-Bed Apartment", plan: PRESET_2BR_APARTMENT },
  { id: "studio", label: "1-Bed Studio", plan: PRESET_1BR_STUDIO },
  { id: "office", label: "Small Office", plan: PRESET_SMALL_OFFICE },
] as const;
