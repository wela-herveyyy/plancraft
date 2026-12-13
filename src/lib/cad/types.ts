export type CadLayerName =
  | "A-WALL"
  | "A-WALL-HATCH"
  | "A-DOOR"
  | "A-WIND"
  | "A-STAIR"
  | "A-PLMB"
  | "A-FURN"
  | "A-ANNO"
  | "A-DIM"
  | "S-COLS"
  | "S-BEAM"
  | "S-SLAB"
  | "S-GRID"
  | "0"
  | (string & {});

export interface CadLayer {
  name: CadLayerName;
  color: string;
  visible: boolean;
}

export const DEFAULT_LAYERS: CadLayer[] = [
  { name: "A-WALL", color: "#e2e8f0", visible: true },
  { name: "A-WALL-HATCH", color: "#64748b", visible: true },
  { name: "A-DOOR", color: "#4ade80", visible: true },
  { name: "A-WIND", color: "#38bdf8", visible: true },
  { name: "A-STAIR", color: "#facc15", visible: true },
  { name: "A-PLMB", color: "#22d3ee", visible: true },
  { name: "A-FURN", color: "#94a3b8", visible: true },
  { name: "A-ANNO", color: "#fde047", visible: true },
  { name: "A-DIM", color: "#f59e0b", visible: true },
  { name: "S-COLS", color: "#f87171", visible: true },
  { name: "S-BEAM", color: "#e879f9", visible: true },
  { name: "S-SLAB", color: "#818cf8", visible: true },
  { name: "S-GRID", color: "#eab308", visible: true },
  { name: "0", color: "#cbd5e1", visible: true },
];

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
  | "fridge"
  | "toilet"
  | "shower"
  | "tub"
  | "wardrobe"
  | "stairs";

interface CadEntityBase {
  handle: string;
  layer: CadLayerName;
  color?: string;
  meta?: Record<string, string | number | boolean>;
}

export interface WallEntity extends CadEntityBase {
  type: "wall";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
  kind: "exterior" | "interior";
}

export interface OpeningEntity extends CadEntityBase {
  type: "opening";
  wallHandle: string;
  kind: OpeningKind;
  offset: number;
  width: number;
  swing?: DoorSwing;
}

export interface RoomEntity extends CadEntityBase {
  type: "room";
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ColumnEntity extends CadEntityBase {
  type: "column";
  x: number;
  y: number;
  width: number;
  depth: number;
  label?: string;
}

export interface BeamEntity extends CadEntityBase {
  type: "beam";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  label?: string;
}

export interface SlabEntity extends CadEntityBase {
  type: "slab";
  x: number;
  y: number;
  width: number;
  height: number;
  thicknessMm?: number;
  label?: string;
}

export interface FixtureEntity extends CadEntityBase {
  type: "fixture";
  kind: FixtureKind;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  label?: string;
  layout?: "straight" | "u-shape" | "l-shape";
  direction?: "up" | "down";
  underLabel?: string;
}

export interface GridAxisEntity extends CadEntityBase {
  type: "grid";
  orientation: "x" | "y";
  pos: number;
  label: string;
}

export interface LineEntity extends CadEntityBase {
  type: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dashed?: boolean;
}

export interface PolylineEntity extends CadEntityBase {
  type: "polyline";
  points: [number, number][];
  closed?: boolean;
  dashed?: boolean;
}

export interface RectEntity extends CadEntityBase {
  type: "rect";
  x: number;
  y: number;
  width: number;
  height: number;
  dashed?: boolean;
  fill?: string;
}

export interface CircleEntity extends CadEntityBase {
  type: "circle";
  cx: number;
  cy: number;
  r: number;
  dashed?: boolean;
}

export interface ArcEntity extends CadEntityBase {
  type: "arc";
  cx: number;
  cy: number;
  r: number;
  startAngle: number; // degrees, CCW from +X
  endAngle: number;
  dashed?: boolean;
}

export interface TextEntity extends CadEntityBase {
  type: "text";
  x: number;
  y: number;
  text: string;
  size?: number;
  align?: "left" | "center" | "right";
}

export interface HatchEntity extends CadEntityBase {
  type: "hatch";
  x: number;
  y: number;
  width: number;
  height: number;
  pattern?: "ansi31" | "cross" | "dots";
  spacing?: number;
}

export interface DimEntity extends CadEntityBase {
  type: "dim";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  offset?: number;
  label?: string;
}

export type CadEntity =
  | WallEntity
  | OpeningEntity
  | RoomEntity
  | ColumnEntity
  | BeamEntity
  | SlabEntity
  | FixtureEntity
  | GridAxisEntity
  | LineEntity
  | PolylineEntity
  | RectEntity
  | CircleEntity
  | ArcEntity
  | TextEntity
  | HatchEntity
  | DimEntity;

export interface CadFloor {
  id: string;
  levelName: string;
  elevation: number;
  width: number;
  height: number;
  entities: CadEntity[];
}

export interface CadDocument {
  title: string;
  unit: "m";
  layers: CadLayer[];
  floors: CadFloor[];
  activeFloorId: string;
  nextHandleSeq: number;
}

export interface StairAnchor {
  floorId: string;
  levelName: string;
  handle: string;
  x: number;
  y: number;
  width: number;
  height: number;
  layout?: string;
  direction?: string;
}

export interface WetZoneAnchor {
  floorId: string;
  levelName: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpatialAnchors {
  footprint: { width: number; height: number } | null;
  gridX: { label: string; pos: number }[];
  gridY: { label: string; pos: number }[];
  columnPoints: { x: number; y: number; label?: string }[];
  stairs: StairAnchor[];
  wetZones: WetZoneAnchor[];
  floorSummaries: {
    id: string;
    levelName: string;
    elevation: number;
    width: number;
    height: number;
    rooms: string[];
    entityCount: number;
  }[];
}

export interface ProjectMemory {
  summary: string;
  notes: string[];
  anchors: SpatialAnchors;
  updatedAt: number;
}

export interface FloorPlanProposal {
  floorNumber: number;
  levelName: string;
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
  floors: FloorPlanProposal[];
}

export interface CadCommandInput {
  cmd: string;
  floorId?: string;
  params?: Record<string, unknown>;
}

export interface CadCommandResult {
  ok: boolean;
  cmd: string;
  message: string;
  handles?: string[];
  floorId?: string;
}

export interface GeometryIssue {
  severity: "warning" | "info";
  floorId: string;
  handles: string[];
  message: string;
}
