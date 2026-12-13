import { describe, expect, it } from "bun:test";
import { exportDocumentToDxf } from "./dxf";
import {
  auditGeometry,
  createEmptyDocument,
  createEmptyMemory,
  executeCommands,
  extractSpatialMemory,
  inspectDrawing,
  parseCliScript,
  syncProjectMemory,
} from "./engine";
import { compileDocument, renderAsciiBlueprint } from "./render";
import { createBlankProject, loadProjectStore, saveProjectStore } from "../projects";

describe("CADcraft-style TypeScript CAD engine", () => {
  it("executes architectural and raw 2D CAD commands, supports move/erase by handle, and exports multi-layer DXF", () => {
    const base = createEmptyDocument("Test Residence");
    const { doc, results } = executeCommands(base, [
      { cmd: "new_drawing", params: { title: "Test Residence", width: 10, height: 8, levelName: "GROUND FLOOR PLAN" } },
      { cmd: "wall", params: { handle: "ws", x1: 0.1, y1: 0.1, x2: 9.9, y2: 0.1, kind: "exterior" } },
      { cmd: "wall", params: { handle: "wn", x1: 0.1, y1: 7.9, x2: 9.9, y2: 7.9, kind: "exterior" } },
      { cmd: "door", params: { handle: "d1", wallHandle: "ws", offset: 4.0, width: 0.9, swing: "in-left" } },
      { cmd: "window", params: { handle: "win1", wallHandle: "wn", offset: 2.0, width: 1.5 } },
      { cmd: "column", params: { handle: "c1", x: 0.1, y: 0.1, label: "C1" } },
      { cmd: "stairs", params: { handle: "st1", x: 6.5, y: 1.0, width: 2.2, height: 3.0, layout: "u-shape", direction: "up", underLabel: "STORAGE" } },
      { cmd: "fixture", params: { handle: "wc1", kind: "toilet", x: 1.0, y: 1.0, width: 0.45, height: 0.7 } },
      { cmd: "room", params: { handle: "r1", name: "BATHROOM", x: 0.2, y: 0.2, width: 2.4, height: 2.2 } },
      { cmd: "line", params: { handle: "l1", x1: 2, y1: 2, x2: 4, y2: 4 } },
      { cmd: "circle", params: { handle: "ci1", cx: 5, cy: 5, r: 0.6 } },
      { cmd: "move", params: { handles: ["l1"], dx: 1, dy: 0.5 } },
      { cmd: "erase", params: { handles: ["ci1"] } },
    ]);

    expect(results.every((r) => r.ok)).toBe(true);
    const movedLine = doc.floors[0].entities.find((e) => e.handle === "l1");
    expect(movedLine?.type === "line" && movedLine.x1 === 3 && movedLine.y1 === 2.5).toBe(true);
    expect(doc.floors[0].entities.some((e) => e.handle === "ci1")).toBe(false);

    const compiled = compileDocument(doc, "all");
    expect(compiled.floors.length).toBe(1);
    expect(compiled.floors[0].hitBoxes.some((h) => h.handle === "ws")).toBe(true);

    const dxf = exportDocumentToDxf(doc);
    expect(dxf).toContain("A-WALL");
    expect(dxf).toContain("A-WALL-HATCH");
    expect(dxf).toContain("A-DOOR");
    expect(dxf).toContain("A-WIND");
    expect(dxf).toContain("A-STAIR");
    expect(dxf).toContain("A-PLMB");
    expect(dxf).toContain("S-COLS");
    expect(dxf.trimEnd().endsWith("EOF")).toBe(true);
  });

  it("parses CADcraft CLI scripts including multi-floor structure copy", () => {
    const cmds = parseCliScript(`
      WALL 0.1,0.1 8.9,0.1 exterior 0.2
      COLUMN 0.1,0.1 0.3 C1
      STAIR 5.5,1.0 2.2,3.0 u-shape up
      ROOM "KITCHEN" 0.2,4.0 3.5,3.5
      FLOOR ADD "SECOND FLOOR PLAN" --copy-structure
    `);
    expect(cmds.length).toBe(5);
    const { doc, results } = executeCommands(createEmptyDocument("CLI Test"), cmds);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(doc.floors.length).toBe(2);
    // Floor 2 inherited Floor 1's column via --copy-structure
    expect(doc.floors[1].entities.some((e) => e.type === "column")).toBe(true);
  });

  it("extracts multi-floor spatial memory (stair shaft, columns, wet zones) and audits alignment", () => {
    const base = createEmptyDocument("3-Storey Tower");
    const { doc } = executeCommands(base, [
      { cmd: "new_drawing", params: { title: "3-Storey Tower", width: 10, height: 8, levelName: "FLOOR 1" } },
      { cmd: "grid", params: { orientation: "x", pos: 0.1, label: "A" } },
      { cmd: "grid", params: { orientation: "x", pos: 9.9, label: "B" } },
      { cmd: "column", params: { x: 0.1, y: 0.1, label: "C1" } },
      { cmd: "stairs", params: { handle: "st-f1", x: 6.0, y: 1.0, width: 2.2, height: 3.0, layout: "u-shape", direction: "up" } },
      { cmd: "room", params: { name: "BATHROOM", x: 0.2, y: 0.2, width: 2.5, height: 2.2 } },
      { cmd: "add_floor", params: { levelName: "FLOOR 2", copyStructure: true } },
    ]);

    const memory = syncProjectMemory(createEmptyMemory(), doc);
    expect(memory.anchors.footprint).toEqual({ width: 10, height: 8 });
    expect(memory.anchors.gridX.map((g) => g.label)).toEqual(["A", "B"]);
    expect(memory.anchors.stairs.length).toBe(1);
    expect(memory.anchors.stairs[0]).toMatchObject({ x: 6, y: 1, width: 2.2, height: 3 });
    expect(memory.anchors.wetZones.length).toBe(1);

    // Advisory audit flags missing stair on Floor 2 and points to Floor 1 stair coordinates
    const issuesBefore = auditGeometry(doc);
    expect(issuesBefore.some((i) => i.floorId === "floor-2" && /no stairs/i.test(i.message))).toBe(true);

    // Adding aligned stair on Floor 2 resolves the advisory warning
    const { doc: doc2 } = executeCommands(doc, [
      { cmd: "stairs", floorId: "floor-2", params: { x: 6.0, y: 1.0, width: 2.2, height: 3.0, layout: "u-shape", direction: "down" } },
    ]);
    expect(auditGeometry(doc2)).toEqual([]);
    expect(extractSpatialMemory(doc2).stairs.length).toBe(2);
    expect(inspectDrawing(doc2).floorCount).toBe(2);
  });

  it("persists projects and memory in localStorage with quota fallback", () => {
    const g = globalThis as { window?: unknown };
    const prev = g.window;
    const map = new Map<string, string>();
    let failOnce = false;
    g.window = {
      localStorage: {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          if (failOnce) {
            failOnce = false;
            throw new Error("QuotaExceededError");
          }
          map.set(k, v);
        },
      },
    };
    try {
      const p1 = createBlankProject("Tower A");
      p1.memory.summary = "3-storey modern office";
      p1.memory.notes = ["Stair shaft at east bay"];
      saveProjectStore({ activeProjectId: p1.id, projects: [p1] });
      const loaded = loadProjectStore();
      expect(loaded.projects[0].memory.summary).toBe("3-storey modern office");
      expect(loaded.projects[0].memory.notes).toEqual(["Stair shaft at east bay"]);

      failOnce = true;
      saveProjectStore({ activeProjectId: p1.id, projects: [p1] });
      expect(loadProjectStore().activeProjectId).toBe(p1.id);
    } finally {
      if (prev === undefined) delete g.window;
      else g.window = prev;
    }
  });

  it("flags trapped/unreachable rooms, overlapping room labels, and stairs protruding outside exterior walls", () => {
    const { doc } = executeCommands(createEmptyDocument("Broken Layout"), [
      { cmd: "new_drawing", params: { title: "Broken Layout", width: 12, height: 6, levelName: "GROUND FLOOR" } },
      { cmd: "wall", params: { handle: "ws", x1: 0.1, y1: 0.1, x2: 11.9, y2: 0.1, kind: "exterior" } },
      { cmd: "wall", params: { handle: "wn", x1: 0.1, y1: 5.9, x2: 11.9, y2: 5.9, kind: "exterior" } },
      { cmd: "wall", params: { handle: "ww", x1: 0.1, y1: 0.1, x2: 0.1, y2: 5.9, kind: "exterior" } },
      { cmd: "wall", params: { handle: "we", x1: 11.9, y1: 0.1, x2: 11.9, y2: 5.9, kind: "exterior" } },
      // Solid interior wall trapping BEDROOM 1 with no door
      { cmd: "wall", params: { handle: "w-trap", x1: 7.0, y1: 0.1, x2: 7.0, y2: 5.9, kind: "interior" } },
      { cmd: "door", params: { handle: "d-entry", wallHandle: "ws", offset: 2.0, width: 0.9, swing: "in-left" } },
      { cmd: "room", params: { handle: "r-liv", name: "LIVING", x: 0.2, y: 0.2, width: 6.7, height: 5.6 } },
      { cmd: "room", params: { handle: "r-hall-dup", name: "HALLWAY", x: 3.0, y: 2.0, width: 2.0, height: 1.2 } },
      { cmd: "room", params: { handle: "r-bed1", name: "BEDROOM 1", x: 7.1, y: 0.2, width: 4.7, height: 5.6 } },
      // Stair protruding past north wall (y=5.9)
      { cmd: "stairs", params: { handle: "st-out", x: 4.0, y: 3.8, width: 2.2, height: 3.0, layout: "u-shape", direction: "up" } },
    ]);

    const msgs = auditGeometry(doc).map((i) => i.message);
    expect(msgs.some((m) => /BEDROOM 1.*trapped\/unreachable/i.test(m))).toBe(true);
    expect(msgs.some((m) => /LIVING.*HALLWAY.*overlap/i.test(m))).toBe(true);
    expect(msgs.some((m) => /extends outside exterior walls/i.test(m))).toBe(true);
  });

  it("flags fixtures blocking a door swing clearance (CADcraft render check)", () => {
    const { doc } = executeCommands(createEmptyDocument("Door Swing Clash"), [
      { cmd: "new_drawing", params: { title: "Door Swing Clash", width: 8, height: 9, levelName: "GROUND FLOOR" } },
      { cmd: "wall", params: { handle: "wn", x1: 0.1, y1: 8.9, x2: 7.9, y2: 8.9, kind: "exterior" } },
      { cmd: "door", params: { handle: "d-rear", wallHandle: "wn", offset: 4.3, width: 0.85, swing: "out-left" } },
      { cmd: "fixture", params: { handle: "fridge-1", kind: "fridge", x: 4.3, y: 8.15, width: 0.75, height: 0.7 } },
    ]);

    const issues = auditGeometry(doc);
    expect(issues.some((i) => /blocks door #d-rear/i.test(i.message))).toBe(true);

    const { doc: fixed } = executeCommands(doc, [
      { cmd: "move", params: { handles: ["fridge-1"], dx: 0, dy: -2.0 } },
    ]);
    expect(auditGeometry(fixed).some((i) => /blocks door #d-rear/i.test(i.message))).toBe(false);

    const ascii = renderAsciiBlueprint(fixed);
    expect(ascii).toContain("#");
    expect(ascii).toContain("D");
    expect(ascii).toContain("f");
  });
});
