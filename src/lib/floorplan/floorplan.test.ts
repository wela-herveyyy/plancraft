import { describe, expect, it } from "bun:test";
import {
  checkBuildingBuildability,
  checkFloorBuildability,
  checkFloorCollisions,
  sanitizeCollidingFixtures,
  snapStructureToWalls,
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
import {
  createBlankProject,
  loadProjectStore,
  saveProjectStore,
} from "../projects";
import {
  describeDraftStreamProgress,
  getChatJob,
  parseChatRequestBody,
  runFloorplanGeneration,
  startChatJob,
} from "../chat-jobs";
import {
  generateParametricBuilding,
  parseSpecFromPrompt,
} from "./parametric";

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

  it("accepts AI buildings whose floors (and building) omit title/levelName", () => {
    const { title: _t, levelName: _l, ...floor } = structuredClone(PRESET_2BR_BUILDING.floors[0]);
    const res = validateBuildingPlan({ floors: [floor] });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.title).toBe("Custom Floorplan");
      expect(res.data.floors[0].title).toBe("Floor 1");
    }
  });

  it("validates, merges, compiles, and exports structural slabs on S-SLAB", () => {
    const baseFloor = PRESET_2BR_BUILDING.floors[0];
    const merged = mergeFloorPatch(baseFloor, {}, {
      appendSlabs: [{ id: "slab-1", x: 0.1, y: 0.1, width: 4.56, height: 3.96, thicknessMm: 120, label: "S-1" }],
    });
    expect(merged.ok).toBe(true);
    if (merged.ok) {
      const compiled = compileFloorplan(merged.data);
      expect(compiled.slabs.length).toBe(1);
      expect(compiled.slabs[0].label).toBe("S-1 (120mm)");
      const dxf = exportToDxf(merged.data);
      expect(dxf).toContain("S-SLAB");
      expect(dxf).toContain("S-1 (120mm)");

      const cleared = mergeFloorPatch(merged.data, {}, { clearFields: ["slabs"] });
      expect(cleared.ok).toBe(true);
      if (cleared.ok) expect(cleared.data.slabs?.length ?? 0).toBe(0);
    }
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
    for (const fl of res.building.floors) {
      expect(checkFloorBuildability(fl)).toEqual([]);
    }
  });
});

describe("spatial commonsense & buildability checks", () => {
  it("confirms all built-in presets have zero wall, door, column, stair, or circulation violations", () => {
    for (const preset of BUILDING_PRESETS) {
      expect(checkBuildingBuildability(preset.plan)).toEqual([]);
      for (const floor of preset.plan.floors) {
        expect(checkFloorBuildability(floor)).toEqual([]);
      }
    }
  });

  it("detects floating columns, columns inside door openings, steep straight stairs, dining chair collisions, and duplicate rooms", () => {
    const floor = structuredClone(PRESET_2BR_BUILDING.floors[0]);
    floor.columns = [
      ...(floor.columns ?? []),
      // Floating column inset 0.50m off walls
      { id: "col-float", x: 2.0, y: 2.0, width: 0.3, depth: 0.3 },
      // Column placed in the middle of entry door opening (x=5.15..6.10, y=0.1)
      { id: "col-door", x: 5.6, y: 0.1, width: 0.3, depth: 0.3 },
    ];
    floor.rooms.push({
      id: "r-dup",
      name: "BEDROOM 1",
      x: 1.0,
      y: 1.0,
      width: 2.0,
      height: 2.0,
    });
    floor.fixtures = [
      ...(floor.fixtures ?? []),
      // Straight stair too steep (< 3.5m run)
      { id: "bad-stair", kind: "stairs", layout: "straight", x: 3.0, y: 1.8, width: 1.0, height: 2.2 },
      // Dining table at y=4.35 with height=0.80 -> top chairs reach y=5.55 across kitchen wall y=5.26
      { id: "bad-chair-wall", kind: "dining", x: 0.5, y: 4.35, width: 1.4, height: 0.8 },
    ];

    const violations = checkFloorBuildability(floor);
    expect(violations.some((v) => v.fixtureId === "col-float")).toBe(true);
    expect(violations.some((v) => v.fixtureId === "col-door")).toBe(true);
    expect(violations.some((v) => v.fixtureId === "r-dup")).toBe(true);
    expect(violations.some((v) => v.fixtureId === "bad-stair")).toBe(true);
    expect(violations.some((v) => v.fixtureId === "bad-chair-wall")).toBe(true);
  });

  it("detects wall penetration, door swing blocking, and overlapping furniture while allowing sink on counter", () => {
    const floor = structuredClone(PRESET_2BR_BUILDING.floors[0]);
    floor.fixtures = [
      ...(floor.fixtures ?? []),
      { id: "bad-wall", kind: "desk", x: 4.3, y: 1.0, width: 1.0, height: 0.6 },
      { id: "bad-door", kind: "sofa", x: 5.2, y: 0.4, width: 0.8, height: 0.6 },
      { id: "bad-overlap", kind: "desk", x: 8.6, y: 0.6, width: 1.0, height: 0.8 },
    ];

    const violations = checkFloorCollisions(floor);
    expect(violations.some((v) => v.fixtureId === "bad-wall")).toBe(true);
    expect(violations.some((v) => v.fixtureId === "bad-door")).toBe(true);
    expect(violations.some((v) => v.fixtureId === "bad-overlap")).toBe(true);
    expect(violations.some((v) => v.fixtureId === "fx-k-sink")).toBe(false);

    const sanitized = sanitizeCollidingFixtures(floor);
    expect(sanitized.removed.length).toBe(3);
    expect(checkFloorCollisions(sanitized.floor)).toEqual([]);
  });

  it("snaps inset perimeter grid/columns/beams to wall centerlines, removes door-opening columns, and preserves clean presets", () => {
    for (const preset of BUILDING_PRESETS) {
      for (const fl of preset.plan.floors) {
        const snapped = snapStructureToWalls(fl);
        expect(snapped.columns?.length).toBe(fl.columns?.length);
        expect(checkFloorBuildability(snapped)).toEqual([]);
      }
    }

    const base = PRESET_2BR_BUILDING.floors[0];
    const buggyFloor = {
      ...base,
      grid: {
        xAxes: [
          { label: "A", pos: 0.5 },
          { label: "B", pos: 4.66 },
          { label: "C", pos: 6.58 },
          { label: "D", pos: 10.5 },
        ],
        yAxes: [
          { label: "1", pos: 0.5 },
          { label: "2", pos: 4.06 },
          { label: "3", pos: 5.26 },
          { label: "4", pos: 7.5 },
        ],
      },
      columns: [
        { id: "col-sw", x: 0.5, y: 0.5, width: 0.3, depth: 0.3 },
        { id: "col-ne", x: 10.5, y: 7.5, width: 0.3, depth: 0.3 },
        { id: "col-int", x: 4.66, y: 5.26, width: 0.3, depth: 0.3 },
        { id: "col-in-entry-door", x: 5.6, y: 0.5, width: 0.3, depth: 0.3 },
      ],
      beams: [
        { id: "beam-s", x1: 0.5, y1: 0.5, x2: 10.5, y2: 0.5, width: 0.2 },
        { id: "beam-w", x1: 0.5, y1: 0.5, x2: 0.5, y2: 7.5, width: 0.2 },
      ],
    };

    expect(checkFloorBuildability(buggyFloor).length).toBeGreaterThan(0);

    const snapped = snapStructureToWalls(buggyFloor);
    expect(snapped.grid?.xAxes.map((a) => a.pos)).toEqual([0.1, 4.66, 6.58, 10.9]);
    expect(snapped.grid?.yAxes.map((a) => a.pos)).toEqual([0.1, 4.06, 5.26, 7.9]);
    expect(snapped.columns?.map((c) => c.id)).toEqual(["col-sw", "col-ne", "col-int"]);
    expect(snapped.columns?.find((c) => c.id === "col-sw")).toMatchObject({ x: 0.1, y: 0.1 });
    expect(snapped.columns?.find((c) => c.id === "col-ne")).toMatchObject({ x: 10.9, y: 7.9 });
    expect(snapped.beams?.[0]).toMatchObject({ x1: 0.1, y1: 0.1, x2: 10.9, y2: 0.1 });
    expect(snapped.beams?.[1]).toMatchObject({ x1: 0.1, y1: 0.1, x2: 0.1, y2: 7.9 });
    expect(checkFloorBuildability(snapped)).toEqual([]);
  });

  it("flags a bathroom door opening into a kitchen and a fake 1-door hallway", () => {
    const violations = checkFloorBuildability({
      title: "Fake Hallway Layout",
      unit: "m",
      width: 11.0,
      height: 8.0,
      walls: [
        { id: "w-s", x1: 0, y1: 0.1, x2: 11, y2: 0.1, thickness: 0.2, kind: "exterior" },
        { id: "w-n", x1: 0, y1: 7.9, x2: 11, y2: 7.9, thickness: 0.2, kind: "exterior" },
        { id: "w-w", x1: 0.1, y1: 0.2, x2: 0.1, y2: 7.8, thickness: 0.2, kind: "exterior" },
        { id: "w-e", x1: 10.9, y1: 0.2, x2: 10.9, y2: 7.8, thickness: 0.2, kind: "exterior" },
        { id: "w-mid-h", x1: 0.2, y1: 4.3, x2: 10.8, y2: 4.3, thickness: 0.12, kind: "interior" },
        { id: "w-mid-v", x1: 6.2, y1: 0.2, x2: 6.2, y2: 7.8, thickness: 0.12, kind: "interior" },
        { id: "w-bath-s", x1: 6.26, y1: 2.9, x2: 8.4, y2: 2.9, thickness: 0.12, kind: "interior" },
        { id: "w-bath-e", x1: 8.4, y1: 2.9, x2: 8.4, y2: 4.24, thickness: 0.12, kind: "interior" },
      ],
      openings: [
        { id: "door-entry", wallId: "w-s", kind: "door", offset: 4.5, width: 0.9, swing: "in-left" },
        { id: "door-bed1", wallId: "w-mid-h", kind: "door", offset: 2.5, width: 0.85, swing: "in-left" },
        { id: "door-bed2", wallId: "w-mid-h", kind: "door", offset: 8.6, width: 0.85, swing: "in-left" },
        { id: "door-bath", wallId: "w-bath-s", kind: "door", offset: 0.6, width: 0.75, swing: "out-left" },
      ],
      rooms: [
        { id: "r-living", name: "LIVING / DINING", x: 0.2, y: 0.2, width: 5.9, height: 4.0 },
        { id: "r-bed1", name: "BEDROOM 1", x: 0.2, y: 4.36, width: 5.9, height: 3.44 },
        { id: "r-bed2", name: "BEDROOM 2", x: 6.26, y: 4.36, width: 4.54, height: 3.44 },
        { id: "r-bath", name: "BATHROOM", x: 6.26, y: 2.96, width: 2.08, height: 1.3 },
        { id: "r-hall", name: "HALLWAY", x: 8.46, y: 2.96, width: 2.34, height: 1.3 },
        { id: "r-kitchen", name: "KITCHEN", x: 6.26, y: 0.2, width: 4.54, height: 2.64 },
      ],
      fixtures: [],
    });

    const reasons = violations.map((v) => v.reason);
    expect(reasons.some((r) => /bathroom directly to a kitchen/i.test(r))).toBe(true);
    expect(reasons.some((r) => /only serves 1 door\(s\)/i.test(r))).toBe(true);
  });
});

describe("project store persistence & quota fallback", () => {
  it("restores the saved activeProjectId and survives localStorage quota errors", () => {
    const g = globalThis as { window?: unknown };
    const prevWindow = g.window;
    const backing = new Map<string, string>();
    let throwOnce = false;

    g.window = {
      localStorage: {
        getItem(k: string) {
          return backing.get(k) ?? null;
        },
        setItem(k: string, v: string) {
          if (throwOnce) {
            throwOnce = false;
            throw new Error("QuotaExceededError");
          }
          backing.set(k, v);
        },
      },
    };

    try {
      const p1 = {
        ...createBlankProject("First Plan"),
        building: PRESET_2BR_BUILDING,
        dxfCached: "DUMMY-DXF",
        messages: [
          {
            id: "m1",
            role: "user" as const,
            text: "Build 2BR",
            snapshot: PRESET_2BR_BUILDING,
          },
        ],
      };
      const p2 = createBlankProject("Second Plan");

      saveProjectStore({ activeProjectId: p2.id, projects: [p1, p2] });
      const loaded1 = loadProjectStore();
      expect(loaded1.activeProjectId).toBe(p2.id);
      expect(loaded1.projects.map((p) => p.id)).toEqual([p1.id, p2.id]);

      // Simulate QuotaExceededError on first write; fallback strips heavy payloads and still persists
      throwOnce = true;
      saveProjectStore({ activeProjectId: p1.id, projects: [p1, p2] });
      const loaded2 = loadProjectStore();
      expect(loaded2.activeProjectId).toBe(p1.id);
      expect(loaded2.projects[0].messages[0].text).toBe("Build 2BR");
      expect(loaded2.projects[0].messages[0].snapshot).toBeUndefined();
    } finally {
      if (prevWindow === undefined) {
        delete g.window;
      } else {
        g.window = prevWindow;
      }
    }
  });
});

describe("resilient dimensions & server background chat jobs", () => {
  it("accepts string dimensions and infers omitted width/height from walls and rooms", () => {
    const withStrings = validateBuildingPlan({
      title: "String Dims",
      unit: "m",
      floors: [
        {
          id: "f1",
          width: "11m",
          height: "8",
          walls: [
            { id: "w-s", x1: 0, y1: 0.1, x2: 11, y2: 0.1, thickness: 0.2, kind: "exterior" },
          ],
          openings: [],
          rooms: [{ id: "r1", name: "LIVING", x: 0.2, y: 0.2, width: 5, height: 4 }],
        },
      ],
    });
    expect(withStrings.ok).toBe(true);
    if (withStrings.ok) {
      expect(withStrings.data.floors[0].width).toBe(11);
      expect(withStrings.data.floors[0].height).toBe(8);
    }

    const inferred = validateFloorplan({
      title: "Inferred Floor",
      walls: [
        { id: "w-s", x1: 0, y1: 0.1, x2: 11, y2: 0.1, thickness: 0.2, kind: "exterior" },
        { id: "w-e", x1: 10.9, y1: 0.2, x2: 10.9, y2: 7.8, thickness: 0.2, kind: "exterior" },
        { id: "w-n", x1: 0, y1: 7.9, x2: 11, y2: 7.9, thickness: 0.2, kind: "exterior" },
      ],
      openings: [],
      rooms: [{ id: "r1", name: "LIVING", x: 0.2, y: 0.2, width: 10.6, height: 7.6 }],
    });
    expect(inferred.ok).toBe(true);
    if (inferred.ok) {
      expect(inferred.data.width).toBe(11);
      expect(inferred.data.height).toBe(8);
    }
  });

  it("runs server background chat job and reports progress steps + result", async () => {
    const prevKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const job = startChatJob({
        message: "Design an 11m x 8m 2-bedroom apartment",
        building: null,
        activeFloorId: "floor-1",
      });
      expect(job.id.startsWith("job-")).toBe(true);
      expect(job.steps.length).toBe(5);

      let latest = getChatJob(job.id);
      for (let i = 0; i < 20 && latest?.status === "running"; i++) {
        await new Promise((r) => setTimeout(r, 15));
        latest = getChatJob(job.id);
      }

      expect(latest?.status).toBe("done");
      expect(latest?.steps.every((s) => s.status === "done")).toBe(true);
      expect(latest?.result?.building?.floors.length).toBeGreaterThanOrEqual(1);
    } finally {
      if (prevKey !== undefined) {
        process.env.OPENAI_API_KEY = prevKey;
      }
    }
  });

  it("flags missing multi-storey stairs, wrong upper stair direction, upper-floor doors without balcony, un-walled wet/bed rooms, and preserves stairs during sanitization", () => {
    const fl1 = structuredClone(PRESET_2STOREY_BUILDING.floors[0]);
    const fl2 = structuredClone(PRESET_2STOREY_BUILDING.floors[1]);

    // Ground floor: lose stairs and open T&B west wall to dining
    fl1.fixtures = (fl1.fixtures ?? []).filter((f) => f.kind !== "stairs");
    fl1.walls = fl1.walls.filter((w) => w.id !== "w-tb-w");

    // Second floor: move stair out of alignment + point UP, add exterior door without balcony, remove bedroom wall
    fl2.fixtures = (fl2.fixtures ?? []).map((f) =>
      f.kind === "stairs"
        ? { ...f, x: 0.5, y: 5.5, direction: "up" as const, label: "UP" }
        : f
    );
    fl2.openings.push({
      id: "door-thin-air",
      wallId: "w2-south",
      kind: "door",
      offset: 3.1,
      width: 0.9,
      swing: "in-left",
    });
    fl2.walls = fl2.walls.filter((w) => w.id !== "w2-br3-n");

    const reasons = checkBuildingBuildability({
      title: "Broken 2-Storey",
      unit: "m",
      floors: [fl1, fl2],
    }).map((v) => v.reason);

    expect(reasons.some((r) => /missing a stairs fixture/i.test(r))).toBe(true);
    expect(reasons.some((r) => /direction "down"/i.test(r))).toBe(true);
    expect(reasons.some((r) => /opens to thin air without a balcony/i.test(r))).toBe(true);
    expect(reasons.some((r) => /"T&B 1 \(CR\)" is missing an enclosing wall/i.test(r))).toBe(true);
    expect(reasons.some((r) => /"BEDROOM 3" is missing an enclosing wall/i.test(r))).toBe(true);

    // sanitizeCollidingFixtures must never silently strip stair fixtures
    const floorWithCollidingStair = structuredClone(PRESET_2STOREY_BUILDING.floors[0]);
    floorWithCollidingStair.fixtures = [
      ...(floorWithCollidingStair.fixtures ?? []).filter((f) => f.kind !== "stairs"),
      { id: "kept-stair", kind: "stairs", layout: "straight", x: 0.2, y: 0.2, width: 1.0, height: 2.0 },
    ];
    const sanitized = sanitizeCollidingFixtures(floorWithCollidingStair);
    expect(sanitized.floor.fixtures?.some((f) => f.id === "kept-stair")).toBe(true);
  });

  it("honors explicit customer overrides (open loft bedroom, roof stair, upper exterior fire escape door) while still catching unrequested defects", () => {
    const fl1 = structuredClone(PRESET_2STOREY_BUILDING.floors[0]);
    const fl2 = structuredClone(PRESET_2STOREY_BUILDING.floors[1]);

    // Requested custom features on floor 2: roof-access stair pointing UP, exterior fire escape door, open loft bedroom
    fl2.fixtures = (fl2.fixtures ?? []).map((f) =>
      f.kind === "stairs" ? { ...f, direction: "up" as const, label: "UP" } : f
    );
    fl2.openings.push({
      id: "door-fire-escape",
      wallId: "w2-east",
      kind: "door",
      offset: 3.5,
      width: 0.9,
      swing: "in-left",
    });
    fl2.walls = fl2.walls.filter((w) => w.id !== "w2-br3-n");

    const building = {
      title: "Custom Loft Residence",
      unit: "m" as const,
      floors: [fl1, fl2],
    };

    const customInstruction =
      "Design a 2-storey house with open-concept loft bedroom, stairs up to roof deck, and 2nd floor fire escape door";
    expect(checkBuildingBuildability(building, customInstruction)).toEqual([]);

    // Removing ground-floor stairs is NOT requested and must still be flagged
    fl1.fixtures = (fl1.fixtures ?? []).filter((f) => f.kind !== "stairs");
    const unrequestedReasons = checkBuildingBuildability(
      building,
      customInstruction
    ).map((v) => v.reason);
    expect(
      unrequestedReasons.some((r) => /missing a stairs fixture/i.test(r))
    ).toBe(true);
  });

  it("reports real-time reasoning and streaming JSON section progress details", () => {
    expect(describeDraftStreamProgress("", 1800, 0)).toContain(
      "Reasoning through spatial layout (1.8k chars)"
    );
    expect(describeDraftStreamProgress('{"walls":[', 1800, 0)).toContain(
      "Drafting exterior & interior walls"
    );
    expect(describeDraftStreamProgress('{"walls":[],"openings":[', 0, 0)).toContain(
      "Placing doors, windows & passages"
    );
    expect(describeDraftStreamProgress('{"walls":[],"openings":[],"rooms":[', 0, 0)).toContain(
      "Defining room zones & labels"
    );
    expect(describeDraftStreamProgress('{"rooms":[],"columns":[', 0, 0)).toContain(
      "Laying out RC columns, beams & grid"
    );
    expect(describeDraftStreamProgress('{"columns":[],"fixtures":[', 0, 1)).toContain(
      "Placing furniture, plumbing & stairs"
    );
    expect(describeDraftStreamProgress('{"columns":[],"fixtures":[', 0, 1)).toContain(
      "(attempt 2/3)"
    );
  });

  it("flags colliding door swings and disconnected floating wall stubs while keeping presets clean", () => {
    const violations = checkFloorBuildability({
      title: "Colliding Doors & Stub",
      unit: "m",
      width: 11.0,
      height: 8.0,
      walls: [
        { id: "ext-south", x1: 0.1, y1: 0.1, x2: 10.9, y2: 0.1, thickness: 0.2, kind: "exterior" },
        { id: "ext-north", x1: 0.1, y1: 7.9, x2: 10.9, y2: 7.9, thickness: 0.2, kind: "exterior" },
        { id: "ext-west", x1: 0.1, y1: 0.2, x2: 0.1, y2: 7.8, thickness: 0.2, kind: "exterior" },
        { id: "ext-east", x1: 10.9, y1: 0.2, x2: 10.9, y2: 7.8, thickness: 0.2, kind: "exterior" },
        { id: "part-hall-west", x1: 5.5, y1: 0.2, x2: 5.5, y2: 2.4, thickness: 0.12, kind: "interior" },
        { id: "part-hall-living", x1: 5.5, y1: 3.2, x2: 5.5, y2: 7.8, thickness: 0.12, kind: "interior" },
      ],
      openings: [
        { id: "door-entry", wallId: "ext-south", kind: "door", offset: 4.55, width: 0.9, swing: "in-left" },
        { id: "door-bath", wallId: "part-hall-west", kind: "door", offset: 0.8, width: 0.75, swing: "in-left" },
        { id: "passage-hall-living", wallId: "part-hall-living", kind: "passage", offset: 0.55, width: 1.1 },
      ],
      rooms: [
        { id: "r-living", name: "LIVING / DINING", x: 0.2, y: 0.2, width: 10.6, height: 7.6 },
      ],
      fixtures: [],
    });

    const reasons = violations.map((v) => v.reason);
    expect(reasons.some((r) => /swing collides with door/i.test(r))).toBe(true);
    expect(reasons.some((r) => /disconnected floating stub/i.test(r))).toBe(true);
  });

  it("normalizes missing openings/rooms or split doors/windows arrays instead of failing validation", () => {
    const normalized = validateFloorplan({
      title: "Split Openings Floor",
      width: 8,
      height: 6,
      walls: [
        { id: "w-s", x1: 0, y1: 0.1, x2: 8, y2: 0.1, thickness: 0.2, kind: "exterior" },
      ],
      doors: [
        { id: "d-entry", wallId: "w-s", offset: 1.0, width: 0.9, swing: "in-left" },
      ],
      windows: [
        { id: "win-1", wallId: "w-s", offset: 3.0, width: 1.5 },
      ],
    });
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.data.openings.map((o) => o.kind)).toEqual(["door", "window"]);
      expect(normalized.data.rooms).toEqual([]);
    }
  });
});

describe("CADcraft-grade parametric floorplan generator", () => {
  it("generates zero-violation CAD plans across residential, multi-storey, studio, and office specs", () => {
    const specs = [
      { width: 11, height: 8, floors: 1, style: "residential" as const, bedrooms: 2 },
      { width: 12, height: 9, floors: 1, style: "residential" as const, bedrooms: 3 },
      { width: 8, height: 9, floors: 2, style: "residential" as const, bedrooms: 3 },
      { width: 10, height: 10, floors: 2, style: "residential" as const, bedrooms: 3 },
      { width: 8, height: 6, floors: 1, style: "studio" as const, bedrooms: 1 },
      { width: 12, height: 8, floors: 1, style: "office" as const, bedrooms: 0 },
    ];

    for (const spec of specs) {
      const building = generateParametricBuilding(spec);
      expect(validateBuildingPlan(building).ok).toBe(true);
      expect(checkBuildingBuildability(building)).toEqual([]);
    }

    const parsed = parseSpecFromPrompt("Design a 12m x 9m two-storey house with 3 bedrooms and slabs");
    expect(parsed.width).toBe(12);
    expect(parsed.height).toBe(9);
    expect(parsed.floors).toBe(2);
    expect(parsed.bedrooms).toBe(3);
    expect(parsed.includeSlabs).toBe(true);
  });

  it("parses image attachments cleanly and allows image-only chat submissions", () => {
    const validImg = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const imageOnly = parseChatRequestBody({
      message: "   ",
      images: [validImg, "https://evil.example.com/x.png", "not-an-image"],
      building: null,
    });
    expect(imageOnly.ok).toBe(true);
    if (imageOnly.ok) {
      expect(imageOnly.data.images).toEqual([validImg]);
      expect(imageOnly.data.message).toContain("attached reference image");
    }

    const empty = parseChatRequestBody({ message: "   ", images: ["bad"] });
    expect(empty.ok).toBe(false);
  });

  it("supports 3-storey Office and Residential plans and Plan-First -> Approve & Build workflow", async () => {
    const office3F = generateParametricBuilding({
      width: 12,
      height: 9,
      floors: 3,
      style: "office",
      bedrooms: 0,
    });
    expect(office3F.floors.length).toBe(3);
    expect(validateBuildingPlan(office3F).ok).toBe(true);
    expect(checkBuildingBuildability(office3F)).toEqual([]);

    const house3F = generateParametricBuilding({
      width: 9,
      height: 9,
      floors: 3,
      style: "residential",
      bedrooms: 3,
    });
    expect(house3F.floors.length).toBe(3);
    expect(validateBuildingPlan(house3F).ok).toBe(true);
    expect(checkBuildingBuildability(house3F)).toEqual([]);

    const prevKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const planRes = await runFloorplanGeneration({
        message: "Build a 3-floor office 12m x 9m",
        building: null,
        activeFloorId: "floor-1",
        phase: "plan",
      });
      expect(planRes.action).toBe("propose_plan");
      expect(planRes.building).toBeNull();
      expect(planRes.plan?.floors.length).toBe(3);
      expect(planRes.plan?.floors[0].rooms).toContain("OPEN WORKSPACE");
      expect(planRes.plan?.floors[2].rooms).toContain("BOARDROOM");
      expect(planRes.plan?.floors[0].hasStairs).toBe(true);

      const buildRes = await runFloorplanGeneration({
        message: "Approve plan",
        building: null,
        activeFloorId: "floor-1",
        phase: "build",
        approvedSpec: planRes.plan?.spec,
      });
      expect(buildRes.action).toBe("replace_building");
      expect(buildRes.building?.floors.length).toBe(3);
      if (buildRes.building) {
        expect(checkBuildingBuildability(buildRes.building)).toEqual([]);
      }
    } finally {
      if (prevKey !== undefined) {
        process.env.OPENAI_API_KEY = prevKey;
      }
    }
  });
});
