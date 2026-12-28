export type VideoModeId = 1 | 2 | 3 | 4 | 5 | 6;
export type StudioTabId = "ingest" | "watch" | "storyboard" | "qc" | "publish";
export type ExecutionMode = "single" | "turbo";
export type StudioHost = "antigravity" | "claude";

export type ModelProfile = "auto_orchestrator" | "smart" | "inherit" | "fast";
export type ThemeSurface = "auto" | "dark" | "light";
export type ThemeAccent = "antigravity" | "orange" | "amber" | "cobalt" | "emerald" | "crimson" | "mono";

export type AnnotationTag =
  | "general"
  | "cut"
  | "hide_broll"
  | "diagram"
  | "caption"
  | "audio"
  | "zoom"
  | "glitch";

export type AnnotationScope = "precise" | "overall";

export type SpatialShapeKind = "pin" | "box" | "arrow";

export interface SpatialOverlay {
  kind: SpatialShapeKind;
  /** Normalized 0..1 coordinates relative to frame width/height */
  x: number;
  y: number;
  w?: number;
  h?: number;
  x2?: number;
  y2?: number;
  /** Exact 1080x1920 pixel coordinates for Option 2 / Option 4 code alignment */
  px: {
    x: number;
    y: number;
    w?: number;
    h?: number;
    x2?: number;
    y2?: number;
  };
}

export interface VideoAnnotation {
  id: string;
  videoPath: string;
  scope?: AnnotationScope;
  timeSec: number;
  endSec?: number;
  rawTimeSec?: number;
  rawEndSec?: number;
  frameNumber: number;
  tag: AnnotationTag;
  note: string;
  spatial?: SpatialOverlay;
  resolved: boolean;
  createdAt: string;
}

export interface CaptionEdit {
  id: string;
  videoPath?: string;
  index: number;
  editStart: number;
  editEnd: number;
  originalText: string;
  newText: string;
  originalHl?: string;
  newHl?: string;
  updatedAt: string;
}

export interface BeatDiff {
  id: string;
  variationId: string;
  beatKey: string;
  originalPlan: string;
  updatedPlan: string;
  updatedAt: string;
}

export interface StoryboardComment {
  id: string;
  storyboardPath: string;
  variationId?: string;
  beatKey?: string;
  comment: string;
  resolved: boolean;
  createdAt: string;
}

export interface MediaProbeInfo {
  relPath: string;
  absPath: string;
  sizeBytes: number;
  sizeLabel: string;
  durationSec: number;
  width: number;
  height: number;
  videoCodec: string;
  pixFmt: string;
  colorSpace: string;
  colorTransfer: string;
  rFps: number;
  avgFps: number;
  audioCodec: string;
  audioChannels: number;
  sampleRate: number;
  isHLG: boolean;
  isVFR: boolean;
  exceedsStudio50MiB: boolean;
  probedAt: string;
}

export interface QcMetrics {
  resolution?: string;
  fps?: number;
  durationSec?: number;
  sizeMb?: number;
  badDt?: number;
  bFrames?: number;
  nonIdrI?: number;
  ptsNeDts?: number;
  badAudioDt?: number;
  peakBitrateMbps?: number;
  videoAudioDeltaSec?: number;
  aRollFreezes?: number;
  chunkJoinBlips?: number;
  exposedARollCuts?: number;
  microFlickers?: number;
  lufsIntegrated?: number;
  colorTags?: string;
}

export interface QcAnomaly {
  id: string;
  timeSec: number;
  frame?: number;
  severity: "error" | "warn" | "info";
  category: string;
  message: string;
}

export interface QcReport {
  videoPath: string;
  source: "quick_probe" | "agent_deep_audit";
  passed: boolean;
  updatedAt: string;
  checkedRange?: { startSec: number; endSec: number };
  metrics: QcMetrics;
  anomalies: QcAnomaly[];
  contactSheetPath?: string;
  transitionStripPaths?: string[];
  audioSlices?: Array<{ label: string; startSec: number; durSec: number }>;
}

export interface LayerVersionEntry {
  id: string;
  label: string;
  assetPath: string;
  interactionId?: string;
  createdAt: string;
}

export interface PublishCopyOption {
  id: string;
  angle: string;
  hookHeadline: string;
  title: string;
  description: string;
  chapters?: string;
  fbCaption: string;
}

export interface PublishMeta {
  title: string;
  description: string;
  chapters: string;
  visibility: "Private" | "Unlisted" | "Public";
  audience: "Not made for kids" | "Made for kids";
  fbCaption: string;
  hookHeadline: string;
  speakerRefPath?: string;
  brollRefPath?: string;
  selectedThumbnailPath?: string;
  layeredSvgPath?: string;
  lastInteractionId?: string;
  maskPngPath?: string;
  layerHistory?: LayerVersionEntry[];
  thumbnailHookOptions?: string[];
  copyOptions?: PublishCopyOption[];
  ytPublishMode?: "draft" | "schedule";
  ytScheduledAt?: string;
  fbPublishMode?: "draft" | "schedule";
  fbScheduledAt?: string;
  scheduleTimeZone?: string;
}

export interface SkillEntry {
  id: string;
  name: string;
  description: string;
  source: "workspace" | "global" | "plugin";
  pluginName?: string;
  skillMdPath: string;
}

export interface SkillPreset {
  id: string;
  name: string;
  mode?: VideoModeId;
  skills: string[];
  builtIn?: boolean;
}

export interface TimelineSegment {
  idx: number;
  raw_start: number;
  raw_end: number;
  edit_start: number;
  edit_end: number;
  frame_start: number;
  frame_end: number;
  n_frames: number;
  speed: number;
}

export interface TimelineCutaway {
  s: number;
  e: number;
  kind: string;
}

export interface TimelineCaption {
  index: number;
  s: number;
  e: number;
  rawStart?: number;
  rawEnd?: number;
  text: string;
  hl?: string;
}

export interface ProjectTimeline {
  offsetsPath?: string;
  speed: number;
  totalSec: number;
  totalFrames: number;
  segments: TimelineSegment[];
  cutaways: TimelineCutaway[];
  captions: TimelineCaption[];
  foleyCues: Array<{ timeSec: number; kind: string }>;
}

export interface ProjectRecord {
  id: string;
  title: string;
  mode: VideoModeId;
  subtitleLang: string;
  rawFiles: string[];
  colorSyncFiles: string[];
  masterVideos: string[];
  previewVideos: string[];
  assetFiles: string[];
  referenceFiles: string[];
  storyboards: Array<{ htmlPath: string; jsonPath?: string; title?: string }>;
  thumbnails: string[];
  svgAssets: string[];
  contactSheets: string[];
  scratchDirRel?: string;
  scratchSizeBytes?: number;
  offsetsPath?: string;
  rendererHtmlPath?: string;
  selectedSkills: string[];
  pipelineStage: string;
  pipelineProgress: number;
  pipelineStatus: "idle" | "running" | "done" | "error";
  pipelineLog: Array<{ ts: string; stage: string; message: string }>;
  annotations: VideoAnnotation[];
  captionEdits: CaptionEdit[];
  beatDiffs: BeatDiff[];
  storyboardComments: StoryboardComment[];
  lockedVariationId?: string;
  finalizedFootagePath?: string;
  qcReport?: QcReport;
  publishMeta: PublishMeta;
  probes: Record<string, MediaProbeInfo>;
}

export interface ActiveChatTask {
  label: string;
  startedAt: string;
}

export interface StudioState {
  version: number;
  activeWorkspace: string;
  activeProjectId: string;
  activeTab: StudioTabId;
  activeVideoPath?: string;
  compareVideoPath?: string;
  activeStoryboardPath?: string;
  requestedSeekSec?: number;
  executionMode: ExecutionMode;
  modelProfile: ModelProfile;
  themeSurface: ThemeSurface;
  themeAccent: ThemeAccent;
  themeCustomized?: boolean;
  activeChatTask?: ActiveChatTask | null;
  projects: Record<string, ProjectRecord>;
  skillPresets: SkillPreset[];
  updatedAt: string;
}

export type WorkspaceCleanupBucketId =
  | "scratch"
  | "raw_footage"
  | "export"
  | "temp_misc"
  | "reference";

export interface WorkspaceBucketUsage {
  id: WorkspaceCleanupBucketId;
  label: string;
  pathHint: string;
  bytes: number;
  fileCount: number;
  defaultSelected: boolean;
}
