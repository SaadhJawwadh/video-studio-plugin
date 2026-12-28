import fs from "node:fs";
import path from "node:path";
import type {
  ExecutionMode,
  ModelProfile,
  ProjectRecord,
  SkillPreset,
  StudioState,
  StudioTabId,
  ThemeAccent,
  ThemeSurface,
  VideoModeId,
} from "./types.js";

export const MODE_SKILL_DEFAULTS: Record<VideoModeId, string[]> = {
  1: ["gemini-frontend-design", "visual-explainer-mastery"],
  2: ["gemini-frontend-design", "visual-explainer-mastery", "unslop"],
  3: ["lemo-opuscar", "reanimate", "visual-explainer-mastery"],
  4: ["visual-explainer-mastery", "comic-explainer-pipeline"],
  5: ["instagram-edits-automation", "reanimate"],
  6: ["opus-video-skills", "unslop"],
};

export const BUILTIN_PRESETS: SkillPreset[] = [
  {
    id: "preset-mode-1",
    name: "Mode 1 · Editorial Light Explainer",
    mode: 1,
    skills: MODE_SKILL_DEFAULTS[1],
    builtIn: true,
  },
  {
    id: "preset-mode-2",
    name: "Mode 2 · Split-Stage Screen Tutorial",
    mode: 2,
    skills: MODE_SKILL_DEFAULTS[2],
    builtIn: true,
  },
  {
    id: "preset-mode-3",
    name: "Mode 3 · Sculptural 3D & Hybrid",
    mode: 3,
    skills: MODE_SKILL_DEFAULTS[3],
    builtIn: true,
  },
  {
    id: "preset-mode-4",
    name: "Mode 4 · Wall Sketch & Cobalt CAD",
    mode: 4,
    skills: MODE_SKILL_DEFAULTS[4],
    builtIn: true,
  },
  {
    id: "preset-mode-5",
    name: "Mode 5 · Music & Lyric Story Reel",
    mode: 5,
    skills: MODE_SKILL_DEFAULTS[5],
    builtIn: true,
  },
  {
    id: "preset-mode-6",
    name: "Mode 6 · Documentary & Interview Cinema",
    mode: 6,
    skills: MODE_SKILL_DEFAULTS[6],
    builtIn: true,
  },
];

export function createEmptyProject(
  id: string,
  title: string,
  mode: VideoModeId = 1,
  extraDefaultSkills: string[] = [],
): ProjectRecord {
  return {
    id,
    title,
    mode,
    subtitleLang: "Pure English",
    rawFiles: [],
    colorSyncFiles: [],
    masterVideos: [],
    previewVideos: [],
    assetFiles: [],
    referenceFiles: [],
    storyboards: [],
    thumbnails: [],
    svgAssets: [],
    contactSheets: [],
    selectedSkills: Array.from(new Set([...extraDefaultSkills, ...MODE_SKILL_DEFAULTS[mode]])),
    pipelineStage: "idle",
    pipelineProgress: 0,
    pipelineStatus: "idle",
    pipelineLog: [],
    annotations: [],
    captionEdits: [],
    beatDiffs: [],
    storyboardComments: [],
    publishMeta: {
      title: "",
      description: "",
      chapters: "",
      visibility: "Private",
      audience: "Not made for kids",
      fbCaption: "",
      hookHeadline: "",
    },
    probes: {},
  };
}

export function defaultStudioState(defaultWorkspace: string): StudioState {
  return {
    version: 1,
    activeWorkspace: defaultWorkspace,
    activeProjectId: "",
    activeTab: "watch",
    executionMode: "turbo",
    modelProfile: "auto_orchestrator",
    themeSurface: "auto",
    themeAccent: "antigravity",
    themeCustomized: false,
    activeChatTask: null,
    projects: {},
    skillPresets: [...BUILTIN_PRESETS],
    updatedAt: new Date().toISOString(),
  };
}

export class StateStore {
  private statePath: string;
  private state: StudioState;
  private listeners = new Set<(state: StudioState) => void>();

  constructor(dataDir: string, defaultWorkspace: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.statePath = path.join(dataDir, "state.json");
    this.state = this.loadFromDisk(defaultWorkspace);
  }

  private loadFromDisk(defaultWorkspace: string): StudioState {
    if (!fs.existsSync(this.statePath)) {
      const initial = defaultStudioState(defaultWorkspace);
      this.writeAtomic(initial);
      return initial;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.statePath, "utf-8")) as Partial<StudioState>;
      const base = defaultStudioState(defaultWorkspace);
      const mergedPresets = mergePresets(raw.skillPresets);
      const projects = raw.projects ?? {};
      for (const proj of Object.values(projects)) {
        proj.svgAssets = proj.svgAssets ?? [];
        proj.assetFiles = proj.assetFiles ?? [];
        proj.referenceFiles = proj.referenceFiles ?? [];
        proj.storyboardComments = proj.storyboardComments ?? [];
        const pm = proj.publishMeta as Partial<ProjectRecord["publishMeta"]> | undefined;
        proj.publishMeta = {
          title: pm?.title ?? "",
          description: pm?.description ?? "",
          chapters: pm?.chapters ?? "",
          visibility: pm?.visibility ?? "Private",
          audience: pm?.audience ?? "Not made for kids",
          fbCaption: pm?.fbCaption ?? "",
          hookHeadline: pm?.hookHeadline ?? "",
          speakerRefPath: pm?.speakerRefPath,
          brollRefPath: pm?.brollRefPath,
          selectedThumbnailPath: pm?.selectedThumbnailPath,
          layeredSvgPath: pm?.layeredSvgPath,
          lastInteractionId: pm?.lastInteractionId,
          maskPngPath: pm?.maskPngPath,
          layerHistory: pm?.layerHistory ?? [],
          thumbnailHookOptions: pm?.thumbnailHookOptions ?? [],
          copyOptions: pm?.copyOptions ?? [],
          ytPublishMode: pm?.ytPublishMode ?? "draft",
          ytScheduledAt: pm?.ytScheduledAt ?? "",
          fbPublishMode: pm?.fbPublishMode ?? "draft",
          fbScheduledAt: pm?.fbScheduledAt ?? "",
          scheduleTimeZone: pm?.scheduleTimeZone ?? "",
        };
      }
      const themeSurface = (raw.themeSurface as ThemeSurface) || "auto";
      const rawAccent = (raw.themeAccent as ThemeAccent) || "antigravity";
      const themeCustomized = Boolean(raw.themeCustomized);
      const themeAccent: ThemeAccent =
        !themeCustomized && rawAccent === "orange" && themeSurface === "auto"
          ? "antigravity"
          : rawAccent;
      return {
        ...base,
        ...raw,
        activeWorkspace: raw.activeWorkspace || defaultWorkspace,
        executionMode: (raw.executionMode as ExecutionMode) || "turbo",
        modelProfile: (raw.modelProfile as ModelProfile) || "auto_orchestrator",
        themeSurface,
        themeAccent,
        themeCustomized,
        activeChatTask: null,
        compareVideoPath: undefined,
        activeTab: (raw.activeTab as StudioTabId) || "watch",
        projects,
        skillPresets: mergedPresets,
      };
    } catch {
      const initial = defaultStudioState(defaultWorkspace);
      this.writeAtomic(initial);
      return initial;
    }
  }

  private writeAtomic(next: StudioState): void {
    const tmp = `${this.statePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: "utf-8", mode: 0o600 });
    fs.renameSync(tmp, this.statePath);
  }

  getState(): StudioState {
    return structuredClone(this.state);
  }

  subscribe(fn: (state: StudioState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const snapshot = this.getState();
    for (const fn of this.listeners) {
      try {
        fn(snapshot);
      } catch {
        // Ignore downstream SSE disconnect errors
      }
    }
  }

  update(mutator: (draft: StudioState) => void): StudioState {
    const draft = this.getState();
    mutator(draft);
    // The panel reloads on every state_changed event, and loading rescans the workspace through
    // update(). Announcing rescans that found nothing new would make it reload forever.
    if (JSON.stringify(draft) === JSON.stringify(this.state)) return this.getState();
    draft.updatedAt = new Date().toISOString();
    this.state = draft;
    this.writeAtomic(draft);
    this.emit();
    return this.getState();
  }
}

function mergePresets(existing?: SkillPreset[]): SkillPreset[] {
  const custom = (existing ?? []).filter((p) => !p.builtIn);
  return [...BUILTIN_PRESETS, ...custom];
}
