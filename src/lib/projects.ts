import { exportDocumentToDxf } from "@/lib/cad/dxf";
import { createEmptyDocument, createEmptyMemory, syncProjectMemory } from "@/lib/cad/engine";
import type { BuildingDesignPlan, CadDocument, ProjectMemory } from "@/lib/cad/types";

export interface StoredToolLog {
  name: string;
  summary: string;
  ok: boolean;
}

export interface StoredChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  images?: string[];
  tools?: StoredToolLog[];
  plan?: BuildingDesignPlan;
  snapshot?: CadDocument;
}

export interface StudioProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  doc: CadDocument;
  memory: ProjectMemory;
  messages: StoredChatMessage[];
  dxfCached: string;
}

export interface ProjectStore {
  activeProjectId: string;
  projects: StudioProject[];
}

const STORAGE_KEY = "plancraft:cad-projects:v1";

export const STARTER_PROMPTS = [
  {
    id: "2br-apt",
    label: "11m × 8m 2BR Apartment",
    prompt:
      "Design an 11m x 8m 2-bedroom apartment with living/dining, kitchen, hallway, enclosed bathroom, RC column grid, tie beams, doors, windows, and furniture.",
  },
  {
    id: "2storey-house",
    label: "2-Storey 8m × 9m House",
    prompt:
      "Design Floor 1 of a 2-storey 8m x 9m modern house with living, dining, kitchen, powder room, RC column grid, and a U-shaped stair shaft to Floor 2.",
  },
  {
    id: "office-floor",
    label: "12m × 9m Studio Office",
    prompt:
      "Design a 12m x 9m studio office with reception, open workspace, conference room, private office, pantry, restroom, RC columns, and furniture.",
  },
  {
    id: "add-floor-2",
    label: "Add Aligned Floor 2",
    prompt:
      "Add Floor 2 aligned with Floor 1's column grid and stair shaft, with 3 bedrooms, a family hall, and a shared bathroom above the ground-floor wet zone.",
  },
] as const;

export function createBlankProject(name = "Untitled Blueprint"): StudioProject {
  const now = Date.now();
  const doc = createEmptyDocument(name);
  const memory = syncProjectMemory(createEmptyMemory(), doc);
  return {
    id: `proj-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    createdAt: now,
    updatedAt: now,
    doc,
    memory,
    messages: [],
    dxfCached: "",
  };
}

export function cacheDxfForDoc(doc: CadDocument): string {
  const hasEntities = doc.floors.some((f) => f.entities.length > 0);
  if (!hasEntities) return "";
  try {
    return exportDocumentToDxf(doc);
  } catch {
    return "";
  }
}

export function loadProjectStore(): ProjectStore {
  if (typeof window === "undefined") {
    const p = createBlankProject();
    return { activeProjectId: p.id, projects: [p] };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ProjectStore;
      if (parsed && Array.isArray(parsed.projects) && parsed.projects.length > 0) {
        const projects = parsed.projects.map((p) => {
          const doc = p.doc && Array.isArray(p.doc.floors) ? p.doc : createEmptyDocument(p.name || "Untitled Blueprint");
          const memory = syncProjectMemory(p.memory ?? createEmptyMemory(), doc);
          return {
            ...p,
            doc,
            memory,
            messages: Array.isArray(p.messages) ? p.messages : [],
            dxfCached: typeof p.dxfCached === "string" ? p.dxfCached : "",
          };
        });
        const activeId = projects.some((p) => p.id === parsed.activeProjectId)
          ? parsed.activeProjectId
          : projects[0].id;
        return { activeProjectId: activeId, projects };
      }
    }
  } catch {
    // ignore corrupt storage
  }
  const fresh = createBlankProject();
  return { activeProjectId: fresh.id, projects: [fresh] };
}

export function saveProjectStore(store: ProjectStore): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Quota fallback: strip heavy cached DXF & older snapshots/images
    try {
      const slim: ProjectStore = {
        activeProjectId: store.activeProjectId,
        projects: store.projects.map((p) => ({
          ...p,
          dxfCached: "",
          messages: p.messages.slice(-30).map((m) => ({
            id: m.id,
            role: m.role,
            text: m.text,
            ...(m.tools ? { tools: m.tools } : {}),
            ...(m.plan ? { plan: m.plan } : {}),
          })),
        })),
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
    } catch {
      // ignore if still out of quota
    }
  }
}
