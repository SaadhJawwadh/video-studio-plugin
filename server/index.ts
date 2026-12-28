import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { startMediaServer } from "./mediaServer.js";
import { claudeInstructions, configuredHost, detectHost } from "./host.js";
import { runQuickQcAudit } from "./qc.js";
import { discoverAllSkills } from "./skills.js";
import { MODE_SKILL_DEFAULTS, StateStore, createEmptyProject } from "./state.js";
import type {
  AnnotationScope,
  AnnotationTag,
  ExecutionMode,
  ModelProfile,
  PublishCopyOption,
  QcAnomaly,
  QcMetrics,
  SpatialOverlay,
  StudioTabId,
  ThemeAccent,
  ThemeSurface,
  VideoAnnotation,
  VideoModeId,
  WorkspaceBucketUsage,
  WorkspaceCleanupBucketId,
} from "./types.js";
import {
  cleanWorkspaceBuckets,
  discoverAndSyncProjects,
  ensureWorkspaceStructure,
  expandHomeDir,
  getWorkspaceCleanupUsage,
  loadProjectTimeline,
  mapEditToRaw,
  probeMedia,
  resolveSafePath,
  toPosixRel,
} from "./workspace.js";

const execFileAsync = promisify(execFile);

const APP_URI = "ui://video-studio/app.html";

function isVideoWorkspaceDir(dirPath: string): boolean {
  return (
    fs.existsSync(dirPath) &&
    fs.existsSync(path.join(dirPath, "raw_footage")) &&
    fs.existsSync(path.join(dirPath, "export"))
  );
}

function resolveDefaultWorkspace(): string {
  if (process.env.VIDEO_STUDIO_DEFAULT_WORKSPACE?.trim()) {
    return expandHomeDir(process.env.VIDEO_STUDIO_DEFAULT_WORKSPACE);
  }
  try {
    const serverRealPath = fs.realpathSync(fileURLToPath(import.meta.url));
    const pluginParent = path.resolve(path.dirname(serverRealPath), "..", "..");
    if (isVideoWorkspaceDir(pluginParent)) return pluginParent;
  } catch {
    // ignore realpath errors
  }
  const cwd = process.cwd();
  if (cwd && cwd !== path.parse(cwd).root && cwd !== os.homedir() && isVideoWorkspaceDir(cwd)) {
    return cwd;
  }
  return path.join(os.homedir(), "VideoStudioWorkspace");
}

const DEFAULT_WORKSPACE = resolveDefaultWorkspace();
const ALLOWED_ASSET_ROOTS = [
  "raw_footage/",
  "assets/",
  "reference/",
  "prompts/",
  "styles/",
  "templates/",
  "scratch/",
  "export/",
];

function parseArgs(): { dataDir: string } {
  let dataDir = process.env.PLUGIN_DATA || path.join(os.homedir(), ".gemini", "video-studio-data");
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith("--data-dir=")) {
      dataDir = arg.slice("--data-dir=".length);
    }
  }
  return { dataDir };
}

function getUiHtmlPath(): string {
  if (process.env.VIDEO_STUDIO_APP_HTML) {
    return process.env.VIDEO_STUDIO_APP_HTML;
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidate = path.resolve(here, "ui", "index.html");
  if (fs.existsSync(candidate)) return candidate;
  return path.resolve(here, "..", "dist", "ui", "index.html");
}

function makeTextResult(text: string, structuredContent?: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text }],
    ...(structuredContent ? { structuredContent } : {}),
  };
}

function makeErrorResult(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

async function main() {
  const { dataDir } = parseArgs();
  const store = new StateStore(dataDir, DEFAULT_WORKSPACE);

  // Initial folder scaffolding & project scan
  store.update((draft) => {
    if (!fs.existsSync(draft.activeWorkspace)) {
      draft.activeWorkspace = DEFAULT_WORKSPACE;
    }
    ensureWorkspaceStructure(draft.activeWorkspace);
    discoverAndSyncProjects(draft);
  });

  const preferredPort = Number(process.env.VIDEO_STUDIO_MEDIA_PORT) || 47821;
  const media = await startMediaServer(store, dataDir, preferredPort);

  const cspOrigins = Array.from(
    new Set([
      media.baseUrl,
      "http://127.0.0.1:47821",
      "http://127.0.0.1:47822",
      "http://127.0.0.1:47823",
    ]),
  );

  const resourceUiMeta = {
    prefersBorder: false,
    csp: {
      resourceDomains: [
        ...cspOrigins,
        "https://fonts.googleapis.com",
        "https://fonts.gstatic.com",
      ],
      connectDomains: cspOrigins,
      // Claude refuses IP addresses in frameDomains; its storyboard preview uses srcdoc instead.
      ...(configuredHost() === "claude" ? {} : { frameDomains: cspOrigins }),
    },
  };

  const server = new McpServer(
    { name: "video-studio", version: "1.0.0" },
    {
      capabilities: { resources: {}, tools: {} },
      ...(configuredHost() === "claude" ? { instructions: claudeInstructions() } : {}),
    },
  );
  const currentHost = () => detectHost(server.server.getClientVersion()?.name);

  // 1. Register MCP App HTML Resource
  registerAppResource(
    server,
    "Video Studio",
    APP_URI,
    {
      description: "Video Studio interactive UI",
      _meta: { ui: resourceUiMeta },
    },
    async () => {
      const htmlPath = getUiHtmlPath();
      const html = fs.existsSync(htmlPath)
        ? fs.readFileSync(htmlPath, "utf-8")
        : `<!doctype html><html><body><h2>Video Studio UI not built yet (${htmlPath})</h2></body></html>`;
      return {
        contents: [
          {
            uri: APP_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: { ui: resourceUiMeta },
          },
        ],
      };
    },
  );

  // 2. Model-Visible Tools
  registerAppTool(
    server,
    "open_video_studio",
    {
      title: "Video Studio",
      description:
        "Open or update the interactive Video Studio panel (side pane or full-page sidebar). All arguments are optional; empty input opens the active workspace and automatically scaffolds missing video folders.",
      inputSchema: {
        workspacePath: z.string().optional().describe("Workspace path (created with standard folders if missing)"),
        projectId: z.string().optional().describe("Project ID to focus"),
        tab: z
          .enum(["ingest", "watch", "storyboard", "qc", "publish"])
          .optional()
          .describe("Tab to focus inside Video Studio"),
        videoPath: z.string().optional().describe("Workspace-relative path to video to load in Watch tab"),
        storyboardPath: z.string().optional().describe("Workspace-relative path to HTML storyboard"),
        seekSec: z.number().optional().describe("Seek Watch player to timestamp in seconds"),
      },
      _meta: {
        ui: { resourceUri: APP_URI },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "Video Studio", hideFloatingComposer: true },
            { type: "global", title: "Video Studio" },
          ],
        },
      },
    },
    async (args) => {
      const next = store.update((draft) => {
        if (args.workspacePath?.trim()) {
          const resolved = expandHomeDir(args.workspacePath);
          ensureWorkspaceStructure(resolved);
          draft.activeWorkspace = resolved;
          media.resetWatchers(resolved);
        } else {
          ensureWorkspaceStructure(draft.activeWorkspace);
        }
        discoverAndSyncProjects(draft);
        if (args.projectId && draft.projects[args.projectId]) {
          draft.activeProjectId = args.projectId;
        }
        if (args.tab) {
          draft.activeTab = args.tab as StudioTabId;
        }
        if (args.videoPath && resolveSafePath(draft.activeWorkspace, args.videoPath)) {
          draft.activeVideoPath = args.videoPath;
        }
        if (args.storyboardPath && resolveSafePath(draft.activeWorkspace, args.storyboardPath)) {
          draft.activeStoryboardPath = args.storyboardPath;
        }
        if (typeof args.seekSec === "number" && Number.isFinite(args.seekSec)) {
          draft.requestedSeekSec = Math.max(0, args.seekSec);
        }
      });

      const proj = next.projects[next.activeProjectId];
      const openNotes = proj ? proj.annotations.filter((a) => !a.resolved).length : 0;
      const summary = {
        mediaBaseUrl: media.baseUrl,
        mediaToken: media.token,
        workspaceRoot: next.activeWorkspace,
        activeProjectId: next.activeProjectId,
        activeTab: next.activeTab,
        activeVideoPath: next.activeVideoPath,
        activeStoryboardPath: next.activeStoryboardPath,
        requestedSeekSec: next.requestedSeekSec,
        executionMode: next.executionMode,
        modelProfile: next.modelProfile,
        themeSurface: next.themeSurface,
        themeAccent: next.themeAccent,
        projectCount: Object.keys(next.projects).length,
        openAnnotations: openNotes,
      };
      return makeTextResult(
        `Video Studio ready (${next.activeWorkspace}, project=${next.activeProjectId || "none"}, tab=${next.activeTab}, openAnnotations=${openNotes}).`,
        summary,
      );
    },
  );

  server.registerTool(
    "update_pipeline_stage",
    {
      title: "Update Video Pipeline Stage",
      description:
        "Push live production stage progress and log lines into Video Studio's Render & QC progress tracker.",
      inputSchema: {
        projectId: z.string(),
        stage: z.string().describe("Stage label e.g. audit, colorsync, storyboard, base_cut, render, mix, encode, qc, done"),
        progress: z.number().min(0).max(100),
        status: z.enum(["idle", "running", "done", "error"]).optional(),
        message: z.string().optional(),
      },
    },
    async (args) => {
      const next = store.update((draft) => {
        discoverAndSyncProjects(draft);
        const proj =
          draft.projects[args.projectId] ??
          (draft.projects[args.projectId] = createEmptyProject(args.projectId, args.projectId, 1));
        proj.pipelineStage = args.stage;
        proj.pipelineProgress = Math.round(args.progress);
        proj.pipelineStatus = args.status ?? (args.progress >= 100 ? "done" : "running");
        if (args.message) {
          proj.pipelineLog.push({
            ts: new Date().toISOString(),
            stage: args.stage,
            message: args.message,
          });
          if (proj.pipelineLog.length > 80) proj.pipelineLog = proj.pipelineLog.slice(-80);
        }
        if (proj.pipelineStatus === "done" || proj.pipelineStatus === "error" || args.progress >= 100) {
          draft.activeChatTask = null;
        }
      });
      media.broadcastEvent("pipeline_progress", {
        projectId: args.projectId,
        stage: args.stage,
        progress: args.progress,
        message: args.message,
      });
      return makeTextResult(
        `Updated pipeline for ${args.projectId}: ${args.stage} (${Math.round(args.progress)}%)`,
        { ok: true, updatedAt: next.updatedAt },
      );
    },
  );

  server.registerTool(
    "load_storyboard",
    {
      title: "Load Storyboard in Video Studio",
      description:
        "Register a generated HTML storyboard (and optional companion JSON) in Video Studio and switch to the Storyboard Gate tab.",
      inputSchema: {
        projectId: z.string(),
        htmlPath: z.string().describe("Workspace-relative path to *_storyboard.html"),
        jsonPath: z.string().optional().describe("Optional workspace-relative path to *_storyboard.json"),
      },
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const absHtml = resolveSafePath(root, args.htmlPath);
      if (!absHtml || !fs.existsSync(absHtml)) {
        return makeErrorResult(`Storyboard HTML not found in workspace: ${args.htmlPath}`);
      }
      store.update((draft) => {
        discoverAndSyncProjects(draft);
        const proj =
          draft.projects[args.projectId] ??
          (draft.projects[args.projectId] = createEmptyProject(args.projectId, args.projectId, 1));
        const exists = proj.storyboards.some((s) => s.htmlPath === args.htmlPath);
        if (!exists) {
          proj.storyboards.unshift({ htmlPath: args.htmlPath, jsonPath: args.jsonPath });
        }
        draft.activeProjectId = args.projectId;
        draft.activeStoryboardPath = args.htmlPath;
        draft.activeTab = "storyboard";
        draft.activeChatTask = null;
      });
      return makeTextResult(`Loaded storyboard ${args.htmlPath} for project ${args.projectId}.`);
    },
  );

  server.registerTool(
    "load_qc_report",
    {
      title: "Load QC Report in Video Studio",
      description:
        "Push automated cadence/freeze/bitrate/audio QC metrics, anomaly timestamps, and contact sheets to Video Studio's QC Inspector.",
      inputSchema: {
        projectId: z.string(),
        videoPath: z.string(),
        passed: z.boolean(),
        metrics: z.object({
          resolution: z.string().optional(),
          fps: z.number().optional(),
          durationSec: z.number().optional(),
          sizeMb: z.number().optional(),
          badDt: z.number().optional(),
          bFrames: z.number().optional(),
          nonIdrI: z.number().optional(),
          ptsNeDts: z.number().optional(),
          badAudioDt: z.number().optional(),
          peakBitrateMbps: z.number().optional(),
          videoAudioDeltaSec: z.number().optional(),
          aRollFreezes: z.number().optional(),
          chunkJoinBlips: z.number().optional(),
          exposedARollCuts: z.number().optional(),
          microFlickers: z.number().optional(),
          lufsIntegrated: z.number().optional(),
          colorTags: z.string().optional(),
        }),
        anomalies: z
          .array(
            z.object({
              timeSec: z.number(),
              frame: z.number().optional(),
              severity: z.enum(["error", "warn", "info"]),
              category: z.string(),
              message: z.string(),
            }),
          )
          .optional(),
        contactSheetPath: z.string().optional(),
        transitionStripPaths: z.array(z.string()).optional(),
      },
    },
    async (args) => {
      store.update((draft) => {
        discoverAndSyncProjects(draft);
        const proj =
          draft.projects[args.projectId] ??
          (draft.projects[args.projectId] = createEmptyProject(args.projectId, args.projectId, 1));
        const anomalies: QcAnomaly[] = (args.anomalies ?? []).map((a, idx) => ({
          id: `qc-${Date.now()}-${idx}`,
          ...a,
        }));
        proj.qcReport = {
          videoPath: args.videoPath,
          source: "agent_deep_audit",
          passed: args.passed,
          updatedAt: new Date().toISOString(),
          metrics: args.metrics as QcMetrics,
          anomalies,
          contactSheetPath: args.contactSheetPath,
          transitionStripPaths: args.transitionStripPaths,
        };
        if (args.contactSheetPath && !proj.contactSheets.includes(args.contactSheetPath)) {
          proj.contactSheets.unshift(args.contactSheetPath);
        }
        draft.activeProjectId = args.projectId;
        draft.activeTab = "qc";
        draft.activeChatTask = null;
      });
      return makeTextResult(
        `QC report loaded for ${args.videoPath} (passed=${args.passed}, anomalies=${args.anomalies?.length ?? 0}).`,
      );
    },
  );

  server.registerTool(
    "get_pending_annotations",
    {
      title: "Get Pending Video Studio Annotations",
      description:
        "Retrieve unresolved overall notes, timestamp/range/spatial edit annotations, inline caption edits, storyboard beat diffs, selected skills, and orchestration mode for the project. Pass videoPath to strictly scope notes and caption edits to a single video.",
      inputSchema: {
        projectId: z.string().optional(),
        videoPath: z
          .string()
          .optional()
          .describe(
            "Optional workspace-relative video path to strictly scope returned notes and caption edits to a single video.",
          ),
      },
    },
    async (args) => {
      const state = store.getState();
      const pid = args.projectId || state.activeProjectId;
      const proj = state.projects[pid];
      if (!proj) {
        return makeErrorResult(`Project not found: ${pid}`);
      }
      const targetVideoPath = args.videoPath?.trim() || undefined;
      const openAnnotations = proj.annotations
        .filter((a) => !a.resolved && (!targetVideoPath || a.videoPath === targetVideoPath))
        .map((a) => ({ ...a, scope: (a.scope ?? "precise") as AnnotationScope }));
      const overallNotes = openAnnotations.filter((a) => a.scope === "overall");
      const preciseAnnotations = openAnnotations.filter((a) => a.scope !== "overall");
      const captionEdits = targetVideoPath
        ? proj.captionEdits.filter((c) => !c.videoPath || c.videoPath === targetVideoPath)
        : proj.captionEdits;
      const openStoryboardComments = (proj.storyboardComments ?? []).filter((c) => !c.resolved);
      const allSkills = discoverAllSkills(state.activeWorkspace, true, currentHost());
      const selectedSkillDetails = proj.selectedSkills.map((id) => {
        const found = allSkills.find((s) => s.id === id);
        return found
          ? { id: found.id, name: found.name, source: found.source, skillMdPath: found.skillMdPath }
          : { id, name: id, source: "unknown", skillMdPath: "" };
      });

      const payload = {
        projectId: proj.id,
        title: proj.title,
        targetVideoPath: targetVideoPath ?? null,
        scopeMode: targetVideoPath ? "single_video" : "all_project_videos",
        mode: proj.mode,
        subtitleLang: proj.subtitleLang,
        executionMode: state.executionMode,
        modelProfile: state.modelProfile,
        selectedSkills: selectedSkillDetails,
        lockedVariationId: proj.lockedVariationId,
        finalizedFootagePath: proj.finalizedFootagePath ?? null,
        openAnnotations,
        overallNotes,
        preciseAnnotations,
        captionEdits,
        beatDiffs: proj.beatDiffs,
        openStoryboardComments,
        lastInteractionId: proj.publishMeta.lastInteractionId,
        layeredSvgPath: proj.publishMeta.layeredSvgPath,
        maskPngPath: proj.publishMeta.maskPngPath,
      };
      return makeTextResult(JSON.stringify(payload, null, 2), payload);
    },
  );

  server.registerTool(
    "register_layered_asset",
    {
      title: "Register Layered Asset",
      description:
        "Register a layered SVG or raster layer asset (and optional Gemini interactionId) in Video Studio's Layer & SVG Studio.",
      inputSchema: {
        projectId: z.string(),
        assetPath: z.string().describe("Workspace-relative path to generated .svg, .png, or .jpg asset"),
        interactionId: z.string().optional().describe("Gemini Interactions API response_id for multi-turn edits"),
        label: z.string().optional().describe("Human-readable version label"),
        openInStudio: z.boolean().optional(),
      },
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const abs = resolveSafePath(root, args.assetPath);
      if (!abs || !fs.existsSync(abs)) {
        return makeErrorResult(`Layered asset not found in workspace: ${args.assetPath}`);
      }
      const cleanRel = toPosixRel(root, abs);
      store.update((draft) => {
        discoverAndSyncProjects(draft);
        const proj =
          draft.projects[args.projectId] ??
          (draft.projects[args.projectId] = createEmptyProject(args.projectId, args.projectId, 1));
        if (cleanRel.toLowerCase().endsWith(".svg")) {
          if (!proj.svgAssets.includes(cleanRel)) proj.svgAssets.push(cleanRel);
          proj.publishMeta.layeredSvgPath = cleanRel;
        } else {
          if (!proj.thumbnails.includes(cleanRel)) proj.thumbnails.push(cleanRel);
          proj.publishMeta.selectedThumbnailPath = cleanRel;
        }
        if (args.interactionId) proj.publishMeta.lastInteractionId = args.interactionId;
        const hist = (proj.publishMeta.layerHistory ??= []);
        hist.unshift({
          id: `lyr-${Date.now().toString(36)}`,
          label: args.label || path.basename(cleanRel),
          assetPath: cleanRel,
          interactionId: args.interactionId,
          createdAt: new Date().toISOString(),
        });
        if (hist.length > 25) proj.publishMeta.layerHistory = hist.slice(0, 25);
        draft.activeProjectId = args.projectId;
        if (args.openInStudio !== false) draft.activeTab = "publish";
        draft.activeChatTask = null;
      });
      return makeTextResult(`Registered layered asset ${cleanRel} for ${args.projectId}.`);
    },
  );

function sanitizeYouTubeText(s: string): string {
  return s.replace(/>/g, "→").replace(/</g, "←");
}

  server.registerTool(
    "set_publish_draft",
    {
      title: "Populate Publish Copy & Thumbnail Options",
      description:
        "Populate Video Studio's Publish tab with generated thumbnail hook options and YouTube Shorts / Facebook Reels copy options, and optionally auto-fill the active draft fields (auto-sanitizing >/< to →/←).",
      inputSchema: {
        projectId: z.string(),
        autoFill: z.boolean().optional(),
        hookHeadline: z.string().optional(),
        title: z.string().optional(),
        description: z.string().optional(),
        chapters: z.string().optional(),
        fbCaption: z.string().optional(),
        ytPublishMode: z.enum(["draft", "schedule"]).optional(),
        ytScheduledAt: z.string().optional(),
        fbPublishMode: z.enum(["draft", "schedule"]).optional(),
        fbScheduledAt: z.string().optional(),
        scheduleTimeZone: z.string().optional(),
        thumbnailHookOptions: z.array(z.string()).optional(),
        copyOptions: z
          .array(
            z.object({
              id: z.string().optional(),
              angle: z.string(),
              hookHeadline: z.string(),
              title: z.string(),
              description: z.string(),
              chapters: z.string().optional(),
              fbCaption: z.string(),
            }),
          )
          .optional(),
        openInStudio: z.boolean().optional(),
      },
    },
    async (args) => {
      let resultMeta: Record<string, unknown> = {};
      store.update((draft) => {
        discoverAndSyncProjects(draft);
        const proj =
          draft.projects[args.projectId] ??
          (draft.projects[args.projectId] = createEmptyProject(args.projectId, args.projectId, 1));

        const normalizedCopyOptions: PublishCopyOption[] | undefined = args.copyOptions
          ? args.copyOptions.map((opt, idx) => ({
              id: opt.id?.trim() || `opt-${idx + 1}`,
              angle: opt.angle.trim(),
              hookHeadline: opt.hookHeadline.trim(),
              title: opt.title.trim(),
              description: sanitizeYouTubeText(opt.description),
              ...(opt.chapters !== undefined ? { chapters: opt.chapters } : {}),
              fbCaption: opt.fbCaption,
            }))
          : undefined;

        const hookPool = args.thumbnailHookOptions
          ? args.thumbnailHookOptions
          : normalizedCopyOptions
            ? normalizedCopyOptions.map((o) => o.hookHeadline)
            : undefined;
        const normalizedHooks = hookPool
          ? Array.from(new Set(hookPool.map((h) => h.trim()).filter(Boolean)))
          : undefined;

        if (normalizedCopyOptions) {
          proj.publishMeta.copyOptions = normalizedCopyOptions;
        }
        if (normalizedHooks) {
          proj.publishMeta.thumbnailHookOptions = normalizedHooks;
        }

        const shouldAutoFill = args.autoFill !== false;
        const firstOpt = normalizedCopyOptions?.[0];
        if (shouldAutoFill) {
          const nextHook = args.hookHeadline ?? firstOpt?.hookHeadline ?? normalizedHooks?.[0];
          const nextTitle = args.title ?? firstOpt?.title;
          const nextDesc = args.description ?? firstOpt?.description;
          const nextChapters = args.chapters ?? firstOpt?.chapters;
          const nextFb = args.fbCaption ?? firstOpt?.fbCaption;
          if (nextHook !== undefined) proj.publishMeta.hookHeadline = nextHook.trim();
          if (nextTitle !== undefined) proj.publishMeta.title = nextTitle.trim();
          if (nextDesc !== undefined) proj.publishMeta.description = sanitizeYouTubeText(nextDesc);
          if (nextChapters !== undefined) proj.publishMeta.chapters = nextChapters;
          if (nextFb !== undefined) proj.publishMeta.fbCaption = nextFb;
        }
        if (args.ytPublishMode !== undefined) proj.publishMeta.ytPublishMode = args.ytPublishMode;
        if (args.ytScheduledAt !== undefined) proj.publishMeta.ytScheduledAt = args.ytScheduledAt;
        if (args.fbPublishMode !== undefined) proj.publishMeta.fbPublishMode = args.fbPublishMode;
        if (args.fbScheduledAt !== undefined) proj.publishMeta.fbScheduledAt = args.fbScheduledAt;
        if (args.scheduleTimeZone !== undefined) proj.publishMeta.scheduleTimeZone = args.scheduleTimeZone;

        if (args.openInStudio === true) {
          draft.activeProjectId = args.projectId;
          draft.activeTab = "publish";
        }
        draft.activeChatTask = null;
        resultMeta = { ...proj.publishMeta };
      });
      return makeTextResult(
        `Updated Publish options & draft for ${args.projectId}.`,
        { projectId: args.projectId, publishMeta: resultMeta },
      );
    },
  );

  server.registerTool(
    "mark_annotations_resolved",
    {
      title: "Mark Video Studio Annotations Resolved",
      description: "Mark one or more Video Studio annotations as resolved after implementing the requested edits.",
      inputSchema: {
        projectId: z.string(),
        annotationIds: z.array(z.string()),
      },
    },
    async (args) => {
      let count = 0;
      store.update((draft) => {
        const proj = draft.projects[args.projectId];
        if (!proj) return;
        const idSet = new Set(args.annotationIds);
        for (const ann of proj.annotations) {
          if (idSet.has(ann.id) && !ann.resolved) {
            ann.resolved = true;
            count++;
          }
        }
        for (const sc of proj.storyboardComments ?? []) {
          if (idSet.has(sc.id) && !sc.resolved) {
            sc.resolved = true;
            count++;
          }
        }
        draft.activeChatTask = null;
      });
      return makeTextResult(`Marked ${count} annotation(s) resolved on ${args.projectId}.`);
    },
  );

  // 3. App-Only Tools (UI <-> Server only, hidden from model)
  const appMeta = { ui: { resourceUri: APP_URI, visibility: ["app" as const] } };

  registerAppTool(
    server,
    "app_set_chat_task",
    {
      description: "Track or clear an active same-chat agent task to prevent overlapping triggers.",
      inputSchema: { label: z.string().nullable() },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        draft.activeChatTask = args.label
          ? { label: args.label, startedAt: new Date().toISOString() }
          : null;
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_get_bootstrap",
    {
      description: "Fetch full Video Studio state, discovered projects, skills catalog, and local media credentials.",
      inputSchema: { includePluginSkills: z.boolean().optional() },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        discoverAndSyncProjects(draft);
      });
      const skills = discoverAllSkills(state.activeWorkspace, args.includePluginSkills ?? true, currentHost());
      const workspaceUsage = getWorkspaceCleanupUsage(state.activeWorkspace);
      const data = {
        state,
        skills,
        host: currentHost(),
        workspaceUsage,
        mediaBaseUrl: media.baseUrl,
        mediaToken: media.token,
      };
      return makeTextResult("ok", data);
    },
  );

  registerAppTool(
    server,
    "app_set_workspace",
    {
      description: "Switch active workspace folder and rescan projects and skills.",
      inputSchema: { workspacePath: z.string() },
      _meta: appMeta,
    },
    async (args) => {
      const resolved = expandHomeDir(args.workspacePath);
      const createdDirs = ensureWorkspaceStructure(resolved);
      const state = store.update((draft) => {
        draft.activeWorkspace = resolved;
        draft.activeProjectId = "";
        draft.activeVideoPath = undefined;
        draft.activeStoryboardPath = undefined;
        discoverAndSyncProjects(draft);
      });
      media.resetWatchers(resolved);
      const skills = discoverAllSkills(resolved, true);
      const workspaceUsage = getWorkspaceCleanupUsage(resolved);
      return makeTextResult("ok", { state, skills, workspaceUsage, createdDirs });
    },
  );

  registerAppTool(
    server,
    "app_select_project",
    {
      description: "Select active project and tab.",
      inputSchema: {
        projectId: z.string(),
        tab: z.enum(["ingest", "watch", "storyboard", "qc", "publish"]).optional(),
        videoPath: z.string().optional(),
        compareVideoPath: z.string().optional(),
        storyboardPath: z.string().optional(),
        seekSec: z.number().optional(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        if (draft.projects[args.projectId]) {
          draft.activeProjectId = args.projectId;
          const p = draft.projects[args.projectId];
          draft.activeVideoPath =
            args.videoPath ||
            p.masterVideos[0] ||
            p.colorSyncFiles[0] ||
            p.rawFiles[0] ||
            p.previewVideos[0];
          draft.activeStoryboardPath = args.storyboardPath || p.storyboards[0]?.htmlPath;
        }
        if (args.compareVideoPath !== undefined) {
          draft.compareVideoPath = args.compareVideoPath || undefined;
        }
        if (args.tab) draft.activeTab = args.tab;
        if (typeof args.seekSec === "number") draft.requestedSeekSec = Math.max(0, args.seekSec);
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_create_project",
    {
      description: "Create a new empty project bucket in Video Studio.",
      inputSchema: {
        id: z.string(),
        title: z.string(),
        mode: z.number().int().min(1).max(6).optional(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const cleanId = args.id.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || `proj_${Date.now()}`;
      const curRoot = store.getState().activeWorkspace;
      const detectedWorkflowSkills = discoverAllSkills(curRoot, true)
        .filter((s) => /video-creation-workflow/i.test(s.id))
        .map((s) => s.id);
      const state = store.update((draft) => {
        const mode = (args.mode as VideoModeId) || 1;
        if (!draft.projects[cleanId]) {
          draft.projects[cleanId] = createEmptyProject(
            cleanId,
            args.title || cleanId,
            mode,
            detectedWorkflowSkills,
          );
        }
        draft.activeProjectId = cleanId;
        draft.activeTab = "ingest";
      });
      return makeTextResult("ok", { state, createdId: cleanId });
    },
  );

  registerAppTool(
    server,
    "app_update_project_config",
    {
      description: "Update project mode, subtitle language, selected skills, executionMode, modelProfile, or publish metadata.",
      inputSchema: {
        projectId: z.string(),
        mode: z.number().int().min(1).max(6).optional(),
        subtitleLang: z.string().optional(),
        selectedSkills: z.array(z.string()).optional(),
        applyModeDefaultSkills: z.boolean().optional(),
        executionMode: z.enum(["single", "turbo"]).optional(),
        modelProfile: z.enum(["auto_orchestrator", "smart", "inherit", "fast"]).optional(),
        lockedVariationId: z.string().optional(),
        finalizedFootagePath: z.string().optional(),
        publishMeta: z
          .object({
            title: z.string().optional(),
            description: z.string().optional(),
            chapters: z.string().optional(),
            visibility: z.enum(["Private", "Unlisted", "Public"]).optional(),
            audience: z.enum(["Not made for kids", "Made for kids"]).optional(),
            fbCaption: z.string().optional(),
            hookHeadline: z.string().optional(),
            speakerRefPath: z.string().optional(),
            brollRefPath: z.string().optional(),
            selectedThumbnailPath: z.string().optional(),
            ytPublishMode: z.enum(["draft", "schedule"]).optional(),
            ytScheduledAt: z.string().optional(),
            fbPublishMode: z.enum(["draft", "schedule"]).optional(),
            fbScheduledAt: z.string().optional(),
            scheduleTimeZone: z.string().optional(),
            thumbnailHookOptions: z.array(z.string()).optional(),
            copyOptions: z
              .array(
                z.object({
                  id: z.string(),
                  angle: z.string(),
                  hookHeadline: z.string(),
                  title: z.string(),
                  description: z.string(),
                  chapters: z.string().optional(),
                  fbCaption: z.string(),
                }),
              )
              .optional(),
          })
          .optional(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        if (args.executionMode) draft.executionMode = args.executionMode as ExecutionMode;
        if (args.modelProfile) draft.modelProfile = args.modelProfile as ModelProfile;
        const proj = draft.projects[args.projectId];
        if (!proj) return;
        if (args.mode) {
          proj.mode = args.mode as VideoModeId;
          if (args.applyModeDefaultSkills) {
            proj.selectedSkills = [...MODE_SKILL_DEFAULTS[proj.mode]];
          }
        }
        if (args.subtitleLang !== undefined) proj.subtitleLang = args.subtitleLang;
        if (args.selectedSkills) proj.selectedSkills = Array.from(new Set(args.selectedSkills));
        if (args.lockedVariationId !== undefined) proj.lockedVariationId = args.lockedVariationId;
        if (args.finalizedFootagePath !== undefined) {
          proj.finalizedFootagePath = args.finalizedFootagePath || undefined;
          draft.compareVideoPath = undefined;
        }
        if (args.publishMeta) {
          proj.publishMeta = { ...proj.publishMeta, ...args.publishMeta };
        }
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_set_theme",
    {
      description: "Update Video Studio surface theme (auto/dark/light) and color accent.",
      inputSchema: {
        themeSurface: z.enum(["auto", "dark", "light"]).optional(),
        themeAccent: z
          .enum(["antigravity", "orange", "amber", "cobalt", "emerald", "crimson", "mono"])
          .optional(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        if (args.themeSurface) draft.themeSurface = args.themeSurface as ThemeSurface;
        if (args.themeAccent) draft.themeAccent = args.themeAccent as ThemeAccent;
        draft.themeCustomized = !(draft.themeSurface === "auto" && draft.themeAccent === "antigravity");
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_save_skill_preset",
    {
      description: "Save a custom named skill preset.",
      inputSchema: { name: z.string(), skills: z.array(z.string()), mode: z.number().int().min(1).max(6).optional() },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        const id = `custom-${args.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
        draft.skillPresets.push({
          id,
          name: args.name.trim(),
          mode: args.mode as VideoModeId | undefined,
          skills: Array.from(new Set(args.skills)),
          builtIn: false,
        });
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_delete_skill_preset",
    {
      description: "Delete a custom skill preset.",
      inputSchema: { presetId: z.string() },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        draft.skillPresets = draft.skillPresets.filter((p) => p.builtIn || p.id !== args.presetId);
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_refresh_skills",
    {
      description: "Rescan workspace, global, and plugin skills on disk.",
      inputSchema: { includePluginSkills: z.boolean().optional() },
      _meta: appMeta,
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const skills = discoverAllSkills(root, args.includePluginSkills ?? true, currentHost());
      return makeTextResult("ok", { skills });
    },
  );

  registerAppTool(
    server,
    "app_probe_media",
    {
      description: "Run ffprobe audit on one or more workspace-relative media files.",
      inputSchema: { projectId: z.string(), paths: z.array(z.string()) },
      _meta: appMeta,
    },
    async (args) => {
      const workspaceRoot = store.getState().activeWorkspace;
      const results: Record<string, unknown> = {};
      for (const rel of args.paths) {
        const p = await probeMedia(workspaceRoot, rel);
        if (p) results[rel] = p;
      }
      const state = store.update((draft) => {
        const proj = draft.projects[args.projectId];
        if (!proj) return;
        for (const [k, v] of Object.entries(results)) {
          proj.probes[k] = v as NonNullable<Awaited<ReturnType<typeof probeMedia>>>;
        }
      });
      return makeTextResult("ok", { state, probes: results });
    },
  );

  registerAppTool(
    server,
    "app_import_local_file",
    {
      description: "Copy or move an existing local macOS file into a workspace folder (e.g., raw_footage/) without buffering in browser memory.",
      inputSchema: {
        sourceAbsPath: z.string(),
        targetDir: z.string().default("raw_footage"),
        operation: z.enum(["copy", "move"]).default("copy"),
        projectId: z.string().optional(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const src = expandHomeDir(args.sourceAbsPath);
      if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
        return makeErrorResult(`Source file not found: ${src}`);
      }
      if (!/\.(mp4|mov|mkv|webm|mp3|wav|m4a|aac|jpg|jpeg|png|webp|svg|md|txt|json|html|css|pdf)$/i.test(src)) {
        return makeErrorResult(`Unsupported file extension: ${path.basename(src)}`);
      }
      const workspaceRoot = store.getState().activeWorkspace;
      const targetDirClean = args.targetDir.replace(/^\/+|\/+$/g, "") || "raw_footage";
      const destDirAbs = resolveSafePath(workspaceRoot, targetDirClean);
      if (!destDirAbs) return makeErrorResult(`Invalid target directory: ${targetDirClean}`);
      fs.mkdirSync(destDirAbs, { recursive: true });

      let filename = path.basename(src);
      let destAbs = resolveSafePath(workspaceRoot, path.join(targetDirClean, filename));
      if (!destAbs) return makeErrorResult("Invalid target filename");

      if (fs.existsSync(destAbs)) {
        const ext = path.extname(filename);
        const stem = path.basename(filename, ext);
        let idx = 2;
        while (fs.existsSync(destAbs)) {
          filename = `${stem}_${idx}${ext}`;
          destAbs = resolveSafePath(workspaceRoot, path.join(targetDirClean, filename))!;
          idx++;
        }
      }

      if (args.operation === "move") {
        try {
          fs.renameSync(src, destAbs);
        } catch {
          fs.copyFileSync(src, destAbs);
          fs.unlinkSync(src);
        }
      } else {
        fs.copyFileSync(src, destAbs);
      }

      const relPath = toPosixRel(workspaceRoot, destAbs);
      const isMedia = /\.(mp4|mov|mkv|webm|mp3|wav|m4a|aac)$/i.test(relPath);
      const probe = isMedia ? await probeMedia(workspaceRoot, relPath) : null;
      const state = store.update((draft) => {
        discoverAndSyncProjects(draft);
        const pid = args.projectId || draft.activeProjectId;
        if (pid && draft.projects[pid]) {
          if (relPath.startsWith("raw_footage/") && !draft.projects[pid].rawFiles.includes(relPath)) {
            draft.projects[pid].rawFiles.push(relPath);
          }
          if (probe) draft.projects[pid].probes[relPath] = probe;
        }
        if (/\.(mp4|mov|mkv|webm)$/i.test(relPath)) {
          draft.activeVideoPath = relPath;
        }
      });
      return makeTextResult("ok", { state, relPath, probe });
    },
  );

  registerAppTool(
    server,
    "app_get_timeline_data",
    {
      description: "Load parsed segment offsets, A/B cutaways, captions, and foley cues for a project.",
      inputSchema: { projectId: z.string() },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.getState();
      const proj = state.projects[args.projectId];
      if (!proj) return makeErrorResult(`Project not found: ${args.projectId}`);
      const timeline = loadProjectTimeline(state.activeWorkspace, proj);
      return makeTextResult("ok", { timeline });
    },
  );

  registerAppTool(
    server,
    "app_save_annotation",
    {
      description: "Save a new overall video note or precise timestamp, range, or spatially pinned annotation.",
      inputSchema: {
        projectId: z.string(),
        videoPath: z.string(),
        scope: z.enum(["precise", "overall"]).optional(),
        timeSec: z.number().optional(),
        endSec: z.number().optional(),
        tag: z.enum(["general", "cut", "hide_broll", "diagram", "caption", "audio", "zoom", "glitch"]),
        note: z.string(),
        spatial: z
          .object({
            kind: z.enum(["pin", "box", "arrow"]),
            x: z.number(),
            y: z.number(),
            w: z.number().optional(),
            h: z.number().optional(),
            x2: z.number().optional(),
            y2: z.number().optional(),
            px: z.object({
              x: z.number(),
              y: z.number(),
              w: z.number().optional(),
              h: z.number().optional(),
              x2: z.number().optional(),
              y2: z.number().optional(),
            }),
          })
          .optional(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const current = store.getState();
      const proj = current.projects[args.projectId];
      if (!proj) return makeErrorResult(`Project not found: ${args.projectId}`);
      const isOverall = args.scope === "overall";
      const t = isOverall ? 0 : (args.timeSec ?? 0);
      const timeline = isOverall ? null : loadProjectTimeline(current.activeWorkspace, proj);
      const rawTimeSec = isOverall || !timeline ? undefined : mapEditToRaw(t, timeline.segments);
      const rawEndSec =
        !isOverall && timeline && args.endSec !== undefined
          ? mapEditToRaw(args.endSec, timeline.segments)
          : undefined;

      const newAnn: VideoAnnotation = {
        id: `ann-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        videoPath: args.videoPath,
        scope: isOverall ? "overall" : "precise",
        timeSec: Number(t.toFixed(3)),
        endSec: !isOverall && args.endSec !== undefined ? Number(args.endSec.toFixed(3)) : undefined,
        rawTimeSec,
        rawEndSec,
        frameNumber: isOverall ? 0 : Math.round(t * 30),
        tag: args.tag as AnnotationTag,
        note: args.note.trim(),
        spatial: isOverall ? undefined : (args.spatial as SpatialOverlay | undefined),
        resolved: false,
        createdAt: new Date().toISOString(),
      };

      const state = store.update((draft) => {
        draft.projects[args.projectId]?.annotations.push(newAnn);
      });
      return makeTextResult("ok", { state, annotation: newAnn });
    },
  );

  registerAppTool(
    server,
    "app_delete_annotation",
    {
      description: "Delete an annotation by ID.",
      inputSchema: { projectId: z.string(), annotationId: z.string() },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (p) p.annotations = p.annotations.filter((a) => a.id !== args.annotationId);
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_toggle_annotation_resolved",
    {
      description: "Toggle resolved status on an annotation.",
      inputSchema: { projectId: z.string(), annotationId: z.string() },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        const ann = draft.projects[args.projectId]?.annotations.find((a) => a.id === args.annotationId);
        if (ann) ann.resolved = !ann.resolved;
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_save_caption_edit",
    {
      description: "Save an inline caption wording or highlight edit diff.",
      inputSchema: {
        projectId: z.string(),
        videoPath: z.string().optional(),
        index: z.number().int(),
        editStart: z.number(),
        editEnd: z.number(),
        originalText: z.string(),
        newText: z.string(),
        originalHl: z.string().optional(),
        newHl: z.string().optional(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (!p) return;
        const targetVp = args.videoPath || "";
        p.captionEdits = p.captionEdits.filter(
          (c) => !(c.index === args.index && (c.videoPath || "") === targetVp),
        );
        if (args.newText !== args.originalText || (args.newHl || "") !== (args.originalHl || "")) {
          p.captionEdits.push({
            id: `cap-${args.index}-${targetVp ? targetVp.slice(-12) : "proj"}`,
            videoPath: args.videoPath,
            index: args.index,
            editStart: args.editStart,
            editEnd: args.editEnd,
            originalText: args.originalText,
            newText: args.newText,
            originalHl: args.originalHl,
            newHl: args.newHl,
            updatedAt: new Date().toISOString(),
          });
        }
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_save_beat_diff",
    {
      description: "Save an edited storyboard beat plan diff for a variation.",
      inputSchema: {
        projectId: z.string(),
        variationId: z.string(),
        beatKey: z.string(),
        originalPlan: z.string(),
        updatedPlan: z.string(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (!p) return;
        p.beatDiffs = p.beatDiffs.filter(
          (b) => !(b.variationId === args.variationId && b.beatKey === args.beatKey),
        );
        if (args.updatedPlan.trim() !== args.originalPlan.trim()) {
          p.beatDiffs.push({
            id: `beat-${args.variationId}-${args.beatKey}`,
            variationId: args.variationId,
            beatKey: args.beatKey,
            originalPlan: args.originalPlan,
            updatedPlan: args.updatedPlan,
            updatedAt: new Date().toISOString(),
          });
        }
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_run_quick_qc",
    {
      description:
        "Run automated ffprobe cadence, B-frame, bitrate, and LUFS QC check on a video (full video or a selected startSec..endSec range).",
      inputSchema: {
        projectId: z.string(),
        videoPath: z.string(),
        startSec: z.number().min(0).optional(),
        endSec: z.number().min(0).optional(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const range =
        args.startSec !== undefined || args.endSec !== undefined
          ? { startSec: args.startSec, endSec: args.endSec }
          : undefined;
      const report = await runQuickQcAudit(root, args.videoPath, range);
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (p) p.qcReport = report;
      });
      return makeTextResult("ok", { state, qcReport: report });
    },
  );

  registerAppTool(
    server,
    "app_get_storyboard_json",
    {
      description: "Read and parse *_storyboard.json metadata and beat plans.",
      inputSchema: { jsonPath: z.string() },
      _meta: appMeta,
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const abs = resolveSafePath(root, args.jsonPath);
      if (!abs || !fs.existsSync(abs)) {
        return makeErrorResult(`Storyboard JSON not found: ${args.jsonPath}`);
      }
      const parsed = JSON.parse(fs.readFileSync(abs, "utf-8")) as Record<string, unknown>;
      return makeTextResult("ok", { storyboard: parsed });
    },
  );

  const openInFileManager = async (absTarget: string, selectFile: boolean) => {
    if (process.platform === "darwin") {
      await execFileAsync("open", selectFile ? ["-R", absTarget] : [absTarget], { timeout: 5000 });
    } else if (process.platform === "win32") {
      await execFileAsync("explorer.exe", selectFile ? [`/select,${absTarget}`] : [absTarget], {
        timeout: 5000,
      });
    } else {
      await execFileAsync("xdg-open", [selectFile ? path.dirname(absTarget) : absTarget], {
        timeout: 5000,
      });
    }
  };

  registerAppTool(
    server,
    "app_reveal_in_finder",
    {
      description: "Reveal a workspace file or open a workspace folder in the system file manager.",
      inputSchema: {
        relPath: z.string(),
        isDir: z.boolean().optional(),
        createIfMissing: z.boolean().optional(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const cleanRel = args.relPath.replace(/^\/+|\/+$/g, "");
      const abs = resolveSafePath(root, cleanRel);
      if (!abs) {
        return makeErrorResult(`Invalid workspace path: ${args.relPath}`);
      }
      if (args.isDir) {
        if (!fs.existsSync(abs)) {
          if (args.createIfMissing && ALLOWED_ASSET_ROOTS.some((p) => `${cleanRel}/`.startsWith(p))) {
            fs.mkdirSync(abs, { recursive: true });
          } else {
            return makeErrorResult(`Folder not found in workspace: ${cleanRel}`);
          }
        }
        try {
          await openInFileManager(abs, false);
          return makeTextResult("ok", { revealed: abs, isDir: true });
        } catch (err) {
          return makeErrorResult(`File manager open failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (!fs.existsSync(abs)) {
        return makeErrorResult(`File not found in workspace: ${args.relPath}`);
      }
      try {
        await openInFileManager(abs, true);
        return makeTextResult("ok", { revealed: abs });
      } catch (err) {
        return makeErrorResult(`File manager reveal failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  registerAppTool(
    server,
    "app_create_editable_svg_from_thumbnail",
    {
      description:
        "Create a 1080x1920 multi-layer editable SVG composition from an existing thumbnail/frame or clean Editorial Light backdrop.",
      inputSchema: {
        projectId: z.string(),
        sourceImageRelPath: z.string().optional(),
        hookHeadline: z.string().optional(),
        outputRelPath: z.string().optional(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const stateSnapshot = store.getState();
      const root = stateSnapshot.activeWorkspace;
      const proj = stateSnapshot.projects[args.projectId];
      if (!proj) return makeErrorResult(`Project not found: ${args.projectId}`);

      const relDest =
        args.outputRelPath || path.join("export", "thumbnails", `${args.projectId}_layered.svg`);
      const absDest = resolveSafePath(root, relDest);
      if (!absDest || !relDest.toLowerCase().endsWith(".svg")) {
        return makeErrorResult("Invalid output .svg path");
      }
      fs.mkdirSync(path.dirname(absDest), { recursive: true });

      let bgMarkup = `<rect x="0" y="0" width="1080" height="1920" fill="url(#paperGrad)"/>`;
      const srcCandidate =
        args.sourceImageRelPath ||
        proj.publishMeta.selectedThumbnailPath ||
        proj.publishMeta.speakerRefPath ||
        proj.thumbnails[0];
      if (srcCandidate) {
        const absSrc = resolveSafePath(root, srcCandidate);
        if (absSrc && fs.existsSync(absSrc) && /\.(jpg|jpeg|png|webp)$/i.test(absSrc)) {
          const ext = path.extname(absSrc).toLowerCase();
          const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
          const b64 = fs.readFileSync(absSrc).toString("base64");
          bgMarkup = `<image href="data:${mime};base64,${b64}" x="0" y="0" width="1080" height="1920" preserveAspectRatio="xMidYMid slice"/>`;
        }
      }

      const rawHook = (args.hookHeadline || proj.publishMeta.hookHeadline || proj.title || "Video Hook")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
      const subLine = `Option ${proj.mode} · ${proj.subtitleLang}`
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

      const svgDoc = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920" width="1080" height="1920">
  <defs>
    <linearGradient id="paperGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1E293B"/>
      <stop offset="100%" stop-color="#0F172A"/>
    </linearGradient>
    <linearGradient id="topScrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0B0E13" stop-opacity="0.82"/>
      <stop offset="55%" stop-color="#0B0E13" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#0B0E13" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <g id="layer-bg" data-layer-name="Background Base">
    ${bgMarkup}
  </g>
  <g id="layer-scrim" data-layer-name="Top Title Scrim">
    <rect x="0" y="0" width="1080" height="720" fill="url(#topScrim)"/>
  </g>
  <g id="layer-badge" data-layer-name="Accent Pill">
    <rect x="380" y="210" width="320" height="58" rx="29" fill="#EA580C"/>
    <text x="540" y="248" text-anchor="middle" fill="#FFFFFF" font-family="Google Sans, system-ui, -apple-system, sans-serif" font-size="28" font-weight="700" letter-spacing="2">BREAKDOWN</text>
  </g>
  <g id="layer-headline" data-layer-name="Hook Headline">
    <text x="540" y="370" text-anchor="middle" fill="#FFFFFF" font-family="Google Sans, system-ui, -apple-system, sans-serif" font-size="84" font-weight="800">${rawHook}</text>
  </g>
  <g id="layer-subtext" data-layer-name="Subtitle Line">
    <text x="540" y="452" text-anchor="middle" fill="#FDE68A" font-family="Google Sans, system-ui, -apple-system, sans-serif" font-size="38" font-weight="600">${subLine}</text>
  </g>
</svg>
`;
      fs.writeFileSync(absDest, svgDoc, "utf-8");
      const cleanRel = toPosixRel(root, absDest);

      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (!p) return;
        if (!p.svgAssets.includes(cleanRel)) p.svgAssets.push(cleanRel);
        p.publishMeta.layeredSvgPath = cleanRel;
      });
      return makeTextResult("ok", { state, relPath: cleanRel });
    },
  );

  registerAppTool(
    server,
    "app_update_layer_meta",
    {
      description: "Update active layered SVG path, interaction ID, or mask PNG path.",
      inputSchema: {
        projectId: z.string(),
        layeredSvgPath: z.string().optional(),
        lastInteractionId: z.string().optional(),
        maskPngPath: z.string().optional(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (!p) return;
        if (args.layeredSvgPath !== undefined) p.publishMeta.layeredSvgPath = args.layeredSvgPath;
        if (args.lastInteractionId !== undefined) p.publishMeta.lastInteractionId = args.lastInteractionId;
        if (args.maskPngPath !== undefined) p.publishMeta.maskPngPath = args.maskPngPath;
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_save_storyboard_comment",
    {
      description: "Save a direct comment on an HTML storyboard or specific variation/beat.",
      inputSchema: {
        projectId: z.string(),
        storyboardPath: z.string(),
        variationId: z.string().optional(),
        beatKey: z.string().optional(),
        comment: z.string(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (!p) return;
        (p.storyboardComments ??= []).push({
          id: `sb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          storyboardPath: args.storyboardPath,
          variationId: args.variationId,
          beatKey: args.beatKey,
          comment: args.comment.trim(),
          resolved: false,
          createdAt: new Date().toISOString(),
        });
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_toggle_storyboard_comment_resolved",
    {
      description: "Toggle resolved status on a storyboard comment.",
      inputSchema: { projectId: z.string(), commentId: z.string() },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        const c = draft.projects[args.projectId]?.storyboardComments?.find(
          (x) => x.id === args.commentId,
        );
        if (c) c.resolved = !c.resolved;
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_delete_storyboard_comment",
    {
      description: "Delete a storyboard comment.",
      inputSchema: { projectId: z.string(), commentId: z.string() },
      _meta: appMeta,
    },
    async (args) => {
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (p) {
          p.storyboardComments = (p.storyboardComments ?? []).filter((c) => c.id !== args.commentId);
        }
      });
      return makeTextResult("ok", { state });
    },
  );

  registerAppTool(
    server,
    "app_delete_asset",
    {
      description:
        "Safely delete a completed or unnecessary media/reference/scratch/export file inside allowed asset folders.",
      inputSchema: { projectId: z.string(), relPath: z.string() },
      _meta: appMeta,
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const cleanRel = args.relPath.replace(/^\/+/, "");
      if (!ALLOWED_ASSET_ROOTS.some((prefix) => cleanRel.startsWith(prefix))) {
        return makeErrorResult(
          `Refused delete: path must reside under ${ALLOWED_ASSET_ROOTS.join(", ")}.`,
        );
      }
      const abs = resolveSafePath(root, cleanRel);
      if (!abs || !fs.existsSync(abs)) {
        return makeErrorResult(`Asset not found: ${cleanRel}`);
      }
      const stat = fs.statSync(abs);
      if (!stat.isFile()) {
        return makeErrorResult(`Only individual files can be deleted here: ${cleanRel}`);
      }
      try {
        fs.unlinkSync(abs);
      } catch (err) {
        return makeErrorResult(`Failed to delete ${cleanRel}: ${err instanceof Error ? err.message : String(err)}`);
      }

      const state = store.update((draft) => {
        for (const p of Object.values(draft.projects)) {
          p.rawFiles = p.rawFiles.filter((x) => x !== cleanRel);
          p.assetFiles = (p.assetFiles ?? []).filter((x) => x !== cleanRel);
          p.referenceFiles = (p.referenceFiles ?? []).filter((x) => x !== cleanRel);
          p.colorSyncFiles = p.colorSyncFiles.filter((x) => x !== cleanRel);
          p.masterVideos = p.masterVideos.filter((x) => x !== cleanRel);
          p.previewVideos = p.previewVideos.filter((x) => x !== cleanRel);
          p.thumbnails = p.thumbnails.filter((x) => x !== cleanRel);
          p.svgAssets = p.svgAssets.filter((x) => x !== cleanRel);
          p.contactSheets = p.contactSheets.filter((x) => x !== cleanRel);
          delete p.probes[cleanRel];
          if (p.publishMeta.selectedThumbnailPath === cleanRel) p.publishMeta.selectedThumbnailPath = undefined;
          if (p.publishMeta.layeredSvgPath === cleanRel) p.publishMeta.layeredSvgPath = undefined;
          if (p.publishMeta.speakerRefPath === cleanRel) p.publishMeta.speakerRefPath = undefined;
          if (p.publishMeta.brollRefPath === cleanRel) p.publishMeta.brollRefPath = undefined;
        }
        if (draft.activeVideoPath === cleanRel) draft.activeVideoPath = undefined;
        if (draft.compareVideoPath === cleanRel) draft.compareVideoPath = undefined;
        if (draft.activeStoryboardPath === cleanRel) draft.activeStoryboardPath = undefined;
        discoverAndSyncProjects(draft);
      });
      media.broadcastEvent("workspace_changed", { deleted: cleanRel });
      const workspaceUsage = getWorkspaceCleanupUsage(root);
      return makeTextResult("ok", { state, deleted: cleanRel, workspaceUsage });
    },
  );

  registerAppTool(
    server,
    "app_clean_scratch",
    {
      description:
        "Clean completed temporary build intermediates (render chunks, frame JPEGs, wav mixes, base mp4s) inside a project's scratch directory while keeping thumb_refs, layers, and offsets.",
      inputSchema: {
        projectId: z.string(),
        mode: z.enum(["caches", "all"]).default("caches"),
      },
      _meta: appMeta,
    },
    async (args) => {
      const cur = store.getState();
      const root = cur.activeWorkspace;
      const proj = cur.projects[args.projectId];
      if (!proj) return makeErrorResult(`Project not found: ${args.projectId}`);
      const scratchRel = proj.scratchDirRel;
      if (!scratchRel || !scratchRel.startsWith("scratch/")) {
        return makeTextResult("ok", { state: cur, freedBytes: 0, removedCount: 0 });
      }
      const scratchAbs = resolveSafePath(root, scratchRel);
      if (!scratchAbs || !fs.existsSync(scratchAbs)) {
        return makeTextResult("ok", { state: cur, freedBytes: 0, removedCount: 0 });
      }

      let freedBytes = 0;
      let removedCount = 0;
      const cacheDirs = new Set([
        "render_chunks",
        "full_frames",
        "preview_frames",
        "segs",
        "full_segs",
        "mid_segs",
        "zoom_segs",
      ]);

      const countDirSize = (dir: string): number => {
        let sum = 0;
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, e.name);
          if (e.isDirectory()) sum += countDirSize(p);
          else if (e.isFile()) sum += fs.statSync(p).size;
        }
        return sum;
      };

      if (args.mode === "all") {
        freedBytes = countDirSize(scratchAbs);
        fs.rmSync(scratchAbs, { recursive: true, force: true });
        removedCount = 1;
      } else {
        for (const entry of fs.readdirSync(scratchAbs, { withFileTypes: true })) {
          const full = path.join(scratchAbs, entry.name);
          if (entry.isDirectory() && cacheDirs.has(entry.name)) {
            freedBytes += countDirSize(full);
            fs.rmSync(full, { recursive: true, force: true });
            removedCount++;
          } else if (
            entry.isFile() &&
            (/^(audio_|foley_|base_|full_base|probe_|trimmed_|full_trimmed|full_master)/.test(entry.name) ||
              entry.name.endsWith("_colorsync_rec709.mov"))
          ) {
            freedBytes += fs.statSync(full).size;
            fs.unlinkSync(full);
            removedCount++;
          }
        }
      }

      const state = store.update((draft) => {
        discoverAndSyncProjects(draft);
      });
      const workspaceUsage = getWorkspaceCleanupUsage(root);
      return makeTextResult("ok", { state, freedBytes, removedCount, workspaceUsage });
    },
  );

  registerAppTool(
    server,
    "app_clean_workspace",
    {
      description:
        "Safely clear selected workspace data buckets (scratch, raw_footage, export, temp_misc, reference) while preserving plugin files, skills, reusable scripts, fonts, audio SFX, styles, and templates.",
      inputSchema: {
        targets: z
          .array(z.enum(["scratch", "raw_footage", "export", "temp_misc", "reference"]))
          .min(1),
        pruneEmptyProjects: z.boolean().optional(),
      },
      _meta: appMeta,
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      let resultData: {
        freedBytes: number;
        removedCount: number;
        removedProjects: string[];
        workspaceUsage: WorkspaceBucketUsage[];
      } = {
        freedBytes: 0,
        removedCount: 0,
        removedProjects: [],
        workspaceUsage: [],
      };
      const state = store.update((draft) => {
        resultData = cleanWorkspaceBuckets(
          root,
          args.targets as WorkspaceCleanupBucketId[],
          draft,
          args.pruneEmptyProjects ?? true,
        );
      });
      media.broadcastEvent("workspace_changed", { cleanedWorkspace: args.targets });
      return makeTextResult("ok", {
        state,
        ...resultData,
      });
    },
  );

  const shutdown = async () => {
    await media.close();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("[video-studio] Fatal server error:", err);
  process.exit(1);
});
