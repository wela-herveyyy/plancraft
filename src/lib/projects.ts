import { exportBuildingToDxf } from "@/lib/floorplan/dxf";
import type { BuildingDesignPlan } from "@/lib/floorplan/parametric";
import { validateBuildingPlan, type BuildingPlan } from "@/lib/floorplan/schema";

export interface StoredChatMessage {
  id: string;
  role: "assistant" | "user";
  text: string;
  images?: string[];
  plan?: BuildingDesignPlan;
  mode?: "openai" | "local";
  snapshot?: BuildingPlan;
}

export interface StudioProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  building: BuildingPlan | null;
  messages: StoredChatMessage[];
  dxfCached?: string;
  activeJobId?: string;
}

export interface ProjectStore {
  activeProjectId: string;
  projects: StudioProject[];
}

export interface PresetPromptOption {
  id: string;
  title: string;
  summary: string;
  prompt: string;
}

export const PRESET_PROMPTS: PresetPromptOption[] = [
  {
    id: "2br",
    title: "2-Bed Modern Apartment",
    summary: "11m × 8m · Structural grid, 2 beds, living/dining, kitchen",
    prompt:
      "Design an 11m x 8m 2-bedroom apartment with living/dining, kitchen, hallway, bathroom, structural RC column grid, tie beams, doors, windows, and furniture.",
  },
  {
    id: "2storey",
    title: "2-Storey Residential House",
    summary: "8m × 9m × 2F · U-shaped stairs, storage under, 3 bedrooms",
    prompt:
      "Design a proposed two-storey 8m x 9m house: Ground Floor with sala/living, dining, kitchen, foyer, T&B, and U-shaped switchback stairs (UP + STORAGE UNDER); Second Floor with 3 bedrooms, family hall, common CR, and stacked columns.",
  },
  {
    id: "studio",
    title: "Compact 1-Bed Studio",
    summary: "8m × 6m · Open living/kitchen, private bedroom, bath",
    prompt:
      "Design an 8m x 6m 1-bedroom studio with open living & kitchen, private bedroom, full bathroom, structural columns, and furniture.",
  },
  {
    id: "office",
    title: "Small Studio Office",
    summary: "12m × 8m · Open workspace, conference room, private office",
    prompt:
      "Design a 12m x 8m studio office with open workspace, conference room, private office, pantry/lounge, restroom, structural column grid, and desks.",
  },
];

const STORAGE_KEY = "plancraft-projects-v1";
const MAX_MESSAGES_PER_PROJECT = 25;

export function createBlankProject(name = "Untitled Floorplan"): StudioProject {
  const now = Date.now();
  return {
    id: `proj-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    createdAt: now,
    updatedAt: now,
    building: null,
    messages: [],
  };
}

export function cacheDxfForBuilding(building: BuildingPlan | null): string | undefined {
  if (!building) return undefined;
  try {
    return exportBuildingToDxf(building);
  } catch {
    return undefined;
  }
}

export function loadProjectStore(): ProjectStore {
  if (typeof window === "undefined") {
    const blank = createBlankProject();
    return { activeProjectId: blank.id, projects: [blank] };
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const blank = createBlankProject();
      return { activeProjectId: blank.id, projects: [blank] };
    }

    const parsed = JSON.parse(raw) as {
      activeProjectId?: unknown;
      projects?: unknown;
    };

    if (!Array.isArray(parsed.projects) || parsed.projects.length === 0) {
      const blank = createBlankProject();
      return { activeProjectId: blank.id, projects: [blank] };
    }

    const validProjects: StudioProject[] = [];
    for (const item of parsed.projects) {
      if (!item || typeof item !== "object") continue;
      const p = item as Record<string, unknown>;
      if (typeof p.id !== "string" || !p.id) continue;

      let building: BuildingPlan | null = null;
      if (p.building !== null && p.building !== undefined) {
        const res = validateBuildingPlan(p.building);
        if (res.ok) building = res.data;
      }

      const messages: StoredChatMessage[] = Array.isArray(p.messages)
        ? (p.messages as StoredChatMessage[])
            .filter(
              (m) =>
                m &&
                typeof m === "object" &&
                typeof m.id === "string" &&
                (m.role === "user" || m.role === "assistant") &&
                typeof m.text === "string"
            )
            .slice(-MAX_MESSAGES_PER_PROJECT)
        : [];

      validProjects.push({
        id: p.id,
        name:
          typeof p.name === "string" && p.name.trim()
            ? p.name.trim()
            : building?.title ?? "Untitled Floorplan",
        createdAt: typeof p.createdAt === "number" ? p.createdAt : Date.now(),
        updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : Date.now(),
        building,
        messages,
        dxfCached:
          typeof p.dxfCached === "string"
            ? p.dxfCached
            : cacheDxfForBuilding(building),
        ...(typeof p.activeJobId === "string" && p.activeJobId
          ? { activeJobId: p.activeJobId }
          : {}),
      });
    }

    if (validProjects.length === 0) {
      const blank = createBlankProject();
      return { activeProjectId: blank.id, projects: [blank] };
    }

    const activeId =
      typeof parsed.activeProjectId === "string" &&
      validProjects.some((p) => p.id === parsed.activeProjectId)
        ? parsed.activeProjectId
        : validProjects[0].id;

    return { activeProjectId: activeId, projects: validProjects };
  } catch {
    const blank = createBlankProject();
    return { activeProjectId: blank.id, projects: [blank] };
  }
}

export function saveProjectStore(store: ProjectStore): void {
  if (typeof window === "undefined") return;
  const trimmed: ProjectStore = {
    activeProjectId: store.activeProjectId,
    projects: store.projects.map((p) => ({
      ...p,
      messages: p.messages.slice(-MAX_MESSAGES_PER_PROJECT),
    })),
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Strip heavy DXF/snapshot payloads so active project and chat survive quota pressure
    try {
      const compact: ProjectStore = {
        activeProjectId: trimmed.activeProjectId,
        projects: trimmed.projects.map((p) => ({
          ...p,
          dxfCached: undefined,
          messages: p.messages.map((m) => ({
            ...m,
            snapshot: undefined,
            images: undefined,
            plan: undefined,
          })),
        })),
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore unrecoverable localStorage quota errors
    }
  }
}
