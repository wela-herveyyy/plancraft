import { describe, expect, it } from "bun:test";
import {
  checkFloorCollisions,
  sanitizeCollidingFixtures,
} from "./collisions";
import { exportBuildingToDxf, exportToDxf } from "./dxf";
import { compileBuildingPlan, compileFloorplan } from "./geometry";
import { applyLocalEdit } from "./local-editor";
import {
  BUILDING_PRESETS,
  PRESET_2BR_APARTMENT,
  PRESET_2BR_BUILDING,
  PRESET_2STOREY_BUILDING,
} from "./presets";
import {
  mergeFloorPatch,
  validateBuildingPlan,
  validateFloorplan,
} from "./schema";

describe("multi-floor BuildingPlan schema & preservation merge", () => {
  it("validates all building presets including the 2-storey house", () => {
    for (const preset of BUILDING_PRESETS) {
      const res = validateBuildingPlan(preset.plan);
      expect(res.ok).toBe(true);
    }
    expect(PRESET_2STOREY_BUILDING.floors.length).toBe(2);
  });

  it("preserves columns, beams, grid, and fixtures when omitted from a floor patch", () => {
    const baseFloor = PRESET_2BR_BUILDING.floors[0];
    const merged = mergeFloorPatch(
      baseFloor,
      { title: "Updated Title" },
      {
        appendFixtures: [
          { id: "fx-extra-desk", kind: "desk", x: 7.0, y: 6.0, width: 1.4, height: 0.7 },
        ],
      }
    );
    expect(merged.ok).toBe(true);
    if (merged.ok) {
      expect(merged.data.columns?.length).toBe(baseFloor.columns?.length);
      expect(merged.data.beams?.length).toBe(baseFloor.beams?.length);
      expect(merged.data.grid?.xAxes.length).toBe(baseFloor.grid?.xAxes.length);
      expect(merged.data.fixtures?.length).toBe((baseFloor.fixtures?.length ?? 0) + 1);
    }
  });

  it("clears columns and beams only when explicitly listed in clearFields", () => {
    const baseFloor = PRESET_2BR_BUILDING.floors[0];
    const cleared = mergeFloorPatch(baseFloor, {}, { clearFields: ["columns", "beams"] });
    expect(cleared.ok).toBe(true);
    if (cleared.ok) {
      expect(cleared.data.columns?.length).toBe(0);
      expect(cleared.data.beams?.length).toBe(0);
    }
  });

  it("rejects overlapping openings on the same wall", () => {
    const broken = structuredClone(PRESET_2BR_APARTMENT);
    broken.openings.push({
      id: "overlap-win",
      wallId: "w-south",
      kind: "window",
      offset: 1.3,
      width: 1.0,
    });
    expect(validateFloorplan(broken).ok).toBe(false);
  });
});

describe("side-by-side compiler & multi-floor DXF export", () => {
  it("compiles single and multi-floor buildings side-by-side with U-stairs, plumbing, and wall hatches", () => {
    const single = compileFloorplan(PRESET_2BR_APARTMENT);
    expect(single.columns.length).toBe(16);
    expect(single.wallHatches.length).toBeGreaterThan(0);

    const multi = compileBuildingPlan(PRESET_2STOREY_BUILDING);
    expect(multi.floors.length).toBe(2);
    expect(multi.floors[0].offsetX).toBe(0);
    expect(multi.floors[1].offsetX).toBeGreaterThan(multi.floors[0].compiled.width);
    expect(multi.totalAreaSqm).toBeCloseTo(144, 1);

    const stair1 = multi.floors[0].compiled.fixtures.find((f) => f.kind === "stairs");
    expect(stair1?.layer).toBe("A-STAIR");
    expect(stair1?.labels.some((l) => l.text === "UP")).toBe(true);
    expect(stair1?.labels.some((l) => l.text === "STORAGE")).toBe(true);
    expect(stair1?.labels.some((l) => l.text === "(UNDER)")).toBe(true);

    const stair2 = multi.floors[1].compiled.fixtures.find((f) => f.kind === "stairs");
    expect(stair2?.layer).toBe("A-STAIR");
    expect(stair2?.labels.some((l) => l.text === "DN")).toBe(true);

    const plumbing = multi.floors[0].compiled.fixtures.filter((f) => f.layer === "A-PLMB");
    expect(plumbing.length).toBeGreaterThanOrEqual(2);
  });

  it("exports valid multi-floor ASCII DXF with A-STAIR, A-PLMB, and A-WALL-HATCH layers", () => {
    const dxf = exportBuildingToDxf(PRESET_2STOREY_BUILDING);
    expect(dxf).toContain("TOTAL FLOOR AREA: 144.0 m2 (2 FLOORS)");
    expect(dxf).toContain("FIRST FLOOR PLAN (GROUND FLOOR)");
    expect(dxf).toContain("SECOND FLOOR PLAN (3 BEDROOMS)");
    expect(dxf).toContain("A-STAIR");
    expect(dxf).toContain("A-PLMB");
    expect(dxf).toContain("A-WALL-HATCH");
    expect(dxf).toContain("STORAGE");
    expect(dxf).toContain("(UNDER)");
    expect(dxf).toContain("S-COLS");
    expect(dxf).toContain("S-BEAM");
    expect(dxf).toContain("S-GRID-BUB");
    expect(dxf).toContain("A-FURN");
    expect(dxf.trimEnd().endsWith("EOF")).toBe(true);
    expect(exportToDxf(PRESET_2BR_APARTMENT).trimEnd().endsWith("EOF")).toBe(true);
  });
});

describe("local fallback editor", () => {
  it("builds a full BuildingPlan from a blank project (null)", () => {
    const built = applyLocalEdit(
      "Design a proposed two-storey 8m x 9m house",
      null
    );
    expect(built.building.floors.length).toBe(2);
    expect(validateBuildingPlan(built.building).ok).toBe(true);
  });

  it("appends a second floor without erasing floor 1", () => {
    const res = applyLocalEdit("can you make another floor? with 3 br", PRESET_2BR_BUILDING);
    expect(res.building.floors.length).toBe(2);
    expect(res.building.floors[0]).toEqual(PRESET_2BR_BUILDING.floors[0]);
    expect(res.building.floors[1].rooms.length).toBeGreaterThanOrEqual(4);
    expect(validateBuildingPlan(res.building).ok).toBe(true);
  });
});

describe("spatial commonsense & collision checks", () => {
  it("confirms all built-in presets have zero wall, door, column, or fixture collisions", () => {
    for (const preset of BUILDING_PRESETS) {
      for (const floor of preset.plan.floors) {
        expect(checkFloorCollisions(floor)).toEqual([]);
      }
    }
  });

  it("detects wall penetration, door swing blocking, and overlapping furniture while allowing sink on counter", () => {
    const floor = structuredClone(PRESET_2BR_BUILDING.floors[0]);
    floor.fixtures = [
      ...(floor.fixtures ?? []),
      // Penetrates hallway vertical partition at x=4.66
      { id: "bad-wall", kind: "desk", x: 4.3, y: 1.0, width: 1.0, height: 0.6 },
      // Blocks main entry door swing (x: 5.15..6.10, y: 0.20..1.15)
      { id: "bad-door", kind: "sofa", x: 5.2, y: 0.4, width: 0.8, height: 0.6 },
      // Overlaps existing bed fx-bed1 (8.45..10.25, 0.45..2.45)
      { id: "bad-overlap", kind: "desk", x: 8.6, y: 0.6, width: 1.0, height: 0.8 },
    ];

    const violations = checkFloorCollisions(floor);
    expect(violations.some((v) => v.fixtureId === "bad-wall")).toBe(true);
    expect(violations.some((v) => v.fixtureId === "bad-door")).toBe(true);
    expect(violations.some((v) => v.fixtureId === "bad-overlap")).toBe(true);
    // Existing sink/stove on kitchen counter must remain allowed
    expect(violations.some((v) => v.fixtureId === "fx-k-sink")).toBe(false);

    const sanitized = sanitizeCollidingFixtures(floor);
    expect(sanitized.removed.length).toBe(3);
    expect(checkFloorCollisions(sanitized.floor)).toEqual([]);
  });
});
