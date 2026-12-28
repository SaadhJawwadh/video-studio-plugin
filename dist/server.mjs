// server/index.ts
import { execFile as execFile4 } from "node:child_process";
import fs7 from "node:fs";
import os3 from "node:os";
import path6 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
import { promisify as promisify4 } from "node:util";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// server/mediaServer.ts
import { execFile as execFile2, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs3 from "node:fs";
import http from "node:http";
import path3 from "node:path";
import { promisify as promisify2 } from "node:util";

// server/workspace.ts
import { execFile } from "node:child_process";
import fs2 from "node:fs";
import os from "node:os";
import path2 from "node:path";
import { promisify } from "node:util";

// server/state.ts
import fs from "node:fs";
import path from "node:path";
var MODE_SKILL_DEFAULTS = {
  1: ["gemini-frontend-design", "visual-explainer-mastery"],
  2: ["gemini-frontend-design", "visual-explainer-mastery", "unslop"],
  3: ["lemo-opuscar", "reanimate", "visual-explainer-mastery"],
  4: ["visual-explainer-mastery", "comic-explainer-pipeline"],
  5: ["instagram-edits-automation", "reanimate"],
  6: ["opus-video-skills", "unslop"]
};
var BUILTIN_PRESETS = [
  {
    id: "preset-mode-1",
    name: "Mode 1 \xB7 Editorial Light Explainer",
    mode: 1,
    skills: MODE_SKILL_DEFAULTS[1],
    builtIn: true
  },
  {
    id: "preset-mode-2",
    name: "Mode 2 \xB7 Split-Stage Screen Tutorial",
    mode: 2,
    skills: MODE_SKILL_DEFAULTS[2],
    builtIn: true
  },
  {
    id: "preset-mode-3",
    name: "Mode 3 \xB7 Sculptural 3D & Hybrid",
    mode: 3,
    skills: MODE_SKILL_DEFAULTS[3],
    builtIn: true
  },
  {
    id: "preset-mode-4",
    name: "Mode 4 \xB7 Wall Sketch & Cobalt CAD",
    mode: 4,
    skills: MODE_SKILL_DEFAULTS[4],
    builtIn: true
  },
  {
    id: "preset-mode-5",
    name: "Mode 5 \xB7 Music & Lyric Story Reel",
    mode: 5,
    skills: MODE_SKILL_DEFAULTS[5],
    builtIn: true
  },
  {
    id: "preset-mode-6",
    name: "Mode 6 \xB7 Documentary & Interview Cinema",
    mode: 6,
    skills: MODE_SKILL_DEFAULTS[6],
    builtIn: true
  }
];
function createEmptyProject(id, title, mode = 1, extraDefaultSkills = []) {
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
    selectedSkills: Array.from(/* @__PURE__ */ new Set([...extraDefaultSkills, ...MODE_SKILL_DEFAULTS[mode]])),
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
      hookHeadline: ""
    },
    probes: {}
  };
}
function defaultStudioState(defaultWorkspace) {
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
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
var StateStore = class {
  statePath;
  state;
  listeners = /* @__PURE__ */ new Set();
  constructor(dataDir, defaultWorkspace) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.statePath = path.join(dataDir, "state.json");
    this.state = this.loadFromDisk(defaultWorkspace);
  }
  loadFromDisk(defaultWorkspace) {
    if (!fs.existsSync(this.statePath)) {
      const initial = defaultStudioState(defaultWorkspace);
      this.writeAtomic(initial);
      return initial;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.statePath, "utf-8"));
      const base = defaultStudioState(defaultWorkspace);
      const mergedPresets = mergePresets(raw.skillPresets);
      const projects = raw.projects ?? {};
      for (const proj of Object.values(projects)) {
        proj.svgAssets = proj.svgAssets ?? [];
        proj.assetFiles = proj.assetFiles ?? [];
        proj.referenceFiles = proj.referenceFiles ?? [];
        proj.storyboardComments = proj.storyboardComments ?? [];
        const pm = proj.publishMeta;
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
          scheduleTimeZone: pm?.scheduleTimeZone ?? ""
        };
      }
      const themeSurface = raw.themeSurface || "auto";
      const rawAccent = raw.themeAccent || "antigravity";
      const themeCustomized = Boolean(raw.themeCustomized);
      const themeAccent = !themeCustomized && rawAccent === "orange" && themeSurface === "auto" ? "antigravity" : rawAccent;
      return {
        ...base,
        ...raw,
        activeWorkspace: raw.activeWorkspace || defaultWorkspace,
        executionMode: raw.executionMode || "turbo",
        modelProfile: raw.modelProfile || "auto_orchestrator",
        themeSurface,
        themeAccent,
        themeCustomized,
        activeChatTask: null,
        compareVideoPath: void 0,
        activeTab: raw.activeTab || "watch",
        projects,
        skillPresets: mergedPresets
      };
    } catch {
      const initial = defaultStudioState(defaultWorkspace);
      this.writeAtomic(initial);
      return initial;
    }
  }
  writeAtomic(next) {
    const tmp = `${this.statePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: "utf-8", mode: 384 });
    fs.renameSync(tmp, this.statePath);
  }
  getState() {
    return structuredClone(this.state);
  }
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit() {
    const snapshot = this.getState();
    for (const fn of this.listeners) {
      try {
        fn(snapshot);
      } catch {
      }
    }
  }
  update(mutator) {
    const draft = this.getState();
    mutator(draft);
    if (JSON.stringify(draft) === JSON.stringify(this.state)) return this.getState();
    draft.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    this.state = draft;
    this.writeAtomic(draft);
    this.emit();
    return this.getState();
  }
};
function mergePresets(existing) {
  const custom = (existing ?? []).filter((p) => !p.builtIn);
  return [...BUILTIN_PRESETS, ...custom];
}

// server/workspace.ts
var execFileAsync = promisify(execFile);
function resolveSafePath(workspaceRoot, relPath) {
  if (!relPath || typeof relPath !== "string") return null;
  const cleanRel = relPath.replace(/^\/+/, "");
  const rootAbs = path2.resolve(workspaceRoot);
  const candidate = path2.resolve(rootAbs, cleanRel);
  const rel = path2.relative(rootAbs, candidate);
  if (rel === ".." || rel.startsWith(`..${path2.sep}`) || path2.isAbsolute(rel)) {
    return null;
  }
  if (fs2.existsSync(candidate)) {
    try {
      const realRoot = fs2.realpathSync(rootAbs);
      const realTarget = fs2.realpathSync(candidate);
      const realRel = path2.relative(realRoot, realTarget);
      if (realRel === ".." || realRel.startsWith(`..${path2.sep}`) || path2.isAbsolute(realRel)) {
        return null;
      }
    } catch {
      return null;
    }
  }
  return candidate;
}
function toPosixRel(workspaceRoot, absPath) {
  return path2.relative(path2.resolve(workspaceRoot), path2.resolve(absPath)).split(path2.sep).join("/");
}
function parseRate(rateStr) {
  if (!rateStr) return 0;
  const parts = rateStr.split("/");
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    return den > 0 ? num / den : 0;
  }
  const val = Number(rateStr);
  return Number.isFinite(val) ? val : 0;
}
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : val >= 100 ? 0 : 1)} ${units[idx]}`;
}
async function probeMedia(workspaceRoot, relPath) {
  const absPath = resolveSafePath(workspaceRoot, relPath);
  if (!absPath || !fs2.existsSync(absPath)) return null;
  const stat = fs2.statSync(absPath);
  if (!stat.isFile()) return null;
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", absPath],
      { timeout: 15e3, maxBuffer: 4 * 1024 * 1024 }
    );
    const data = JSON.parse(stdout);
    const v = data.streams?.find((s) => s.codec_type === "video");
    const a = data.streams?.find((s) => s.codec_type === "audio");
    const durationSec = Number(data.format?.duration ?? v?.duration ?? a?.duration ?? 0) || 0;
    const sizeBytes = Number(data.format?.size ?? stat.size) || stat.size;
    const rFps = parseRate(v?.r_frame_rate);
    const avgFps = parseRate(v?.avg_frame_rate) || rFps;
    const pixFmt = v?.pix_fmt || "";
    const colorSpace = v?.color_space || "";
    const colorTransfer = v?.color_transfer || "";
    const isHLG = colorTransfer === "arib-std-b67" || pixFmt.includes("10le") && colorSpace.includes("bt2020");
    const isVFR = rFps > 0 && avgFps > 0 && Math.abs(rFps - avgFps) > 0.08;
    return {
      relPath,
      absPath,
      sizeBytes,
      sizeLabel: formatBytes(sizeBytes),
      durationSec: Number(durationSec.toFixed(3)),
      width: v?.width ?? 0,
      height: v?.height ?? 0,
      videoCodec: v?.codec_name ?? "none",
      pixFmt,
      colorSpace,
      colorTransfer,
      rFps: Number(rFps.toFixed(3)),
      avgFps: Number(avgFps.toFixed(3)),
      audioCodec: a?.codec_name ?? "none",
      audioChannels: a?.channels ?? 0,
      sampleRate: Number(a?.sample_rate ?? 0) || 0,
      isHLG,
      isVFR,
      exceedsStudio50MiB: sizeBytes > 50 * 1024 * 1024,
      probedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  } catch {
    return null;
  }
}
function listFilesShallow(dirPath) {
  if (!fs2.existsSync(dirPath)) return [];
  try {
    return fs2.readdirSync(dirPath, { withFileTypes: true }).filter((d) => !d.name.startsWith(".") && d.isFile()).map((d) => path2.join(dirPath, d.name));
  } catch {
    return [];
  }
}
function listFilesRecursive(dirPath, maxDepth = 3, depth = 0) {
  if (depth > maxDepth || !fs2.existsSync(dirPath)) return [];
  let entries;
  try {
    entries = fs2.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const p = path2.join(dirPath, e.name);
    if (e.isFile()) out.push(p);
    else if (e.isDirectory()) out.push(...listFilesRecursive(p, maxDepth, depth + 1));
  }
  return out;
}
function deriveProjectIdFromStem(filename) {
  let stripped = path2.basename(filename, path2.extname(filename));
  const suffixRe = /_(storyboard|a[1-3]|v[1-8]|master|editorial_light|hybrid_zoomed|hybrid_unzoomed|zoomed|unzoomed|marubadi|story|reel|cover|thumb_9x16)$/i;
  while (suffixRe.test(stripped)) {
    stripped = stripped.replace(suffixRe, "");
  }
  return stripped.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "project";
}
function guessModeFromProject(id, title, storyboardJson) {
  const hay = `${id} ${title} ${JSON.stringify(storyboardJson ?? {})}`.toLowerCase();
  if (hay.includes("edharkaga") || hay.includes("lyric")) return 5;
  if (hay.includes("father_son") || hay.includes("documentary") || hay.includes("interview")) return 6;
  if (hay.includes("sdlc") || hay.includes("ep19") || hay.includes("wall-embedded")) return 4;
  if (hay.includes("ml_types") || hay.includes("taxonomy") || hay.includes("lemo-opuscar") || hay.includes("3d")) return 3;
  if (hay.includes("ep22") || hay.includes("gemini_live") || hay.includes("split-stage")) return 2;
  return 1;
}
function humanTitle(id) {
  return id.split(/[_-]+/).filter(Boolean).map((w) => w === "ds" ? "DS" : w === "ml" ? "ML" : w === "ai" ? "AI" : w[0].toUpperCase() + w.slice(1)).join(" ");
}
function discoverAndSyncProjects(draft) {
  const root = draft.activeWorkspace;
  if (!root || !fs2.existsSync(root)) return;
  const exportDir = path2.join(root, "export");
  const rawDir = path2.join(root, "raw_footage");
  const scratchDir = path2.join(root, "scratch");
  const thumbDir = path2.join(exportDir, "thumbnails");
  const assetsDir = path2.join(root, "assets");
  const referenceDir = path2.join(root, "reference");
  const rawFilesAll = listFilesRecursive(rawDir, 2).filter((f) => /\.(mp4|mov|mkv|webm|mp3|wav|m4a|jpg|jpeg|png)$/i.test(f));
  const exportFiles = listFilesRecursive(exportDir, 2);
  const thumbFiles = listFilesShallow(thumbDir).filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f));
  const allAssetsRel = listFilesRecursive(assetsDir, 3).map((f) => toPosixRel(root, f)).sort();
  const refDirs = [
    referenceDir,
    path2.join(root, "prompts"),
    path2.join(root, "styles"),
    path2.join(root, "templates")
  ];
  const allRefsRel = Array.from(
    new Set(refDirs.flatMap((d) => listFilesRecursive(d, 3).map((f) => toPosixRel(root, f))))
  ).sort();
  const projectIds = new Set(Object.keys(draft.projects));
  const sbHtmls = exportFiles.filter((f) => /_storyboard\.html$/i.test(f));
  const sbJsons = exportFiles.filter((f) => /_storyboard\.json$/i.test(f));
  const exportVideos = exportFiles.filter((f) => /\.(mp4|mov)$/i.test(f) && !f.includes("previews"));
  for (const f of [...sbHtmls, ...sbJsons, ...exportVideos]) {
    projectIds.add(deriveProjectIdFromStem(f));
  }
  if (fs2.existsSync(scratchDir)) {
    try {
      for (const d of fs2.readdirSync(scratchDir, { withFileTypes: true })) {
        if (!d.isDirectory() || d.name.startsWith(".")) continue;
        const pid = d.name.replace(/_(build|reel|gawx)$/i, "");
        if (pid) projectIds.add(pid);
      }
    } catch {
    }
  }
  const linkedRawRelPaths = /* @__PURE__ */ new Set();
  for (const pid of projectIds) {
    if (!pid) continue;
    const prefix = pid.toLowerCase();
    let sbMeta = null;
    const matchingJsons = sbJsons.filter((f) => path2.basename(f).toLowerCase().startsWith(prefix));
    if (matchingJsons[0]) {
      try {
        sbMeta = JSON.parse(fs2.readFileSync(matchingJsons[0], "utf-8"));
      } catch {
        sbMeta = null;
      }
    }
    const existing = draft.projects[pid];
    const sbTitle = typeof sbMeta?.title === "string" ? sbMeta.title : humanTitle(pid);
    const mode = existing?.mode ?? guessModeFromProject(pid, sbTitle, sbMeta);
    const proj = existing ? { ...existing, title: existing.title || sbTitle } : createEmptyProject(pid, sbTitle, mode);
    const masters = exportVideos.filter((f) => path2.basename(f).toLowerCase().startsWith(prefix)).map((f) => toPosixRel(root, f)).sort();
    proj.masterVideos = masters;
    proj.previewVideos = exportFiles.filter((f) => /\.(mp4|mov)$/i.test(f) && f.includes("previews") && f.toLowerCase().includes(prefix.split("_")[0])).map((f) => toPosixRel(root, f)).sort();
    const htmlMatches = sbHtmls.filter((f) => path2.basename(f).toLowerCase().startsWith(prefix));
    proj.storyboards = htmlMatches.map((hf) => {
      const relH = toPosixRel(root, hf);
      const pairedJson = hf.replace(/\.html$/i, ".json");
      const relJ = fs2.existsSync(pairedJson) ? toPosixRel(root, pairedJson) : void 0;
      return { htmlPath: relH, jsonPath: relJ, title: sbTitle };
    });
    proj.thumbnails = thumbFiles.filter((f) => path2.basename(f).toLowerCase().startsWith(prefix)).map((f) => toPosixRel(root, f)).sort();
    const svgSet = new Set(
      (proj.svgAssets ?? []).filter((rel) => {
        const resolved = resolveSafePath(root, rel);
        return Boolean(resolved && fs2.existsSync(resolved));
      })
    );
    for (const tf of listFilesShallow(thumbDir)) {
      if (tf.toLowerCase().endsWith(".svg") && path2.basename(tf).toLowerCase().startsWith(prefix)) {
        svgSet.add(toPosixRel(root, tf));
      }
    }
    const scratchCandidates = [
      path2.join(scratchDir, `${pid}_build`),
      path2.join(scratchDir, `${pid}_reel`),
      path2.join(scratchDir, pid)
    ];
    const colorSyncs = [];
    const sheets = [];
    let offsetsPath = proj.offsetsPath;
    let rendererHtmlPath = proj.rendererHtmlPath;
    let sourceFromOffsets;
    let scratchDirRel;
    let scratchSizeBytes = 0;
    for (const sc of scratchCandidates) {
      if (!fs2.existsSync(sc)) continue;
      if (!scratchDirRel) scratchDirRel = toPosixRel(root, sc);
      const files = listFilesRecursive(sc, 2);
      for (const f of files) {
        try {
          scratchSizeBytes += fs2.statSync(f).size;
        } catch {
        }
        const bn = path2.basename(f).toLowerCase();
        const rel = toPosixRel(root, f);
        if (bn.endsWith("colorsync_rec709.mov") || bn.includes("colorsync") && bn.endsWith(".mov")) {
          colorSyncs.push(rel);
        }
        if (bn === "full_segment_offsets.json" || bn === "segment_offsets.json") {
          if (!offsetsPath || bn === "full_segment_offsets.json") {
            offsetsPath = rel;
            try {
              const offObj = JSON.parse(fs2.readFileSync(f, "utf-8"));
              if (offObj.source) sourceFromOffsets = offObj.source;
            } catch {
            }
          }
        }
        if ((bn.includes("contact") || bn.includes("sheet") || bn.includes("strip") || bn.startsWith("qa_")) && /\.(jpg|jpeg|png)$/i.test(bn)) {
          sheets.push(rel);
        }
        if (f.includes("full_web") && bn.endsWith(".html")) {
          rendererHtmlPath = rel;
        }
        if (bn.endsWith(".svg") && (f.includes(`${path2.sep}layers${path2.sep}`) || f.includes(`${path2.sep}thumb_refs${path2.sep}`))) {
          svgSet.add(rel);
        }
      }
    }
    const postersDir = path2.join(exportDir, "posters");
    for (const pf of listFilesShallow(postersDir)) {
      if (path2.basename(pf).toLowerCase().includes(prefix.split("_")[0])) {
        sheets.push(toPosixRel(root, pf));
      }
    }
    proj.colorSyncFiles = Array.from(new Set(colorSyncs)).sort();
    proj.contactSheets = Array.from(new Set(sheets)).sort();
    proj.svgAssets = Array.from(svgSet).sort();
    proj.assetFiles = allAssetsRel;
    proj.referenceFiles = allRefsRel;
    proj.scratchDirRel = scratchDirRel;
    proj.scratchSizeBytes = scratchSizeBytes;
    proj.storyboardComments = proj.storyboardComments ?? [];
    if (!proj.publishMeta.layeredSvgPath && proj.svgAssets[0]) {
      proj.publishMeta.layeredSvgPath = proj.svgAssets[0];
    }
    proj.offsetsPath = offsetsPath;
    proj.rendererHtmlPath = rendererHtmlPath;
    const rawMatches = new Set(proj.rawFiles.filter((r) => Boolean(resolveSafePath(root, r) && fs2.existsSync(resolveSafePath(root, r)))));
    if (typeof sbMeta?.source_clip === "string") {
      const resolved = resolveSafePath(root, sbMeta.source_clip);
      if (resolved && fs2.existsSync(resolved)) {
        const rel = toPosixRel(root, resolved);
        rawMatches.add(rel);
        linkedRawRelPaths.add(rel);
      }
    }
    if (sourceFromOffsets) {
      const candidate = resolveSafePath(root, path2.join("raw_footage", sourceFromOffsets));
      if (candidate && fs2.existsSync(candidate)) {
        const rel = toPosixRel(root, candidate);
        rawMatches.add(rel);
        linkedRawRelPaths.add(rel);
      }
    }
    proj.rawFiles = Array.from(rawMatches).sort();
    const refSpeaker = path2.join(scratchDir, `${pid}_build`, "thumb_refs", "ref_speaker.jpg");
    const refBroll = path2.join(scratchDir, `${pid}_build`, "thumb_refs", "ref_broll.jpg");
    if (fs2.existsSync(refSpeaker)) proj.publishMeta.speakerRefPath = toPosixRel(root, refSpeaker);
    if (fs2.existsSync(refBroll)) proj.publishMeta.brollRefPath = toPosixRel(root, refBroll);
    if (!proj.publishMeta.selectedThumbnailPath && proj.thumbnails[0]) {
      proj.publishMeta.selectedThumbnailPath = proj.thumbnails[0];
    }
    draft.projects[pid] = proj;
  }
  const unlinkedRaw = rawFilesAll.map((f) => toPosixRel(root, f)).filter((rel) => !linkedRawRelPaths.has(rel));
  if (unlinkedRaw.length > 0) {
    for (const rel of unlinkedRaw) {
      const baseId = deriveProjectIdFromStem(rel);
      if (!draft.projects[baseId]) {
        const p = createEmptyProject(baseId, `Raw \xB7 ${path2.basename(rel)}`, 1);
        p.rawFiles = [rel];
        draft.projects[baseId] = p;
      } else if (!draft.projects[baseId].rawFiles.includes(rel)) {
        draft.projects[baseId].rawFiles.push(rel);
      }
    }
  }
  if (!draft.activeProjectId || !draft.projects[draft.activeProjectId]) {
    const ordered = Object.values(draft.projects).sort((a, b) => {
      const score = (p) => (p.masterVideos.length > 0 ? 4 : 0) + (p.storyboards.length > 0 ? 2 : 0) + (p.rawFiles.length > 0 ? 1 : 0);
      return score(b) - score(a);
    });
    draft.activeProjectId = ordered[0]?.id ?? "";
  }
  const active = draft.projects[draft.activeProjectId];
  if (active) {
    if (!draft.activeVideoPath || !resolveSafePath(root, draft.activeVideoPath)) {
      draft.activeVideoPath = active.masterVideos[0] || active.colorSyncFiles[0] || active.rawFiles[0] || active.previewVideos[0];
    }
    if (!draft.activeStoryboardPath && active.storyboards[0]) {
      draft.activeStoryboardPath = active.storyboards[0].htmlPath;
    }
  }
}
var ROOT_MEDIA_RE = /\.(mp4|mov|mkv|webm|mp3|wav|m4a|aac)$/i;
var WORKSPACE_SKELETON_DIRS = [
  "raw_footage",
  "assets/broll_clips",
  "assets/audio",
  "assets/graphics",
  "assets/fonts",
  "reference/style",
  "reference/thumbnails",
  "reference/scripts",
  "prompts",
  "styles",
  "templates",
  "export",
  "export/thumbnails",
  "scratch",
  "tmp"
];
var DS_STORE_DIRS = [".", "raw_footage", "export", "scratch", "reference", "assets", "prompts", "tmp"];
function expandHomeDir(inputPath) {
  const trimmed = inputPath.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path2.resolve(os.homedir(), trimmed.slice(2));
  }
  return path2.resolve(trimmed);
}
function ensureWorkspaceStructure(workspaceRoot) {
  const created = [];
  if (!fs2.existsSync(workspaceRoot)) {
    fs2.mkdirSync(workspaceRoot, { recursive: true });
    created.push(".");
  }
  for (const relDir of WORKSPACE_SKELETON_DIRS) {
    const abs = resolveSafePath(workspaceRoot, relDir);
    if (abs && !fs2.existsSync(abs)) {
      fs2.mkdirSync(abs, { recursive: true });
      created.push(relDir);
    }
  }
  return created;
}
function measureDirUsage(absDir) {
  if (!fs2.existsSync(absDir)) return { bytes: 0, fileCount: 0 };
  let bytes = 0;
  let fileCount = 0;
  let entries;
  try {
    entries = fs2.readdirSync(absDir, { withFileTypes: true });
  } catch {
    return { bytes: 0, fileCount: 0 };
  }
  for (const e of entries) {
    if (e.name === ".DS_Store") continue;
    const p = path2.join(absDir, e.name);
    if (e.isDirectory()) {
      const sub = measureDirUsage(p);
      bytes += sub.bytes;
      fileCount += sub.fileCount;
    } else if (e.isFile() || e.isSymbolicLink()) {
      fileCount++;
      try {
        bytes += fs2.lstatSync(p).size;
      } catch {
      }
    }
  }
  return { bytes, fileCount };
}
function listStrayRootMedia(workspaceRoot) {
  if (!fs2.existsSync(workspaceRoot)) return [];
  try {
    return fs2.readdirSync(workspaceRoot, { withFileTypes: true }).filter((e) => e.isFile() && ROOT_MEDIA_RE.test(e.name)).map((e) => path2.join(workspaceRoot, e.name));
  } catch {
    return [];
  }
}
function listDsStoreFiles(workspaceRoot) {
  const out = [];
  for (const rel of DS_STORE_DIRS) {
    const dir = rel === "." ? workspaceRoot : resolveSafePath(workspaceRoot, rel);
    if (!dir) continue;
    const ds = path2.join(dir, ".DS_Store");
    if (fs2.existsSync(ds)) out.push(ds);
  }
  return out;
}
function getWorkspaceCleanupUsage(workspaceRoot) {
  const safeMeasure = (rel) => {
    const abs = resolveSafePath(workspaceRoot, rel);
    return abs ? measureDirUsage(abs) : { bytes: 0, fileCount: 0 };
  };
  const scratch = safeMeasure("scratch");
  const raw = safeMeasure("raw_footage");
  const exp = safeMeasure("export");
  const tmpUsage = safeMeasure("tmp");
  const pycache = safeMeasure("scripts/__pycache__");
  const rootMedia = listStrayRootMedia(workspaceRoot);
  const rootMediaBytes = rootMedia.reduce((acc, p) => acc + (fs2.existsSync(p) ? fs2.statSync(p).size : 0), 0);
  const refs = safeMeasure("reference");
  const prompts = safeMeasure("prompts");
  return [
    {
      id: "scratch",
      label: "Scratch & build caches",
      pathHint: "scratch/*",
      bytes: scratch.bytes,
      fileCount: scratch.fileCount,
      defaultSelected: true
    },
    {
      id: "raw_footage",
      label: "Raw footage clips",
      pathHint: "raw_footage/*",
      bytes: raw.bytes,
      fileCount: raw.fileCount,
      defaultSelected: true
    },
    {
      id: "export",
      label: "Exported videos, previews & storyboards",
      pathHint: "export/*",
      bytes: exp.bytes,
      fileCount: exp.fileCount,
      defaultSelected: true
    },
    {
      id: "temp_misc",
      label: "Temp files, Python caches & stray root media",
      pathHint: "tmp/*, scripts/__pycache__, root *.mp3/*.mp4",
      bytes: tmpUsage.bytes + pycache.bytes + rootMediaBytes,
      fileCount: tmpUsage.fileCount + pycache.fileCount + rootMedia.length,
      defaultSelected: true
    },
    {
      id: "reference",
      label: "References & prompt drafts",
      pathHint: "reference/*, prompts/*",
      bytes: refs.bytes + prompts.bytes,
      fileCount: refs.fileCount + prompts.fileCount,
      defaultSelected: false
    }
  ];
}
function emptyDirectoryContents(absDir) {
  if (!fs2.existsSync(absDir)) return { freedBytes: 0, removedCount: 0 };
  let freedBytes = 0;
  let removedCount = 0;
  for (const entry of fs2.readdirSync(absDir, { withFileTypes: true })) {
    const childAbs = path2.join(absDir, entry.name);
    if (entry.isDirectory()) {
      const sub = measureDirUsage(childAbs);
      freedBytes += sub.bytes;
      removedCount += Math.max(1, sub.fileCount);
    } else if (entry.name !== ".DS_Store") {
      try {
        freedBytes += fs2.lstatSync(childAbs).size;
      } catch {
      }
      removedCount++;
    }
    fs2.rmSync(childAbs, { recursive: true, force: true });
  }
  return { freedBytes, removedCount };
}
function cleanWorkspaceBuckets(workspaceRoot, targets, draft, pruneEmptyProjects = true) {
  let freedBytes = 0;
  let removedCount = 0;
  const targetSet = new Set(targets);
  const wipeRelDir = (relDir) => {
    const abs = resolveSafePath(workspaceRoot, relDir);
    if (!abs) return;
    const res = emptyDirectoryContents(abs);
    freedBytes += res.freedBytes;
    removedCount += res.removedCount;
  };
  if (targetSet.has("scratch")) wipeRelDir("scratch");
  if (targetSet.has("raw_footage")) wipeRelDir("raw_footage");
  if (targetSet.has("export")) wipeRelDir("export");
  if (targetSet.has("reference")) {
    wipeRelDir("reference");
    wipeRelDir("prompts");
  }
  if (targetSet.has("temp_misc")) {
    wipeRelDir("tmp");
    const pycacheAbs = resolveSafePath(workspaceRoot, "scripts/__pycache__");
    if (pycacheAbs && fs2.existsSync(pycacheAbs)) {
      const sub = measureDirUsage(pycacheAbs);
      freedBytes += sub.bytes;
      removedCount += Math.max(1, sub.fileCount);
      fs2.rmSync(pycacheAbs, { recursive: true, force: true });
    }
    for (const mediaAbs of listStrayRootMedia(workspaceRoot)) {
      try {
        freedBytes += fs2.statSync(mediaAbs).size;
        fs2.unlinkSync(mediaAbs);
        removedCount++;
      } catch {
      }
    }
    for (const dsAbs of listDsStoreFiles(workspaceRoot)) {
      try {
        fs2.unlinkSync(dsAbs);
      } catch {
      }
    }
  }
  ensureWorkspaceStructure(workspaceRoot);
  if (draft.activeVideoPath) {
    const abs = resolveSafePath(workspaceRoot, draft.activeVideoPath);
    if (!abs || !fs2.existsSync(abs)) draft.activeVideoPath = void 0;
  }
  if (draft.compareVideoPath) {
    const abs = resolveSafePath(workspaceRoot, draft.compareVideoPath);
    if (!abs || !fs2.existsSync(abs)) draft.compareVideoPath = void 0;
  }
  if (draft.activeStoryboardPath) {
    const abs = resolveSafePath(workspaceRoot, draft.activeStoryboardPath);
    if (!abs || !fs2.existsSync(abs)) draft.activeStoryboardPath = void 0;
  }
  const existsRel = (rel) => {
    const abs = resolveSafePath(workspaceRoot, rel);
    return Boolean(abs && fs2.existsSync(abs));
  };
  for (const p of Object.values(draft.projects)) {
    p.rawFiles = p.rawFiles.filter(existsRel);
    p.colorSyncFiles = p.colorSyncFiles.filter(existsRel);
    p.masterVideos = p.masterVideos.filter(existsRel);
    p.previewVideos = p.previewVideos.filter(existsRel);
    p.storyboards = p.storyboards.filter((s) => existsRel(s.htmlPath));
    p.thumbnails = p.thumbnails.filter(existsRel);
    p.svgAssets = p.svgAssets.filter(existsRel);
    p.contactSheets = p.contactSheets.filter(existsRel);
    p.scratchDirRel = p.scratchDirRel && existsRel(p.scratchDirRel) ? p.scratchDirRel : void 0;
    if (!p.scratchDirRel) p.scratchSizeBytes = 0;
    p.offsetsPath = p.offsetsPath && existsRel(p.offsetsPath) ? p.offsetsPath : void 0;
    p.rendererHtmlPath = p.rendererHtmlPath && existsRel(p.rendererHtmlPath) ? p.rendererHtmlPath : void 0;
    for (const k of Object.keys(p.probes)) {
      if (!existsRel(k)) delete p.probes[k];
    }
    if (p.publishMeta.selectedThumbnailPath) {
      const abs = resolveSafePath(workspaceRoot, p.publishMeta.selectedThumbnailPath);
      if (!abs || !fs2.existsSync(abs)) p.publishMeta.selectedThumbnailPath = void 0;
    }
    if (p.publishMeta.layeredSvgPath) {
      const abs = resolveSafePath(workspaceRoot, p.publishMeta.layeredSvgPath);
      if (!abs || !fs2.existsSync(abs)) p.publishMeta.layeredSvgPath = void 0;
    }
    if (p.publishMeta.speakerRefPath) {
      const abs = resolveSafePath(workspaceRoot, p.publishMeta.speakerRefPath);
      if (!abs || !fs2.existsSync(abs)) p.publishMeta.speakerRefPath = void 0;
    }
    if (p.publishMeta.brollRefPath) {
      const abs = resolveSafePath(workspaceRoot, p.publishMeta.brollRefPath);
      if (!abs || !fs2.existsSync(abs)) p.publishMeta.brollRefPath = void 0;
    }
    if (p.publishMeta.maskPngPath) {
      const abs = resolveSafePath(workspaceRoot, p.publishMeta.maskPngPath);
      if (!abs || !fs2.existsSync(abs)) p.publishMeta.maskPngPath = void 0;
    }
  }
  discoverAndSyncProjects(draft);
  const removedProjects = [];
  if (pruneEmptyProjects) {
    for (const [pid, p] of Object.entries(draft.projects)) {
      const hasProjectArtifacts = p.rawFiles.length > 0 || p.colorSyncFiles.length > 0 || p.masterVideos.length > 0 || p.previewVideos.length > 0 || p.storyboards.length > 0 || p.thumbnails.length > 0 || p.svgAssets.length > 0 || p.contactSheets.length > 0 || Boolean(p.scratchDirRel);
      if (!hasProjectArtifacts) {
        delete draft.projects[pid];
        removedProjects.push(pid);
      }
    }
    if (!draft.projects[draft.activeProjectId]) {
      const remaining = Object.keys(draft.projects);
      draft.activeProjectId = remaining[0] ?? "";
    }
  }
  return {
    freedBytes,
    removedCount,
    removedProjects,
    workspaceUsage: getWorkspaceCleanupUsage(workspaceRoot)
  };
}
function mapRawToEdit(rawSec, segments) {
  if (!segments.length) return rawSec;
  for (const s of segments) {
    if (rawSec <= s.raw_start) return s.edit_start;
    if (rawSec <= s.raw_end) {
      return s.edit_start + (rawSec - s.raw_start) / (s.speed || 1);
    }
  }
  return segments[segments.length - 1].edit_end;
}
function mapEditToRaw(editSec, segments) {
  if (!segments.length) return void 0;
  for (const s of segments) {
    if (editSec >= s.edit_start && editSec <= s.edit_end) {
      return Number((s.raw_start + (editSec - s.edit_start) * (s.speed || 1)).toFixed(3));
    }
  }
  return void 0;
}
function loadProjectTimeline(workspaceRoot, proj) {
  let segments = [];
  let speed = 1;
  let totalSec = 0;
  let totalFrames = 0;
  if (proj.offsetsPath) {
    const absOff = resolveSafePath(workspaceRoot, proj.offsetsPath);
    if (absOff && fs2.existsSync(absOff)) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(absOff, "utf-8"));
        segments = parsed.segments ?? [];
        speed = parsed.speed ?? 1;
        totalSec = parsed.total_sec ?? (segments.at(-1)?.edit_end || 0);
        totalFrames = parsed.total_frames ?? Math.round(totalSec * 30);
      } catch {
      }
    }
  }
  const cutaways = [];
  const captions = [];
  const foleyCues = [];
  if (proj.rendererHtmlPath) {
    const absHtml = resolveSafePath(workspaceRoot, proj.rendererHtmlPath);
    if (absHtml && fs2.existsSync(absHtml)) {
      try {
        const html = fs2.readFileSync(absHtml, "utf-8");
        const subsMatch = html.match(/const\s+FULL_SUBS_RAW\s*=\s*(\[[\s\S]*?\n\]);/);
        if (subsMatch) {
          const itemRegex = /\{\s*s:\s*([0-9.]+)\s*,\s*e:\s*([0-9.]+)\s*,\s*text:\s*"((?:[^"\\]|\\.)*)"(?:\s*,\s*hl:\s*"((?:[^"\\]|\\.)*)")?\s*,?\s*\}/g;
          let m;
          let idx = 0;
          while ((m = itemRegex.exec(subsMatch[1])) !== null) {
            const rawS = Number(m[1]);
            const rawE = Number(m[2]);
            captions.push({
              index: idx++,
              s: Number(mapRawToEdit(rawS, segments).toFixed(3)),
              e: Number(mapRawToEdit(rawE, segments).toFixed(3)),
              rawStart: rawS,
              rawEnd: rawE,
              text: m[3].replace(/\\"/g, '"'),
              hl: m[4]?.replace(/\\"/g, '"')
            });
          }
        }
        const brollMatch = html.match(/const\s+BROLL_WINDOWS_RAW\s*=\s*(\[[\s\S]*?\n\]);/);
        if (brollMatch) {
          const brRegex = /\[\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*"([^"]+)"\s*,?\s*\]/g;
          let m;
          while ((m = brRegex.exec(brollMatch[1])) !== null) {
            const s = Number(mapRawToEdit(Number(m[1]), segments).toFixed(3));
            const e = Number(mapRawToEdit(Number(m[2]), segments).toFixed(3));
            cutaways.push({ s, e, kind: m[3] });
            foleyCues.push({ timeSec: s, kind: `whoosh_in:${m[3]}` });
            foleyCues.push({ timeSec: e, kind: `cut_out:${m[3]}` });
          }
        }
      } catch {
      }
    }
  }
  return {
    offsetsPath: proj.offsetsPath,
    speed,
    totalSec,
    totalFrames,
    segments,
    cutaways,
    captions,
    foleyCues
  };
}

// server/mediaServer.ts
var execFileAsync2 = promisify2(execFile2);
var MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".m4v": "video/x-m4v",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf"
};
function getMime(filePath) {
  return MIME_MAP[path3.extname(filePath).toLowerCase()] || "application/octet-stream";
}
function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}
function sanitizeFilename(name) {
  const base = path3.basename(name).replace(/[^a-zA-Z0-9._-]+/g, "_");
  return base.replace(/^\.+/, "") || `clip_${Date.now()}.mp4`;
}
async function startMediaServer(store, dataDir, preferredPort = 47821) {
  const token = crypto.randomBytes(24).toString("hex");
  const cacheDir = path3.join(dataDir, "cache");
  fs3.mkdirSync(cacheDir, { recursive: true });
  const sseClients = /* @__PURE__ */ new Set();
  const watchers = [];
  let watchTimer = null;
  let boundPort = preferredPort;
  const broadcastEvent = (event, payload) => {
    const line = `event: ${event}
data: ${JSON.stringify(payload)}

`;
    for (const res of sseClients) {
      if (res.writableEnded || res.destroyed) {
        sseClients.delete(res);
        continue;
      }
      try {
        res.write(line);
      } catch {
        sseClients.delete(res);
      }
    }
  };
  store.subscribe((state) => {
    broadcastEvent("state_changed", { updatedAt: state.updatedAt, activeProjectId: state.activeProjectId });
  });
  const resetWatchers = (workspaceRoot) => {
    while (watchers.length > 0) {
      watchers.pop()?.close();
    }
    const watchTargets = [
      workspaceRoot,
      path3.join(workspaceRoot, "raw_footage"),
      path3.join(workspaceRoot, "assets"),
      path3.join(workspaceRoot, "reference"),
      path3.join(workspaceRoot, "prompts"),
      path3.join(workspaceRoot, "styles"),
      path3.join(workspaceRoot, "templates"),
      path3.join(workspaceRoot, "export"),
      path3.join(workspaceRoot, "export", "thumbnails")
    ];
    for (const dir of watchTargets) {
      if (!fs3.existsSync(dir)) continue;
      try {
        const w = fs3.watch(dir, { persistent: false }, () => {
          if (watchTimer) clearTimeout(watchTimer);
          watchTimer = setTimeout(() => {
            store.update((draft) => {
              discoverAndSyncProjects(draft);
            });
            broadcastEvent("workspace_changed", { workspaceRoot, ts: Date.now() });
          }, 450);
        });
        watchers.push(w);
      } catch {
      }
    }
  };
  const isAuthorized = (req, url, allowReferer = false) => {
    if (url.searchParams.get("token") === token) return true;
    const hdr = req.headers["x-studio-token"];
    if (typeof hdr === "string" && hdr === token) return true;
    const cookies = parseCookies(req.headers.cookie);
    if (cookies["vs_token"] === token) return true;
    if (allowReferer && typeof req.headers.referer === "string") {
      try {
        const refUrl = new URL(req.headers.referer);
        if (refUrl.hostname === "127.0.0.1" && Number(refUrl.port) === boundPort && refUrl.searchParams.get("token") === token) {
          return true;
        }
      } catch {
      }
    }
    return false;
  };
  const sendJson = (res, status, body) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    });
    res.end(JSON.stringify(body));
  };
  const readJsonBody = (req, maxBytes = 12 * 1024 * 1024) => new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf-8").trim();
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
  const handleWorkspaceFile = (req, res, url) => {
    if (!isAuthorized(req, url, true)) {
      return sendJson(res, 401, { error: "unauthorized" });
    }
    const workspaceRoot = store.getState().activeWorkspace;
    const rawRel = decodeURIComponent(url.pathname.slice(4));
    const absPath = resolveSafePath(workspaceRoot, rawRel);
    if (!absPath || !fs3.existsSync(absPath)) {
      return sendJson(res, 404, { error: "Not found" });
    }
    const stat = fs3.statSync(absPath);
    if (!stat.isFile()) {
      return sendJson(res, 404, { error: "Not a file" });
    }
    const mime = getMime(absPath);
    const total = stat.size;
    const headers = {
      "Content-Type": mime,
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-cache"
    };
    if (mime.startsWith("text/html")) {
      headers["Set-Cookie"] = `vs_token=${encodeURIComponent(token)}; Path=/ws; SameSite=Lax`;
    }
    const rangeHdr = req.headers.range;
    if (rangeHdr && rangeHdr.startsWith("bytes=")) {
      const [startStr, endStr] = rangeHdr.replace("bytes=", "").split("-");
      let start = startStr ? parseInt(startStr, 10) : 0;
      let end = endStr ? parseInt(endStr, 10) : total - 1;
      if (!startStr && endStr) {
        const suffix = parseInt(endStr, 10);
        start = Math.max(0, total - suffix);
        end = total - 1;
      }
      if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= total || end < start) {
        res.writeHead(416, { "Content-Range": `bytes */${total}` });
        res.end();
        return;
      }
      end = Math.min(end, total - 1);
      const chunkLen = end - start + 1;
      res.writeHead(206, {
        ...headers,
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Content-Length": chunkLen
      });
      fs3.createReadStream(absPath, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, "Content-Length": total });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs3.createReadStream(absPath).pipe(res);
  };
  const handleUpload = async (req, res, url) => {
    if (!isAuthorized(req, url)) {
      return sendJson(res, 401, { error: "unauthorized" });
    }
    const state = store.getState();
    const workspaceRoot = state.activeWorkspace;
    const rawName = String(req.headers["x-filename"] || url.searchParams.get("filename") || `clip_${Date.now()}.mp4`);
    const targetDir = String(req.headers["x-target-dir"] || url.searchParams.get("targetDir") || "raw_footage").replace(/^\/+|\/+$/g, "");
    const overwrite = String(req.headers["x-overwrite"] || url.searchParams.get("overwrite") || "false") === "true";
    const dirAbs = resolveSafePath(workspaceRoot, targetDir);
    if (!dirAbs) {
      return sendJson(res, 403, { error: "Invalid target directory" });
    }
    fs3.mkdirSync(dirAbs, { recursive: true });
    let filename = sanitizeFilename(rawName);
    let destAbs = resolveSafePath(workspaceRoot, path3.join(targetDir, filename));
    if (!destAbs) return sendJson(res, 403, { error: "Invalid filename" });
    if (!overwrite && fs3.existsSync(destAbs)) {
      const ext = path3.extname(filename);
      const stem = path3.basename(filename, ext);
      let idx = 2;
      while (fs3.existsSync(destAbs)) {
        filename = `${stem}_${idx}${ext}`;
        destAbs = resolveSafePath(workspaceRoot, path3.join(targetDir, filename));
        idx++;
      }
    }
    const tmpPath = `${destAbs}.part.${Date.now()}`;
    try {
      await new Promise((resolve, reject) => {
        const ws = fs3.createWriteStream(tmpPath);
        req.pipe(ws);
        ws.on("finish", () => resolve());
        ws.on("error", reject);
        req.on("error", reject);
      });
      fs3.renameSync(tmpPath, destAbs);
    } catch (err) {
      try {
        fs3.rmSync(tmpPath, { force: true });
      } catch {
      }
      return sendJson(res, 500, { error: `Upload failed: ${err instanceof Error ? err.message : String(err)}` });
    }
    const relPath = toPosixRel(workspaceRoot, destAbs);
    const isMedia = /\.(mp4|mov|mkv|webm|mp3|wav|m4a|aac)$/i.test(relPath);
    const probe = isMedia ? await probeMedia(workspaceRoot, relPath) : null;
    const requestedProjId = url.searchParams.get("projectId") || state.activeProjectId;
    store.update((draft) => {
      discoverAndSyncProjects(draft);
      if (requestedProjId && draft.projects[requestedProjId]) {
        const p = draft.projects[requestedProjId];
        if (relPath.startsWith("raw_footage/") && !p.rawFiles.includes(relPath)) {
          p.rawFiles.push(relPath);
        }
        if (probe) p.probes[relPath] = probe;
      }
      if (/\.(mp4|mov|mkv|webm)$/i.test(relPath)) {
        draft.activeVideoPath = relPath;
      }
    });
    broadcastEvent("workspace_changed", { uploaded: relPath });
    return sendJson(res, 200, { ok: true, relPath, probe });
  };
  const handleWaveform = async (req, res, url) => {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
    const relPath = url.searchParams.get("path") || "";
    const buckets = Math.min(800, Math.max(80, Number(url.searchParams.get("buckets") || 320)));
    const workspaceRoot = store.getState().activeWorkspace;
    const absPath = resolveSafePath(workspaceRoot, relPath);
    if (!absPath || !fs3.existsSync(absPath)) {
      return sendJson(res, 404, { error: "Media file not found" });
    }
    const stat = fs3.statSync(absPath);
    const key = crypto.createHash("sha256").update(`${absPath}:${stat.mtimeMs}:${stat.size}:${buckets}`).digest("hex").slice(0, 20);
    const cacheFile = path3.join(cacheDir, `wave_${key}.json`);
    if (fs3.existsSync(cacheFile)) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      fs3.createReadStream(cacheFile).pipe(res);
      return;
    }
    try {
      const pcmBuf = await new Promise((resolve, reject) => {
        const proc = spawn("ffmpeg", ["-v", "error", "-i", absPath, "-vn", "-ac", "1", "-ar", "4000", "-f", "s16le", "pipe:1"]);
        const chunks = [];
        proc.stdout.on("data", (d) => chunks.push(d));
        proc.on("error", reject);
        proc.on("close", (code) => {
          if (code === 0) resolve(Buffer.concat(chunks));
          else reject(new Error(`ffmpeg exited ${code}`));
        });
      });
      const sampleCount = Math.floor(pcmBuf.length / 2);
      const durationSec = sampleCount / 4e3;
      const peaks = new Array(buckets).fill(0);
      const chunkLen = Math.max(1, Math.floor(sampleCount / buckets));
      for (let b = 0; b < buckets; b++) {
        const s0 = b * chunkLen;
        const s1 = b === buckets - 1 ? sampleCount : Math.min(sampleCount, s0 + chunkLen);
        let sumSq = 0;
        let count = 0;
        for (let i = s0; i < s1; i++) {
          const val = pcmBuf.readInt16LE(i * 2) / 32768;
          sumSq += val * val;
          count++;
        }
        const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
        peaks[b] = Number(Math.min(1, rms * 3.2).toFixed(3));
      }
      const silences = [];
      const winSamples = 200;
      const threshLinear = Math.pow(10, -33 / 20);
      let silStart = null;
      for (let i = 0; i < sampleCount; i += winSamples) {
        const end = Math.min(sampleCount, i + winSamples);
        let sumSq = 0;
        for (let j = i; j < end; j++) {
          const v = pcmBuf.readInt16LE(j * 2) / 32768;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, end - i));
        const t = i / 4e3;
        if (rms < threshLinear) {
          if (silStart === null) silStart = t;
        } else if (silStart !== null) {
          if (t - silStart >= 0.14) {
            silences.push({ s: Number(silStart.toFixed(2)), e: Number(t.toFixed(2)) });
          }
          silStart = null;
        }
      }
      if (silStart !== null && durationSec - silStart >= 0.14) {
        silences.push({ s: Number(silStart.toFixed(2)), e: Number(durationSec.toFixed(2)) });
      }
      const payload = { relPath, durationSec: Number(durationSec.toFixed(3)), buckets, peaks, silences };
      fs3.writeFileSync(cacheFile, JSON.stringify(payload), "utf-8");
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };
  const handleAudioSlice = async (req, res, url) => {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
    const relPath = url.searchParams.get("path") || "";
    const start = Math.max(0, Number(url.searchParams.get("start") || 0));
    const dur = Math.min(60, Math.max(1, Number(url.searchParams.get("dur") || 12)));
    const workspaceRoot = store.getState().activeWorkspace;
    const absPath = resolveSafePath(workspaceRoot, relPath);
    if (!absPath || !fs3.existsSync(absPath)) {
      return sendJson(res, 404, { error: "Media file not found" });
    }
    const stat = fs3.statSync(absPath);
    const key = crypto.createHash("sha256").update(`${absPath}:${stat.mtimeMs}:${start.toFixed(2)}:${dur.toFixed(2)}`).digest("hex").slice(0, 20);
    const outMp3 = path3.join(cacheDir, `slice_${key}.mp3`);
    if (!fs3.existsSync(outMp3)) {
      try {
        await execFileAsync2(
          "ffmpeg",
          ["-y", "-v", "error", "-ss", String(start), "-t", String(dur), "-i", absPath, "-vn", "-c:a", "libmp3lame", "-b:a", "128k", outMp3],
          { timeout: 15e3 }
        );
      } catch (err) {
        return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
    }
    const mp3Stat = fs3.statSync(outMp3);
    res.writeHead(200, {
      "Content-Type": "audio/mpeg",
      "Content-Length": mp3Stat.size,
      "Accept-Ranges": "bytes"
    });
    fs3.createReadStream(outMp3).pipe(res);
  };
  const handleLoudness = async (req, res, url) => {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
    const relPath = url.searchParams.get("path") || "";
    const startParam = url.searchParams.get("start");
    const durParam = url.searchParams.get("dur");
    const hasStart = startParam !== null && startParam !== "" && Number.isFinite(Number(startParam));
    const hasDur = durParam !== null && durParam !== "" && Number.isFinite(Number(durParam));
    const startSec = hasStart ? Math.max(0, Number(startParam)) : void 0;
    const durSec = hasDur ? Math.min(600, Math.max(1, Number(durParam))) : void 0;
    const workspaceRoot = store.getState().activeWorkspace;
    const absPath = resolveSafePath(workspaceRoot, relPath);
    if (!absPath || !fs3.existsSync(absPath)) {
      return sendJson(res, 404, { error: "Media file not found" });
    }
    const stat = fs3.statSync(absPath);
    const rangeKey = startSec !== void 0 || durSec !== void 0 ? `:${(startSec ?? 0).toFixed(2)}:${durSec?.toFixed(2) ?? "end"}` : "";
    const key = crypto.createHash("sha256").update(`lufs:${absPath}:${stat.mtimeMs}:${stat.size}${rangeKey}`).digest("hex").slice(0, 20);
    const cacheFile = path3.join(cacheDir, `lufs_${key}.json`);
    if (fs3.existsSync(cacheFile)) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      fs3.createReadStream(cacheFile).pipe(res);
      return;
    }
    try {
      const ffmpegArgs = ["-hide_banner", "-nostats"];
      if (startSec !== void 0) ffmpegArgs.push("-ss", String(startSec));
      if (durSec !== void 0) ffmpegArgs.push("-t", String(durSec));
      ffmpegArgs.push("-i", absPath, "-af", "ebur128=framelog=quiet", "-f", "null", "-");
      const { stderr } = await execFileAsync2("ffmpeg", ffmpegArgs, {
        timeout: 3e4,
        maxBuffer: 4 * 1024 * 1024
      });
      const iMatch = stderr.match(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/);
      const tpMatch = stderr.match(/True peak:[\s\S]*?Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/);
      const lraMatch = stderr.match(/LRA:\s*(-?\d+(?:\.\d+)?)\s*LU/);
      const payload = {
        relPath,
        lufs: iMatch ? Number(iMatch[1]) : null,
        truePeakDbfs: tpMatch ? Number(tpMatch[1]) : null,
        lra: lraMatch ? Number(lraMatch[1]) : null
      };
      fs3.writeFileSync(cacheFile, JSON.stringify(payload), "utf-8");
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };
  const handleCaptureFrame = async (req, res, url) => {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
    try {
      const body = await readJsonBody(req);
      const videoPath = String(body.videoPath || "");
      const timeSec = Math.max(0, Number(body.timeSec || 0));
      const role = String(body.role || "custom").replace(/[^a-z0-9_-]/gi, "_");
      const projectId = String(body.projectId || store.getState().activeProjectId || "project").replace(/[^a-z0-9_-]/gi, "_");
      const workspaceRoot = store.getState().activeWorkspace;
      const absVideo = resolveSafePath(workspaceRoot, videoPath);
      if (!absVideo || !fs3.existsSync(absVideo)) {
        return sendJson(res, 404, { error: "Video not found" });
      }
      const refDirRel = path3.join("scratch", `${projectId}_build`, "thumb_refs");
      const refDirAbs = resolveSafePath(workspaceRoot, refDirRel);
      if (!refDirAbs) return sendJson(res, 403, { error: "Invalid reference path" });
      fs3.mkdirSync(refDirAbs, { recursive: true });
      const fileName = role === "speaker" || role === "broll" ? `ref_${role}.jpg` : `ref_${role}_${Math.round(timeSec * 100)}.jpg`;
      const destAbs = path3.join(refDirAbs, fileName);
      await execFileAsync2(
        "ffmpeg",
        ["-y", "-v", "error", "-ss", timeSec.toFixed(4), "-i", absVideo, "-frames:v", "1", "-q:v", "2", destAbs],
        { timeout: 15e3 }
      );
      const relOut = toPosixRel(workspaceRoot, destAbs);
      store.update((draft) => {
        const p = draft.projects[projectId];
        if (p) {
          if (role === "speaker") p.publishMeta.speakerRefPath = relOut;
          if (role === "broll") p.publishMeta.brollRefPath = relOut;
        }
      });
      broadcastEvent("workspace_changed", { capturedFrame: relOut });
      return sendJson(res, 200, { ok: true, relPath: relOut, timeSec });
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };
  const handleSvgContent = (req, res, url) => {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
    const relPath = url.searchParams.get("path") || "";
    if (!relPath.toLowerCase().endsWith(".svg")) {
      return sendJson(res, 400, { error: "Path must end with .svg" });
    }
    const workspaceRoot = store.getState().activeWorkspace;
    const absPath = resolveSafePath(workspaceRoot, relPath);
    if (!absPath || !fs3.existsSync(absPath)) {
      return sendJson(res, 404, { error: "SVG file not found" });
    }
    const stat = fs3.statSync(absPath);
    if (stat.size > 10 * 1024 * 1024) {
      return sendJson(res, 413, { error: "SVG exceeds 10 MiB limit" });
    }
    const svgText = fs3.readFileSync(absPath, "utf-8");
    return sendJson(res, 200, { ok: true, relPath, svgText });
  };
  const handleSaveSvg = async (req, res, url) => {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
    try {
      const body = await readJsonBody(req);
      const projectId = String(body.projectId || store.getState().activeProjectId || "");
      const relPath = String(body.relPath || "").replace(/^\/+/, "");
      const svgText = String(body.svgText || "");
      if (!relPath.toLowerCase().endsWith(".svg")) {
        return sendJson(res, 400, { error: "Target path must end with .svg" });
      }
      if (!svgText.includes("<svg")) {
        return sendJson(res, 400, { error: "Invalid SVG payload" });
      }
      const workspaceRoot = store.getState().activeWorkspace;
      const absPath = resolveSafePath(workspaceRoot, relPath);
      if (!absPath) return sendJson(res, 403, { error: "Path outside workspace" });
      fs3.mkdirSync(path3.dirname(absPath), { recursive: true });
      const tmp = `${absPath}.tmp.${Date.now()}`;
      fs3.writeFileSync(tmp, svgText, "utf-8");
      fs3.renameSync(tmp, absPath);
      const cleanRel = toPosixRel(workspaceRoot, absPath);
      store.update((draft) => {
        const p = draft.projects[projectId];
        if (p) {
          if (!p.svgAssets.includes(cleanRel)) p.svgAssets.push(cleanRel);
          p.publishMeta.layeredSvgPath = cleanRel;
        }
      });
      broadcastEvent("workspace_changed", { savedSvg: cleanRel });
      return sendJson(res, 200, { ok: true, relPath: cleanRel });
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };
  const handleSaveRasterExport = async (req, res, url) => {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
    try {
      const body = await readJsonBody(req);
      const projectId = String(body.projectId || store.getState().activeProjectId || "");
      const relPath = String(body.relPath || "").replace(/^\/+/, "");
      const dataUrl = String(body.dataUrl || "");
      const kind = String(body.kind || "thumbnail");
      if (!/\.(jpg|jpeg|png)$/i.test(relPath)) {
        return sendJson(res, 400, { error: "Target must be .jpg, .jpeg, or .png" });
      }
      const match = dataUrl.match(/^data:image\/(?:png|jpeg|jpg);base64,(.+)$/i);
      if (!match) return sendJson(res, 400, { error: "Invalid image data URL" });
      const buf = Buffer.from(match[1], "base64");
      const workspaceRoot = store.getState().activeWorkspace;
      const absPath = resolveSafePath(workspaceRoot, relPath);
      if (!absPath) return sendJson(res, 403, { error: "Path outside workspace" });
      fs3.mkdirSync(path3.dirname(absPath), { recursive: true });
      fs3.writeFileSync(absPath, buf);
      const cleanRel = toPosixRel(workspaceRoot, absPath);
      store.update((draft) => {
        const p = draft.projects[projectId];
        if (!p) return;
        if (kind === "thumbnail") {
          if (!p.thumbnails.includes(cleanRel)) p.thumbnails.push(cleanRel);
          p.publishMeta.selectedThumbnailPath = cleanRel;
        } else if (kind === "mask") {
          p.publishMeta.maskPngPath = cleanRel;
        }
      });
      broadcastEvent("workspace_changed", { savedRaster: cleanRel, kind });
      return sendJson(res, 200, { ok: true, relPath: cleanRel, sizeBytes: buf.length });
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };
  const server = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, X-Studio-Token, X-Filename, X-Target-Dir, X-Overwrite, Range"
    );
    res.setHeader("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    const url = new URL(req.url || "/", `http://127.0.0.1:${boundPort}`);
    if (url.pathname === "/health") {
      return sendJson(res, 200, { ok: true, port: boundPort });
    }
    if (url.pathname === "/api/events" && req.method === "GET") {
      if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive"
      });
      res.write(`event: ready
data: ${JSON.stringify({ ok: true, port: boundPort })}

`);
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }
    if (url.pathname.startsWith("/ws/") && (req.method === "GET" || req.method === "HEAD")) {
      return handleWorkspaceFile(req, res, url);
    }
    if (url.pathname === "/api/upload" && req.method === "POST") {
      return handleUpload(req, res, url);
    }
    if (url.pathname === "/api/waveform" && req.method === "GET") {
      return handleWaveform(req, res, url);
    }
    if (url.pathname === "/api/audio-slice" && req.method === "GET") {
      return handleAudioSlice(req, res, url);
    }
    if (url.pathname === "/api/loudness" && req.method === "GET") {
      return handleLoudness(req, res, url);
    }
    if (url.pathname === "/api/capture-frame" && req.method === "POST") {
      return handleCaptureFrame(req, res, url);
    }
    if (url.pathname === "/api/svg-content" && req.method === "GET") {
      return handleSvgContent(req, res, url);
    }
    if (url.pathname === "/api/save-svg" && req.method === "POST") {
      return handleSaveSvg(req, res, url);
    }
    if (url.pathname === "/api/save-raster-export" && req.method === "POST") {
      return handleSaveRasterExport(req, res, url);
    }
    sendJson(res, 404, { error: "Not found" });
  });
  const candidatePorts = Array.from(/* @__PURE__ */ new Set([preferredPort, 47821, 47822, 47823]));
  let started = false;
  for (const p of candidatePorts) {
    try {
      await new Promise((resolve, reject) => {
        const onErr = (err) => {
          server.removeListener("error", onErr);
          reject(err);
        };
        server.once("error", onErr);
        server.listen(p, "127.0.0.1", () => {
          server.removeListener("error", onErr);
          boundPort = p;
          started = true;
          resolve();
        });
      });
      if (started) break;
    } catch {
    }
  }
  if (!started) {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        boundPort = typeof addr === "object" && addr ? addr.port : preferredPort;
        resolve();
      });
    });
  }
  resetWatchers(store.getState().activeWorkspace);
  return {
    port: boundPort,
    baseUrl: `http://127.0.0.1:${boundPort}`,
    token,
    broadcastEvent,
    resetWatchers,
    close: async () => {
      if (watchTimer) clearTimeout(watchTimer);
      while (watchers.length > 0) watchers.pop()?.close();
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
        }
      }
      sseClients.clear();
      await new Promise((resolve) => server.close(() => resolve()));
    }
  };
}

// server/host.ts
import fs4 from "node:fs";
import path4 from "node:path";
import { fileURLToPath } from "node:url";
function configuredHost() {
  const raw = process.env.VIDEO_STUDIO_HOST?.trim().toLowerCase();
  return raw === "claude" || raw === "antigravity" ? raw : void 0;
}
function detectHost(clientName) {
  return configuredHost() ?? (/claude/i.test(clientName ?? "") ? "claude" : "antigravity");
}
function claudeInstructions() {
  try {
    const here = path4.dirname(fileURLToPath(import.meta.url));
    return fs4.readFileSync(path4.resolve(here, "..", "claude", "INSTRUCTIONS.md"), "utf-8").trim();
  } catch {
    return void 0;
  }
}

// server/qc.ts
import { execFile as execFile3 } from "node:child_process";
import fs5 from "node:fs";
import { promisify as promisify3 } from "node:util";
var execFileAsync3 = promisify3(execFile3);
async function runQuickQcAudit(workspaceRoot, videoRelPath, range) {
  const absPath = resolveSafePath(workspaceRoot, videoRelPath);
  if (!absPath || !fs5.existsSync(absPath)) {
    throw new Error(`Video not found in workspace: ${videoRelPath}`);
  }
  const probe = await probeMedia(workspaceRoot, videoRelPath);
  const totalDur = probe?.durationSec ?? 0;
  const reqStart = range?.startSec !== void 0 && Number.isFinite(range.startSec) ? Math.max(0, range.startSec) : void 0;
  const reqEnd = range?.endSec !== void 0 && Number.isFinite(range.endSec) ? Math.max(0, range.endSec) : void 0;
  const hasRange = reqStart !== void 0 || reqEnd !== void 0;
  const startSec = hasRange ? Math.min(totalDur || Infinity, reqStart ?? 0) : 0;
  const endSec = hasRange ? reqEnd !== void 0 ? Math.min(totalDur || reqEnd, reqEnd) : totalDur : totalDur;
  const isScoped = hasRange && endSec > startSec + 0.05 && (startSec > 0.05 || totalDur > 0 && endSec < totalDur - 0.05);
  const anomalies = [];
  const metrics = {
    resolution: probe ? `${probe.width}x${probe.height}` : "unknown",
    fps: probe?.avgFps || probe?.rFps || 0,
    durationSec: probe?.durationSec ?? 0,
    sizeMb: probe ? Number((probe.sizeBytes / (1024 * 1024)).toFixed(2)) : 0,
    colorTags: probe ? `${probe.colorSpace || "unset"} / ${probe.colorTransfer || "unset"}` : "unknown"
  };
  if (probe?.isHLG) {
    anomalies.push({
      id: "hlg-warning",
      timeSec: 0,
      severity: "warn",
      category: "color",
      message: "10-bit HLG stream detected \u2014 run macOS Apple ColorSync avconvert before editing."
    });
  }
  try {
    const { stdout } = await execFileAsync3(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_packets",
        "-show_entries",
        "packet=codec_type,pts_time,dts_time,size,flags",
        "-of",
        "json",
        absPath
      ],
      { timeout: 3e4, maxBuffer: 64 * 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout);
    const packets = parsed.packets ?? [];
    const inRange = (ptsStr) => {
      if (!isScoped) return true;
      const t = Number(ptsStr);
      return Number.isFinite(t) && t >= startSec && t <= endSec;
    };
    const vPackets = packets.filter((p) => p.codec_type === "video" && inRange(p.pts_time));
    const aPackets = packets.filter((p) => p.codec_type === "audio" && inRange(p.pts_time));
    const vPts = vPackets.map((p) => Number(p.pts_time)).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    const expectedDt = metrics.fps && metrics.fps > 20 ? 1 / metrics.fps : 1 / 30;
    let badDt = 0;
    let ptsNeDts = 0;
    let firstBadDtTime = 0;
    for (let i = 1; i < vPts.length; i++) {
      const dt = vPts[i] - vPts[i - 1];
      if (Math.abs(dt - expectedDt) > 2e-3) {
        badDt++;
        if (badDt === 1) firstBadDtTime = vPts[i];
      }
    }
    for (const p of vPackets) {
      const pts = Number(p.pts_time);
      const dts = Number(p.dts_time);
      if (Number.isFinite(pts) && Number.isFinite(dts) && Math.abs(pts - dts) > 1e-3) {
        ptsNeDts++;
      }
    }
    let peakBitsPerSec = 0;
    let left = 0;
    let windowBytes = 0;
    const sized = vPackets.map((p) => ({ t: Number(p.pts_time) || 0, sz: Number(p.size) || 0 })).sort((a, b) => a.t - b.t);
    for (let right = 0; right < sized.length; right++) {
      windowBytes += sized[right].sz;
      while (left < right && sized[right].t - sized[left].t > 1) {
        windowBytes -= sized[left].sz;
        left++;
      }
      if (windowBytes * 8 > peakBitsPerSec) peakBitsPerSec = windowBytes * 8;
    }
    const bFrames = ptsNeDts > 0 ? ptsNeDts : 0;
    const peakMbps = Number((peakBitsPerSec / 1e6).toFixed(2));
    const vFirst = vPts.length > 0 ? vPts[0] : 0;
    const vLast = vPts.length > 0 ? vPts[vPts.length - 1] + expectedDt : 0;
    const aPts = aPackets.map((p) => Number(p.pts_time)).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    const aFirst = aPts.length > 0 ? aPts[0] : 0;
    const aLast = aPts.length > 0 ? aPts[aPts.length - 1] : 0;
    const vaDelta = aPts.length > 0 && vPts.length > 0 ? isScoped ? Number(Math.abs(vLast - vFirst - (aLast - aFirst)).toFixed(4)) : Number(Math.abs(vLast - aLast).toFixed(4)) : 0;
    metrics.badDt = badDt;
    metrics.bFrames = bFrames;
    metrics.ptsNeDts = ptsNeDts;
    metrics.peakBitrateMbps = peakMbps;
    metrics.videoAudioDeltaSec = vaDelta;
    if (badDt > 0) {
      anomalies.push({
        id: "bad-dt",
        timeSec: Number(firstBadDtTime.toFixed(3)),
        frame: Math.round(firstBadDtTime * (metrics.fps || 30)),
        severity: "error",
        category: "cadence",
        message: `${badDt} frame interval spikes detected (first at ${firstBadDtTime.toFixed(2)}s). Check native 1.00x CFR base.`
      });
    }
    if (ptsNeDts > 0) {
      anomalies.push({
        id: "pts-dts",
        timeSec: 0,
        severity: "warn",
        category: "codec",
        message: `Found ${ptsNeDts} packets where PTS != DTS (B-frames present; re-encode with -bf 0).`
      });
    }
    if (peakMbps > 9.5) {
      anomalies.push({
        id: "bitrate-peak",
        timeSec: 0,
        severity: "warn",
        category: "bitrate",
        message: `1s bitrate peak ${peakMbps} Mbps exceeds 9.5 Mbps VBV ceiling.`
      });
    }
    if (vaDelta >= 0.04) {
      anomalies.push({
        id: "av-delta",
        timeSec: Math.max(0, vLast - 1),
        severity: "warn",
        category: "sync",
        message: `Video/audio end delta is ${vaDelta}s (target < 0.04s).`
      });
    }
  } catch (err) {
    anomalies.push({
      id: "probe-err",
      timeSec: 0,
      severity: "warn",
      category: "probe",
      message: `Packet scan warning: ${err instanceof Error ? err.message : String(err)}`
    });
  }
  try {
    const ffmpegArgs = isScoped ? [
      "-hide_banner",
      "-nostats",
      "-ss",
      String(startSec),
      "-t",
      String(Math.max(0.5, endSec - startSec)),
      "-i",
      absPath,
      "-af",
      "ebur128=framelog=quiet",
      "-f",
      "null",
      "-"
    ] : ["-hide_banner", "-nostats", "-i", absPath, "-af", "ebur128=framelog=quiet", "-f", "null", "-"];
    const { stderr } = await execFileAsync3("ffmpeg", ffmpegArgs, {
      timeout: 3e4,
      maxBuffer: 4 * 1024 * 1024
    });
    const lufsMatch = stderr.match(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/);
    if (lufsMatch) {
      metrics.lufsIntegrated = Number(lufsMatch[1]);
    }
  } catch {
  }
  const hasError = anomalies.some((a) => a.severity === "error");
  return {
    videoPath: videoRelPath,
    source: "quick_probe",
    passed: !hasError,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    ...isScoped ? { checkedRange: { startSec: Number(startSec.toFixed(2)), endSec: Number(endSec.toFixed(2)) } } : {},
    metrics,
    anomalies
  };
}

// server/skills.ts
import fs6 from "node:fs";
import os2 from "node:os";
import path5 from "node:path";
function parseFrontmatter(mdText) {
  if (!mdText.startsWith("---")) return {};
  const endIdx = mdText.indexOf("\n---", 3);
  if (endIdx === -1) return {};
  const block = mdText.slice(3, endIdx).trim();
  const lines = block.split(/\r?\n/);
  const result = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const nameMatch = line.match(/^name:\s*(.+)$/);
    if (nameMatch) {
      result.name = nameMatch[1].replace(/^["']|["']$/g, "").trim();
      continue;
    }
    const descMatch = line.match(/^description:\s*(.*)$/);
    if (descMatch) {
      let val = descMatch[1].trim();
      if (val === ">-" || val === ">" || val === "|") {
        const buf = [];
        while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) {
          i++;
          buf.push(lines[i].trim());
        }
        val = buf.join(" ");
      }
      result.description = val.replace(/^["']|["']$/g, "").trim();
    }
  }
  return result;
}
function extractReadmeSummary(readmeText) {
  const lines = readmeText.split(/\r?\n/).map((l) => l.trim());
  let heading;
  let body;
  for (const line of lines) {
    if (!line || line.startsWith("!") || line.startsWith("[![")) continue;
    if (line.startsWith("#") && !heading) {
      heading = line.replace(/^#+\s*/, "").trim();
      continue;
    }
    if (!line.startsWith("#") && !line.startsWith("```") && line.length > 20) {
      body = line;
      break;
    }
  }
  return { name: heading, description: body };
}
function scanSkillRoot(rootDir, source, pluginName) {
  if (!fs6.existsSync(rootDir)) return [];
  let entries;
  try {
    entries = fs6.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const fullDir = path5.join(rootDir, entry.name);
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const skillMd = path5.join(fullDir, "SKILL.md");
    const readmeMd = path5.join(fullDir, "README.md");
    if (fs6.existsSync(skillMd)) {
      try {
        const text = fs6.readFileSync(skillMd, "utf-8");
        const fm = parseFrontmatter(text);
        out.push({
          id: entry.name,
          name: fm.name || entry.name,
          description: fm.description || `Skill at ${entry.name}`,
          source,
          pluginName,
          skillMdPath: skillMd
        });
        continue;
      } catch {
      }
    }
    if (fs6.existsSync(readmeMd)) {
      try {
        const text = fs6.readFileSync(readmeMd, "utf-8");
        const meta = extractReadmeSummary(text);
        out.push({
          id: entry.name,
          name: entry.name,
          description: meta.description || meta.name || `Workspace skill pack (${entry.name})`,
          source,
          pluginName,
          skillMdPath: readmeMd
        });
        continue;
      } catch {
      }
    }
    const nestedSkillsDir = path5.join(fullDir, "skills");
    if (source === "workspace" && fs6.existsSync(nestedSkillsDir)) {
      out.push({
        id: entry.name,
        name: entry.name,
        description: `Skill bundle (${entry.name})`,
        source,
        skillMdPath: nestedSkillsDir
      });
    }
  }
  return out;
}
function discoverAllSkills(workspaceRoot, includePlugins = true, host = "antigravity") {
  const byId = /* @__PURE__ */ new Map();
  const workspaceCandidates = [
    path5.join(workspaceRoot, "skills"),
    path5.join(workspaceRoot, ".agents", "skills"),
    path5.join(workspaceRoot, "_agents", "skills"),
    ...host === "claude" ? [path5.join(workspaceRoot, ".claude", "skills")] : []
  ];
  for (const dir of workspaceCandidates) {
    for (const s of scanSkillRoot(dir, "workspace")) {
      if (!byId.has(s.id)) byId.set(s.id, s);
    }
  }
  const globalSkillsDir = host === "claude" ? path5.join(os2.homedir(), ".claude", "skills") : path5.join(os2.homedir(), ".gemini", "config", "skills");
  for (const s of scanSkillRoot(globalSkillsDir, "global")) {
    if (!byId.has(s.id)) byId.set(s.id, s);
  }
  if (includePlugins && host === "antigravity") {
    const pluginsDir = path5.join(os2.homedir(), ".gemini", "config", "plugins");
    if (fs6.existsSync(pluginsDir)) {
      try {
        for (const pEntry of fs6.readdirSync(pluginsDir, { withFileTypes: true })) {
          if (pEntry.name.startsWith(".") || pEntry.name === "video-studio") continue;
          const pSkillsDir = path5.join(pluginsDir, pEntry.name, "skills");
          for (const s of scanSkillRoot(pSkillsDir, "plugin", pEntry.name)) {
            const uniqueKey = byId.has(s.id) ? `${pEntry.name}:${s.id}` : s.id;
            if (!byId.has(uniqueKey)) {
              byId.set(uniqueKey, { ...s, id: uniqueKey });
            }
          }
        }
      } catch {
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const rank = { workspace: 0, global: 1, plugin: 2 };
    if (rank[a.source] !== rank[b.source]) return rank[a.source] - rank[b.source];
    return a.name.localeCompare(b.name);
  });
}

// server/index.ts
var execFileAsync4 = promisify4(execFile4);
var APP_URI = "ui://video-studio/app.html";
function isVideoWorkspaceDir(dirPath) {
  return fs7.existsSync(dirPath) && fs7.existsSync(path6.join(dirPath, "raw_footage")) && fs7.existsSync(path6.join(dirPath, "export"));
}
function resolveDefaultWorkspace() {
  if (process.env.VIDEO_STUDIO_DEFAULT_WORKSPACE?.trim()) {
    return expandHomeDir(process.env.VIDEO_STUDIO_DEFAULT_WORKSPACE);
  }
  try {
    const serverRealPath = fs7.realpathSync(fileURLToPath2(import.meta.url));
    const pluginParent = path6.resolve(path6.dirname(serverRealPath), "..", "..");
    if (isVideoWorkspaceDir(pluginParent)) return pluginParent;
  } catch {
  }
  const cwd = process.cwd();
  if (cwd && cwd !== path6.parse(cwd).root && cwd !== os3.homedir() && isVideoWorkspaceDir(cwd)) {
    return cwd;
  }
  return path6.join(os3.homedir(), "VideoStudioWorkspace");
}
var DEFAULT_WORKSPACE = resolveDefaultWorkspace();
var ALLOWED_ASSET_ROOTS = [
  "raw_footage/",
  "assets/",
  "reference/",
  "prompts/",
  "styles/",
  "templates/",
  "scratch/",
  "export/"
];
function parseArgs() {
  let dataDir = process.env.PLUGIN_DATA || path6.join(os3.homedir(), ".gemini", "video-studio-data");
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith("--data-dir=")) {
      dataDir = arg.slice("--data-dir=".length);
    }
  }
  return { dataDir };
}
function getUiHtmlPath() {
  if (process.env.VIDEO_STUDIO_APP_HTML) {
    return process.env.VIDEO_STUDIO_APP_HTML;
  }
  const here = path6.dirname(fileURLToPath2(import.meta.url));
  const candidate = path6.resolve(here, "ui", "index.html");
  if (fs7.existsSync(candidate)) return candidate;
  return path6.resolve(here, "..", "dist", "ui", "index.html");
}
function makeTextResult(text, structuredContent) {
  return {
    content: [{ type: "text", text }],
    ...structuredContent ? { structuredContent } : {}
  };
}
function makeErrorResult(message) {
  return {
    isError: true,
    content: [{ type: "text", text: message }]
  };
}
async function main() {
  const { dataDir } = parseArgs();
  const store = new StateStore(dataDir, DEFAULT_WORKSPACE);
  store.update((draft) => {
    if (!fs7.existsSync(draft.activeWorkspace)) {
      draft.activeWorkspace = DEFAULT_WORKSPACE;
    }
    ensureWorkspaceStructure(draft.activeWorkspace);
    discoverAndSyncProjects(draft);
  });
  const preferredPort = Number(process.env.VIDEO_STUDIO_MEDIA_PORT) || 47821;
  const media = await startMediaServer(store, dataDir, preferredPort);
  const cspOrigins = Array.from(
    /* @__PURE__ */ new Set([
      media.baseUrl,
      "http://127.0.0.1:47821",
      "http://127.0.0.1:47822",
      "http://127.0.0.1:47823"
    ])
  );
  const resourceUiMeta = {
    prefersBorder: false,
    csp: {
      resourceDomains: [
        ...cspOrigins,
        "https://fonts.googleapis.com",
        "https://fonts.gstatic.com"
      ],
      connectDomains: cspOrigins,
      // Claude refuses IP addresses in frameDomains; its storyboard preview uses srcdoc instead.
      ...configuredHost() === "claude" ? {} : { frameDomains: cspOrigins }
    }
  };
  const server = new McpServer(
    { name: "video-studio", version: "1.0.0" },
    {
      capabilities: { resources: {}, tools: {} },
      ...configuredHost() === "claude" ? { instructions: claudeInstructions() } : {}
    }
  );
  const currentHost = () => detectHost(server.server.getClientVersion()?.name);
  registerAppResource(
    server,
    "Video Studio",
    APP_URI,
    {
      description: "Video Studio interactive UI",
      _meta: { ui: resourceUiMeta }
    },
    async () => {
      const htmlPath = getUiHtmlPath();
      const html = fs7.existsSync(htmlPath) ? fs7.readFileSync(htmlPath, "utf-8") : `<!doctype html><html><body><h2>Video Studio UI not built yet (${htmlPath})</h2></body></html>`;
      return {
        contents: [
          {
            uri: APP_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: { ui: resourceUiMeta }
          }
        ]
      };
    }
  );
  registerAppTool(
    server,
    "open_video_studio",
    {
      title: "Video Studio",
      description: "Open or update the interactive Video Studio panel (side pane or full-page sidebar). All arguments are optional; empty input opens the active workspace and automatically scaffolds missing video folders.",
      inputSchema: {
        workspacePath: z.string().optional().describe("Workspace path (created with standard folders if missing)"),
        projectId: z.string().optional().describe("Project ID to focus"),
        tab: z.enum(["ingest", "watch", "storyboard", "qc", "publish"]).optional().describe("Tab to focus inside Video Studio"),
        videoPath: z.string().optional().describe("Workspace-relative path to video to load in Watch tab"),
        storyboardPath: z.string().optional().describe("Workspace-relative path to HTML storyboard"),
        seekSec: z.number().optional().describe("Seek Watch player to timestamp in seconds")
      },
      _meta: {
        ui: { resourceUri: APP_URI },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "Video Studio", hideFloatingComposer: true },
            { type: "global", title: "Video Studio" }
          ]
        }
      }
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
          draft.activeTab = args.tab;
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
        openAnnotations: openNotes
      };
      return makeTextResult(
        `Video Studio ready (${next.activeWorkspace}, project=${next.activeProjectId || "none"}, tab=${next.activeTab}, openAnnotations=${openNotes}).`,
        summary
      );
    }
  );
  server.registerTool(
    "update_pipeline_stage",
    {
      title: "Update Video Pipeline Stage",
      description: "Push live production stage progress and log lines into Video Studio's Render & QC progress tracker.",
      inputSchema: {
        projectId: z.string(),
        stage: z.string().describe("Stage label e.g. audit, colorsync, storyboard, base_cut, render, mix, encode, qc, done"),
        progress: z.number().min(0).max(100),
        status: z.enum(["idle", "running", "done", "error"]).optional(),
        message: z.string().optional()
      }
    },
    async (args) => {
      const next = store.update((draft) => {
        discoverAndSyncProjects(draft);
        const proj = draft.projects[args.projectId] ?? (draft.projects[args.projectId] = createEmptyProject(args.projectId, args.projectId, 1));
        proj.pipelineStage = args.stage;
        proj.pipelineProgress = Math.round(args.progress);
        proj.pipelineStatus = args.status ?? (args.progress >= 100 ? "done" : "running");
        if (args.message) {
          proj.pipelineLog.push({
            ts: (/* @__PURE__ */ new Date()).toISOString(),
            stage: args.stage,
            message: args.message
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
        message: args.message
      });
      return makeTextResult(
        `Updated pipeline for ${args.projectId}: ${args.stage} (${Math.round(args.progress)}%)`,
        { ok: true, updatedAt: next.updatedAt }
      );
    }
  );
  server.registerTool(
    "load_storyboard",
    {
      title: "Load Storyboard in Video Studio",
      description: "Register a generated HTML storyboard (and optional companion JSON) in Video Studio and switch to the Storyboard Gate tab.",
      inputSchema: {
        projectId: z.string(),
        htmlPath: z.string().describe("Workspace-relative path to *_storyboard.html"),
        jsonPath: z.string().optional().describe("Optional workspace-relative path to *_storyboard.json")
      }
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const absHtml = resolveSafePath(root, args.htmlPath);
      if (!absHtml || !fs7.existsSync(absHtml)) {
        return makeErrorResult(`Storyboard HTML not found in workspace: ${args.htmlPath}`);
      }
      store.update((draft) => {
        discoverAndSyncProjects(draft);
        const proj = draft.projects[args.projectId] ?? (draft.projects[args.projectId] = createEmptyProject(args.projectId, args.projectId, 1));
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
    }
  );
  server.registerTool(
    "load_qc_report",
    {
      title: "Load QC Report in Video Studio",
      description: "Push automated cadence/freeze/bitrate/audio QC metrics, anomaly timestamps, and contact sheets to Video Studio's QC Inspector.",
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
          colorTags: z.string().optional()
        }),
        anomalies: z.array(
          z.object({
            timeSec: z.number(),
            frame: z.number().optional(),
            severity: z.enum(["error", "warn", "info"]),
            category: z.string(),
            message: z.string()
          })
        ).optional(),
        contactSheetPath: z.string().optional(),
        transitionStripPaths: z.array(z.string()).optional()
      }
    },
    async (args) => {
      store.update((draft) => {
        discoverAndSyncProjects(draft);
        const proj = draft.projects[args.projectId] ?? (draft.projects[args.projectId] = createEmptyProject(args.projectId, args.projectId, 1));
        const anomalies = (args.anomalies ?? []).map((a, idx) => ({
          id: `qc-${Date.now()}-${idx}`,
          ...a
        }));
        proj.qcReport = {
          videoPath: args.videoPath,
          source: "agent_deep_audit",
          passed: args.passed,
          updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
          metrics: args.metrics,
          anomalies,
          contactSheetPath: args.contactSheetPath,
          transitionStripPaths: args.transitionStripPaths
        };
        if (args.contactSheetPath && !proj.contactSheets.includes(args.contactSheetPath)) {
          proj.contactSheets.unshift(args.contactSheetPath);
        }
        draft.activeProjectId = args.projectId;
        draft.activeTab = "qc";
        draft.activeChatTask = null;
      });
      return makeTextResult(
        `QC report loaded for ${args.videoPath} (passed=${args.passed}, anomalies=${args.anomalies?.length ?? 0}).`
      );
    }
  );
  server.registerTool(
    "get_pending_annotations",
    {
      title: "Get Pending Video Studio Annotations",
      description: "Retrieve unresolved overall notes, timestamp/range/spatial edit annotations, inline caption edits, storyboard beat diffs, selected skills, and orchestration mode for the project. Pass videoPath to strictly scope notes and caption edits to a single video.",
      inputSchema: {
        projectId: z.string().optional(),
        videoPath: z.string().optional().describe(
          "Optional workspace-relative video path to strictly scope returned notes and caption edits to a single video."
        )
      }
    },
    async (args) => {
      const state = store.getState();
      const pid = args.projectId || state.activeProjectId;
      const proj = state.projects[pid];
      if (!proj) {
        return makeErrorResult(`Project not found: ${pid}`);
      }
      const targetVideoPath = args.videoPath?.trim() || void 0;
      const openAnnotations = proj.annotations.filter((a) => !a.resolved && (!targetVideoPath || a.videoPath === targetVideoPath)).map((a) => ({ ...a, scope: a.scope ?? "precise" }));
      const overallNotes = openAnnotations.filter((a) => a.scope === "overall");
      const preciseAnnotations = openAnnotations.filter((a) => a.scope !== "overall");
      const captionEdits = targetVideoPath ? proj.captionEdits.filter((c) => !c.videoPath || c.videoPath === targetVideoPath) : proj.captionEdits;
      const openStoryboardComments = (proj.storyboardComments ?? []).filter((c) => !c.resolved);
      const allSkills = discoverAllSkills(state.activeWorkspace, true, currentHost());
      const selectedSkillDetails = proj.selectedSkills.map((id) => {
        const found = allSkills.find((s) => s.id === id);
        return found ? { id: found.id, name: found.name, source: found.source, skillMdPath: found.skillMdPath } : { id, name: id, source: "unknown", skillMdPath: "" };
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
        maskPngPath: proj.publishMeta.maskPngPath
      };
      return makeTextResult(JSON.stringify(payload, null, 2), payload);
    }
  );
  server.registerTool(
    "register_layered_asset",
    {
      title: "Register Layered Asset",
      description: "Register a layered SVG or raster layer asset (and optional Gemini interactionId) in Video Studio's Layer & SVG Studio.",
      inputSchema: {
        projectId: z.string(),
        assetPath: z.string().describe("Workspace-relative path to generated .svg, .png, or .jpg asset"),
        interactionId: z.string().optional().describe("Gemini Interactions API response_id for multi-turn edits"),
        label: z.string().optional().describe("Human-readable version label"),
        openInStudio: z.boolean().optional()
      }
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const abs = resolveSafePath(root, args.assetPath);
      if (!abs || !fs7.existsSync(abs)) {
        return makeErrorResult(`Layered asset not found in workspace: ${args.assetPath}`);
      }
      const cleanRel = toPosixRel(root, abs);
      store.update((draft) => {
        discoverAndSyncProjects(draft);
        const proj = draft.projects[args.projectId] ?? (draft.projects[args.projectId] = createEmptyProject(args.projectId, args.projectId, 1));
        if (cleanRel.toLowerCase().endsWith(".svg")) {
          if (!proj.svgAssets.includes(cleanRel)) proj.svgAssets.push(cleanRel);
          proj.publishMeta.layeredSvgPath = cleanRel;
        } else {
          if (!proj.thumbnails.includes(cleanRel)) proj.thumbnails.push(cleanRel);
          proj.publishMeta.selectedThumbnailPath = cleanRel;
        }
        if (args.interactionId) proj.publishMeta.lastInteractionId = args.interactionId;
        const hist = proj.publishMeta.layerHistory ??= [];
        hist.unshift({
          id: `lyr-${Date.now().toString(36)}`,
          label: args.label || path6.basename(cleanRel),
          assetPath: cleanRel,
          interactionId: args.interactionId,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        });
        if (hist.length > 25) proj.publishMeta.layerHistory = hist.slice(0, 25);
        draft.activeProjectId = args.projectId;
        if (args.openInStudio !== false) draft.activeTab = "publish";
        draft.activeChatTask = null;
      });
      return makeTextResult(`Registered layered asset ${cleanRel} for ${args.projectId}.`);
    }
  );
  function sanitizeYouTubeText(s) {
    return s.replace(/>/g, "\u2192").replace(/</g, "\u2190");
  }
  server.registerTool(
    "set_publish_draft",
    {
      title: "Populate Publish Copy & Thumbnail Options",
      description: "Populate Video Studio's Publish tab with generated thumbnail hook options and YouTube Shorts / Facebook Reels copy options, and optionally auto-fill the active draft fields (auto-sanitizing >/< to \u2192/\u2190).",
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
        copyOptions: z.array(
          z.object({
            id: z.string().optional(),
            angle: z.string(),
            hookHeadline: z.string(),
            title: z.string(),
            description: z.string(),
            chapters: z.string().optional(),
            fbCaption: z.string()
          })
        ).optional(),
        openInStudio: z.boolean().optional()
      }
    },
    async (args) => {
      let resultMeta = {};
      store.update((draft) => {
        discoverAndSyncProjects(draft);
        const proj = draft.projects[args.projectId] ?? (draft.projects[args.projectId] = createEmptyProject(args.projectId, args.projectId, 1));
        const normalizedCopyOptions = args.copyOptions ? args.copyOptions.map((opt, idx) => ({
          id: opt.id?.trim() || `opt-${idx + 1}`,
          angle: opt.angle.trim(),
          hookHeadline: opt.hookHeadline.trim(),
          title: opt.title.trim(),
          description: sanitizeYouTubeText(opt.description),
          ...opt.chapters !== void 0 ? { chapters: opt.chapters } : {},
          fbCaption: opt.fbCaption
        })) : void 0;
        const hookPool = args.thumbnailHookOptions ? args.thumbnailHookOptions : normalizedCopyOptions ? normalizedCopyOptions.map((o) => o.hookHeadline) : void 0;
        const normalizedHooks = hookPool ? Array.from(new Set(hookPool.map((h) => h.trim()).filter(Boolean))) : void 0;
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
          if (nextHook !== void 0) proj.publishMeta.hookHeadline = nextHook.trim();
          if (nextTitle !== void 0) proj.publishMeta.title = nextTitle.trim();
          if (nextDesc !== void 0) proj.publishMeta.description = sanitizeYouTubeText(nextDesc);
          if (nextChapters !== void 0) proj.publishMeta.chapters = nextChapters;
          if (nextFb !== void 0) proj.publishMeta.fbCaption = nextFb;
        }
        if (args.ytPublishMode !== void 0) proj.publishMeta.ytPublishMode = args.ytPublishMode;
        if (args.ytScheduledAt !== void 0) proj.publishMeta.ytScheduledAt = args.ytScheduledAt;
        if (args.fbPublishMode !== void 0) proj.publishMeta.fbPublishMode = args.fbPublishMode;
        if (args.fbScheduledAt !== void 0) proj.publishMeta.fbScheduledAt = args.fbScheduledAt;
        if (args.scheduleTimeZone !== void 0) proj.publishMeta.scheduleTimeZone = args.scheduleTimeZone;
        if (args.openInStudio === true) {
          draft.activeProjectId = args.projectId;
          draft.activeTab = "publish";
        }
        draft.activeChatTask = null;
        resultMeta = { ...proj.publishMeta };
      });
      return makeTextResult(
        `Updated Publish options & draft for ${args.projectId}.`,
        { projectId: args.projectId, publishMeta: resultMeta }
      );
    }
  );
  server.registerTool(
    "mark_annotations_resolved",
    {
      title: "Mark Video Studio Annotations Resolved",
      description: "Mark one or more Video Studio annotations as resolved after implementing the requested edits.",
      inputSchema: {
        projectId: z.string(),
        annotationIds: z.array(z.string())
      }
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
    }
  );
  const appMeta = { ui: { resourceUri: APP_URI, visibility: ["app"] } };
  registerAppTool(
    server,
    "app_set_chat_task",
    {
      description: "Track or clear an active same-chat agent task to prevent overlapping triggers.",
      inputSchema: { label: z.string().nullable() },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        draft.activeChatTask = args.label ? { label: args.label, startedAt: (/* @__PURE__ */ new Date()).toISOString() } : null;
      });
      return makeTextResult("ok", { state });
    }
  );
  registerAppTool(
    server,
    "app_get_bootstrap",
    {
      description: "Fetch full Video Studio state, discovered projects, skills catalog, and local media credentials.",
      inputSchema: { includePluginSkills: z.boolean().optional() },
      _meta: appMeta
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
        mediaToken: media.token
      };
      return makeTextResult("ok", data);
    }
  );
  registerAppTool(
    server,
    "app_set_workspace",
    {
      description: "Switch active workspace folder and rescan projects and skills.",
      inputSchema: { workspacePath: z.string() },
      _meta: appMeta
    },
    async (args) => {
      const resolved = expandHomeDir(args.workspacePath);
      const createdDirs = ensureWorkspaceStructure(resolved);
      const state = store.update((draft) => {
        draft.activeWorkspace = resolved;
        draft.activeProjectId = "";
        draft.activeVideoPath = void 0;
        draft.activeStoryboardPath = void 0;
        discoverAndSyncProjects(draft);
      });
      media.resetWatchers(resolved);
      const skills = discoverAllSkills(resolved, true);
      const workspaceUsage = getWorkspaceCleanupUsage(resolved);
      return makeTextResult("ok", { state, skills, workspaceUsage, createdDirs });
    }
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
        seekSec: z.number().optional()
      },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        if (draft.projects[args.projectId]) {
          draft.activeProjectId = args.projectId;
          const p = draft.projects[args.projectId];
          draft.activeVideoPath = args.videoPath || p.masterVideos[0] || p.colorSyncFiles[0] || p.rawFiles[0] || p.previewVideos[0];
          draft.activeStoryboardPath = args.storyboardPath || p.storyboards[0]?.htmlPath;
        }
        if (args.compareVideoPath !== void 0) {
          draft.compareVideoPath = args.compareVideoPath || void 0;
        }
        if (args.tab) draft.activeTab = args.tab;
        if (typeof args.seekSec === "number") draft.requestedSeekSec = Math.max(0, args.seekSec);
      });
      return makeTextResult("ok", { state });
    }
  );
  registerAppTool(
    server,
    "app_create_project",
    {
      description: "Create a new empty project bucket in Video Studio.",
      inputSchema: {
        id: z.string(),
        title: z.string(),
        mode: z.number().int().min(1).max(6).optional()
      },
      _meta: appMeta
    },
    async (args) => {
      const cleanId = args.id.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || `proj_${Date.now()}`;
      const curRoot = store.getState().activeWorkspace;
      const detectedWorkflowSkills = discoverAllSkills(curRoot, true).filter((s) => /video-creation-workflow/i.test(s.id)).map((s) => s.id);
      const state = store.update((draft) => {
        const mode = args.mode || 1;
        if (!draft.projects[cleanId]) {
          draft.projects[cleanId] = createEmptyProject(
            cleanId,
            args.title || cleanId,
            mode,
            detectedWorkflowSkills
          );
        }
        draft.activeProjectId = cleanId;
        draft.activeTab = "ingest";
      });
      return makeTextResult("ok", { state, createdId: cleanId });
    }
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
        publishMeta: z.object({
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
          copyOptions: z.array(
            z.object({
              id: z.string(),
              angle: z.string(),
              hookHeadline: z.string(),
              title: z.string(),
              description: z.string(),
              chapters: z.string().optional(),
              fbCaption: z.string()
            })
          ).optional()
        }).optional()
      },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        if (args.executionMode) draft.executionMode = args.executionMode;
        if (args.modelProfile) draft.modelProfile = args.modelProfile;
        const proj = draft.projects[args.projectId];
        if (!proj) return;
        if (args.mode) {
          proj.mode = args.mode;
          if (args.applyModeDefaultSkills) {
            proj.selectedSkills = [...MODE_SKILL_DEFAULTS[proj.mode]];
          }
        }
        if (args.subtitleLang !== void 0) proj.subtitleLang = args.subtitleLang;
        if (args.selectedSkills) proj.selectedSkills = Array.from(new Set(args.selectedSkills));
        if (args.lockedVariationId !== void 0) proj.lockedVariationId = args.lockedVariationId;
        if (args.finalizedFootagePath !== void 0) {
          proj.finalizedFootagePath = args.finalizedFootagePath || void 0;
          draft.compareVideoPath = void 0;
        }
        if (args.publishMeta) {
          proj.publishMeta = { ...proj.publishMeta, ...args.publishMeta };
        }
      });
      return makeTextResult("ok", { state });
    }
  );
  registerAppTool(
    server,
    "app_set_theme",
    {
      description: "Update Video Studio surface theme (auto/dark/light) and color accent.",
      inputSchema: {
        themeSurface: z.enum(["auto", "dark", "light"]).optional(),
        themeAccent: z.enum(["antigravity", "orange", "amber", "cobalt", "emerald", "crimson", "mono"]).optional()
      },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        if (args.themeSurface) draft.themeSurface = args.themeSurface;
        if (args.themeAccent) draft.themeAccent = args.themeAccent;
        draft.themeCustomized = !(draft.themeSurface === "auto" && draft.themeAccent === "antigravity");
      });
      return makeTextResult("ok", { state });
    }
  );
  registerAppTool(
    server,
    "app_save_skill_preset",
    {
      description: "Save a custom named skill preset.",
      inputSchema: { name: z.string(), skills: z.array(z.string()), mode: z.number().int().min(1).max(6).optional() },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        const id = `custom-${args.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
        draft.skillPresets.push({
          id,
          name: args.name.trim(),
          mode: args.mode,
          skills: Array.from(new Set(args.skills)),
          builtIn: false
        });
      });
      return makeTextResult("ok", { state });
    }
  );
  registerAppTool(
    server,
    "app_delete_skill_preset",
    {
      description: "Delete a custom skill preset.",
      inputSchema: { presetId: z.string() },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        draft.skillPresets = draft.skillPresets.filter((p) => p.builtIn || p.id !== args.presetId);
      });
      return makeTextResult("ok", { state });
    }
  );
  registerAppTool(
    server,
    "app_refresh_skills",
    {
      description: "Rescan workspace, global, and plugin skills on disk.",
      inputSchema: { includePluginSkills: z.boolean().optional() },
      _meta: appMeta
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const skills = discoverAllSkills(root, args.includePluginSkills ?? true, currentHost());
      return makeTextResult("ok", { skills });
    }
  );
  registerAppTool(
    server,
    "app_probe_media",
    {
      description: "Run ffprobe audit on one or more workspace-relative media files.",
      inputSchema: { projectId: z.string(), paths: z.array(z.string()) },
      _meta: appMeta
    },
    async (args) => {
      const workspaceRoot = store.getState().activeWorkspace;
      const results = {};
      for (const rel of args.paths) {
        const p = await probeMedia(workspaceRoot, rel);
        if (p) results[rel] = p;
      }
      const state = store.update((draft) => {
        const proj = draft.projects[args.projectId];
        if (!proj) return;
        for (const [k, v] of Object.entries(results)) {
          proj.probes[k] = v;
        }
      });
      return makeTextResult("ok", { state, probes: results });
    }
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
        projectId: z.string().optional()
      },
      _meta: appMeta
    },
    async (args) => {
      const src = expandHomeDir(args.sourceAbsPath);
      if (!fs7.existsSync(src) || !fs7.statSync(src).isFile()) {
        return makeErrorResult(`Source file not found: ${src}`);
      }
      if (!/\.(mp4|mov|mkv|webm|mp3|wav|m4a|aac|jpg|jpeg|png|webp|svg|md|txt|json|html|css|pdf)$/i.test(src)) {
        return makeErrorResult(`Unsupported file extension: ${path6.basename(src)}`);
      }
      const workspaceRoot = store.getState().activeWorkspace;
      const targetDirClean = args.targetDir.replace(/^\/+|\/+$/g, "") || "raw_footage";
      const destDirAbs = resolveSafePath(workspaceRoot, targetDirClean);
      if (!destDirAbs) return makeErrorResult(`Invalid target directory: ${targetDirClean}`);
      fs7.mkdirSync(destDirAbs, { recursive: true });
      let filename = path6.basename(src);
      let destAbs = resolveSafePath(workspaceRoot, path6.join(targetDirClean, filename));
      if (!destAbs) return makeErrorResult("Invalid target filename");
      if (fs7.existsSync(destAbs)) {
        const ext = path6.extname(filename);
        const stem = path6.basename(filename, ext);
        let idx = 2;
        while (fs7.existsSync(destAbs)) {
          filename = `${stem}_${idx}${ext}`;
          destAbs = resolveSafePath(workspaceRoot, path6.join(targetDirClean, filename));
          idx++;
        }
      }
      if (args.operation === "move") {
        try {
          fs7.renameSync(src, destAbs);
        } catch {
          fs7.copyFileSync(src, destAbs);
          fs7.unlinkSync(src);
        }
      } else {
        fs7.copyFileSync(src, destAbs);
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
    }
  );
  registerAppTool(
    server,
    "app_get_timeline_data",
    {
      description: "Load parsed segment offsets, A/B cutaways, captions, and foley cues for a project.",
      inputSchema: { projectId: z.string() },
      _meta: appMeta
    },
    async (args) => {
      const state = store.getState();
      const proj = state.projects[args.projectId];
      if (!proj) return makeErrorResult(`Project not found: ${args.projectId}`);
      const timeline = loadProjectTimeline(state.activeWorkspace, proj);
      return makeTextResult("ok", { timeline });
    }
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
        spatial: z.object({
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
            y2: z.number().optional()
          })
        }).optional()
      },
      _meta: appMeta
    },
    async (args) => {
      const current = store.getState();
      const proj = current.projects[args.projectId];
      if (!proj) return makeErrorResult(`Project not found: ${args.projectId}`);
      const isOverall = args.scope === "overall";
      const t = isOverall ? 0 : args.timeSec ?? 0;
      const timeline = isOverall ? null : loadProjectTimeline(current.activeWorkspace, proj);
      const rawTimeSec = isOverall || !timeline ? void 0 : mapEditToRaw(t, timeline.segments);
      const rawEndSec = !isOverall && timeline && args.endSec !== void 0 ? mapEditToRaw(args.endSec, timeline.segments) : void 0;
      const newAnn = {
        id: `ann-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        videoPath: args.videoPath,
        scope: isOverall ? "overall" : "precise",
        timeSec: Number(t.toFixed(3)),
        endSec: !isOverall && args.endSec !== void 0 ? Number(args.endSec.toFixed(3)) : void 0,
        rawTimeSec,
        rawEndSec,
        frameNumber: isOverall ? 0 : Math.round(t * 30),
        tag: args.tag,
        note: args.note.trim(),
        spatial: isOverall ? void 0 : args.spatial,
        resolved: false,
        createdAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      const state = store.update((draft) => {
        draft.projects[args.projectId]?.annotations.push(newAnn);
      });
      return makeTextResult("ok", { state, annotation: newAnn });
    }
  );
  registerAppTool(
    server,
    "app_delete_annotation",
    {
      description: "Delete an annotation by ID.",
      inputSchema: { projectId: z.string(), annotationId: z.string() },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (p) p.annotations = p.annotations.filter((a) => a.id !== args.annotationId);
      });
      return makeTextResult("ok", { state });
    }
  );
  registerAppTool(
    server,
    "app_toggle_annotation_resolved",
    {
      description: "Toggle resolved status on an annotation.",
      inputSchema: { projectId: z.string(), annotationId: z.string() },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        const ann = draft.projects[args.projectId]?.annotations.find((a) => a.id === args.annotationId);
        if (ann) ann.resolved = !ann.resolved;
      });
      return makeTextResult("ok", { state });
    }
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
        newHl: z.string().optional()
      },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (!p) return;
        const targetVp = args.videoPath || "";
        p.captionEdits = p.captionEdits.filter(
          (c) => !(c.index === args.index && (c.videoPath || "") === targetVp)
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
            updatedAt: (/* @__PURE__ */ new Date()).toISOString()
          });
        }
      });
      return makeTextResult("ok", { state });
    }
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
        updatedPlan: z.string()
      },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (!p) return;
        p.beatDiffs = p.beatDiffs.filter(
          (b) => !(b.variationId === args.variationId && b.beatKey === args.beatKey)
        );
        if (args.updatedPlan.trim() !== args.originalPlan.trim()) {
          p.beatDiffs.push({
            id: `beat-${args.variationId}-${args.beatKey}`,
            variationId: args.variationId,
            beatKey: args.beatKey,
            originalPlan: args.originalPlan,
            updatedPlan: args.updatedPlan,
            updatedAt: (/* @__PURE__ */ new Date()).toISOString()
          });
        }
      });
      return makeTextResult("ok", { state });
    }
  );
  registerAppTool(
    server,
    "app_run_quick_qc",
    {
      description: "Run automated ffprobe cadence, B-frame, bitrate, and LUFS QC check on a video (full video or a selected startSec..endSec range).",
      inputSchema: {
        projectId: z.string(),
        videoPath: z.string(),
        startSec: z.number().min(0).optional(),
        endSec: z.number().min(0).optional()
      },
      _meta: appMeta
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const range = args.startSec !== void 0 || args.endSec !== void 0 ? { startSec: args.startSec, endSec: args.endSec } : void 0;
      const report = await runQuickQcAudit(root, args.videoPath, range);
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (p) p.qcReport = report;
      });
      return makeTextResult("ok", { state, qcReport: report });
    }
  );
  registerAppTool(
    server,
    "app_get_storyboard_json",
    {
      description: "Read and parse *_storyboard.json metadata and beat plans.",
      inputSchema: { jsonPath: z.string() },
      _meta: appMeta
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const abs = resolveSafePath(root, args.jsonPath);
      if (!abs || !fs7.existsSync(abs)) {
        return makeErrorResult(`Storyboard JSON not found: ${args.jsonPath}`);
      }
      const parsed = JSON.parse(fs7.readFileSync(abs, "utf-8"));
      return makeTextResult("ok", { storyboard: parsed });
    }
  );
  const openInFileManager = async (absTarget, selectFile) => {
    if (process.platform === "darwin") {
      await execFileAsync4("open", selectFile ? ["-R", absTarget] : [absTarget], { timeout: 5e3 });
    } else if (process.platform === "win32") {
      await execFileAsync4("explorer.exe", selectFile ? [`/select,${absTarget}`] : [absTarget], {
        timeout: 5e3
      });
    } else {
      await execFileAsync4("xdg-open", [selectFile ? path6.dirname(absTarget) : absTarget], {
        timeout: 5e3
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
        createIfMissing: z.boolean().optional()
      },
      _meta: appMeta
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const cleanRel = args.relPath.replace(/^\/+|\/+$/g, "");
      const abs = resolveSafePath(root, cleanRel);
      if (!abs) {
        return makeErrorResult(`Invalid workspace path: ${args.relPath}`);
      }
      if (args.isDir) {
        if (!fs7.existsSync(abs)) {
          if (args.createIfMissing && ALLOWED_ASSET_ROOTS.some((p) => `${cleanRel}/`.startsWith(p))) {
            fs7.mkdirSync(abs, { recursive: true });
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
      if (!fs7.existsSync(abs)) {
        return makeErrorResult(`File not found in workspace: ${args.relPath}`);
      }
      try {
        await openInFileManager(abs, true);
        return makeTextResult("ok", { revealed: abs });
      } catch (err) {
        return makeErrorResult(`File manager reveal failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  );
  registerAppTool(
    server,
    "app_create_editable_svg_from_thumbnail",
    {
      description: "Create a 1080x1920 multi-layer editable SVG composition from an existing thumbnail/frame or clean Editorial Light backdrop.",
      inputSchema: {
        projectId: z.string(),
        sourceImageRelPath: z.string().optional(),
        hookHeadline: z.string().optional(),
        outputRelPath: z.string().optional()
      },
      _meta: appMeta
    },
    async (args) => {
      const stateSnapshot = store.getState();
      const root = stateSnapshot.activeWorkspace;
      const proj = stateSnapshot.projects[args.projectId];
      if (!proj) return makeErrorResult(`Project not found: ${args.projectId}`);
      const relDest = args.outputRelPath || path6.join("export", "thumbnails", `${args.projectId}_layered.svg`);
      const absDest = resolveSafePath(root, relDest);
      if (!absDest || !relDest.toLowerCase().endsWith(".svg")) {
        return makeErrorResult("Invalid output .svg path");
      }
      fs7.mkdirSync(path6.dirname(absDest), { recursive: true });
      let bgMarkup = `<rect x="0" y="0" width="1080" height="1920" fill="url(#paperGrad)"/>`;
      const srcCandidate = args.sourceImageRelPath || proj.publishMeta.selectedThumbnailPath || proj.publishMeta.speakerRefPath || proj.thumbnails[0];
      if (srcCandidate) {
        const absSrc = resolveSafePath(root, srcCandidate);
        if (absSrc && fs7.existsSync(absSrc) && /\.(jpg|jpeg|png|webp)$/i.test(absSrc)) {
          const ext = path6.extname(absSrc).toLowerCase();
          const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
          const b64 = fs7.readFileSync(absSrc).toString("base64");
          bgMarkup = `<image href="data:${mime};base64,${b64}" x="0" y="0" width="1080" height="1920" preserveAspectRatio="xMidYMid slice"/>`;
        }
      }
      const rawHook = (args.hookHeadline || proj.publishMeta.hookHeadline || proj.title || "Video Hook").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const subLine = `Option ${proj.mode} \xB7 ${proj.subtitleLang}`.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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
      fs7.writeFileSync(absDest, svgDoc, "utf-8");
      const cleanRel = toPosixRel(root, absDest);
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (!p) return;
        if (!p.svgAssets.includes(cleanRel)) p.svgAssets.push(cleanRel);
        p.publishMeta.layeredSvgPath = cleanRel;
      });
      return makeTextResult("ok", { state, relPath: cleanRel });
    }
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
        maskPngPath: z.string().optional()
      },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (!p) return;
        if (args.layeredSvgPath !== void 0) p.publishMeta.layeredSvgPath = args.layeredSvgPath;
        if (args.lastInteractionId !== void 0) p.publishMeta.lastInteractionId = args.lastInteractionId;
        if (args.maskPngPath !== void 0) p.publishMeta.maskPngPath = args.maskPngPath;
      });
      return makeTextResult("ok", { state });
    }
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
        comment: z.string()
      },
      _meta: appMeta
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
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        });
      });
      return makeTextResult("ok", { state });
    }
  );
  registerAppTool(
    server,
    "app_toggle_storyboard_comment_resolved",
    {
      description: "Toggle resolved status on a storyboard comment.",
      inputSchema: { projectId: z.string(), commentId: z.string() },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        const c = draft.projects[args.projectId]?.storyboardComments?.find(
          (x) => x.id === args.commentId
        );
        if (c) c.resolved = !c.resolved;
      });
      return makeTextResult("ok", { state });
    }
  );
  registerAppTool(
    server,
    "app_delete_storyboard_comment",
    {
      description: "Delete a storyboard comment.",
      inputSchema: { projectId: z.string(), commentId: z.string() },
      _meta: appMeta
    },
    async (args) => {
      const state = store.update((draft) => {
        const p = draft.projects[args.projectId];
        if (p) {
          p.storyboardComments = (p.storyboardComments ?? []).filter((c) => c.id !== args.commentId);
        }
      });
      return makeTextResult("ok", { state });
    }
  );
  registerAppTool(
    server,
    "app_delete_asset",
    {
      description: "Safely delete a completed or unnecessary media/reference/scratch/export file inside allowed asset folders.",
      inputSchema: { projectId: z.string(), relPath: z.string() },
      _meta: appMeta
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      const cleanRel = args.relPath.replace(/^\/+/, "");
      if (!ALLOWED_ASSET_ROOTS.some((prefix) => cleanRel.startsWith(prefix))) {
        return makeErrorResult(
          `Refused delete: path must reside under ${ALLOWED_ASSET_ROOTS.join(", ")}.`
        );
      }
      const abs = resolveSafePath(root, cleanRel);
      if (!abs || !fs7.existsSync(abs)) {
        return makeErrorResult(`Asset not found: ${cleanRel}`);
      }
      const stat = fs7.statSync(abs);
      if (!stat.isFile()) {
        return makeErrorResult(`Only individual files can be deleted here: ${cleanRel}`);
      }
      try {
        fs7.unlinkSync(abs);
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
          if (p.publishMeta.selectedThumbnailPath === cleanRel) p.publishMeta.selectedThumbnailPath = void 0;
          if (p.publishMeta.layeredSvgPath === cleanRel) p.publishMeta.layeredSvgPath = void 0;
          if (p.publishMeta.speakerRefPath === cleanRel) p.publishMeta.speakerRefPath = void 0;
          if (p.publishMeta.brollRefPath === cleanRel) p.publishMeta.brollRefPath = void 0;
        }
        if (draft.activeVideoPath === cleanRel) draft.activeVideoPath = void 0;
        if (draft.compareVideoPath === cleanRel) draft.compareVideoPath = void 0;
        if (draft.activeStoryboardPath === cleanRel) draft.activeStoryboardPath = void 0;
        discoverAndSyncProjects(draft);
      });
      media.broadcastEvent("workspace_changed", { deleted: cleanRel });
      const workspaceUsage = getWorkspaceCleanupUsage(root);
      return makeTextResult("ok", { state, deleted: cleanRel, workspaceUsage });
    }
  );
  registerAppTool(
    server,
    "app_clean_scratch",
    {
      description: "Clean completed temporary build intermediates (render chunks, frame JPEGs, wav mixes, base mp4s) inside a project's scratch directory while keeping thumb_refs, layers, and offsets.",
      inputSchema: {
        projectId: z.string(),
        mode: z.enum(["caches", "all"]).default("caches")
      },
      _meta: appMeta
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
      if (!scratchAbs || !fs7.existsSync(scratchAbs)) {
        return makeTextResult("ok", { state: cur, freedBytes: 0, removedCount: 0 });
      }
      let freedBytes = 0;
      let removedCount = 0;
      const cacheDirs = /* @__PURE__ */ new Set([
        "render_chunks",
        "full_frames",
        "preview_frames",
        "segs",
        "full_segs",
        "mid_segs",
        "zoom_segs"
      ]);
      const countDirSize = (dir) => {
        let sum = 0;
        for (const e of fs7.readdirSync(dir, { withFileTypes: true })) {
          const p = path6.join(dir, e.name);
          if (e.isDirectory()) sum += countDirSize(p);
          else if (e.isFile()) sum += fs7.statSync(p).size;
        }
        return sum;
      };
      if (args.mode === "all") {
        freedBytes = countDirSize(scratchAbs);
        fs7.rmSync(scratchAbs, { recursive: true, force: true });
        removedCount = 1;
      } else {
        for (const entry of fs7.readdirSync(scratchAbs, { withFileTypes: true })) {
          const full = path6.join(scratchAbs, entry.name);
          if (entry.isDirectory() && cacheDirs.has(entry.name)) {
            freedBytes += countDirSize(full);
            fs7.rmSync(full, { recursive: true, force: true });
            removedCount++;
          } else if (entry.isFile() && (/^(audio_|foley_|base_|full_base|probe_|trimmed_|full_trimmed|full_master)/.test(entry.name) || entry.name.endsWith("_colorsync_rec709.mov"))) {
            freedBytes += fs7.statSync(full).size;
            fs7.unlinkSync(full);
            removedCount++;
          }
        }
      }
      const state = store.update((draft) => {
        discoverAndSyncProjects(draft);
      });
      const workspaceUsage = getWorkspaceCleanupUsage(root);
      return makeTextResult("ok", { state, freedBytes, removedCount, workspaceUsage });
    }
  );
  registerAppTool(
    server,
    "app_clean_workspace",
    {
      description: "Safely clear selected workspace data buckets (scratch, raw_footage, export, temp_misc, reference) while preserving plugin files, skills, reusable scripts, fonts, audio SFX, styles, and templates.",
      inputSchema: {
        targets: z.array(z.enum(["scratch", "raw_footage", "export", "temp_misc", "reference"])).min(1),
        pruneEmptyProjects: z.boolean().optional()
      },
      _meta: appMeta
    },
    async (args) => {
      const root = store.getState().activeWorkspace;
      let resultData = {
        freedBytes: 0,
        removedCount: 0,
        removedProjects: [],
        workspaceUsage: []
      };
      const state = store.update((draft) => {
        resultData = cleanWorkspaceBuckets(
          root,
          args.targets,
          draft,
          args.pruneEmptyProjects ?? true
        );
      });
      media.broadcastEvent("workspace_changed", { cleanedWorkspace: args.targets });
      return makeTextResult("ok", {
        state,
        ...resultData
      });
    }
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
