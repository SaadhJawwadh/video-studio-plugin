import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { createEmptyProject } from "./state.js";
import type {
  MediaProbeInfo,
  ProjectRecord,
  ProjectTimeline,
  StudioState,
  TimelineCaption,
  TimelineCutaway,
  TimelineSegment,
  VideoModeId,
} from "./types.js";

const execFileAsync = promisify(execFile);

export function resolveSafePath(workspaceRoot: string, relPath: string): string | null {
  if (!relPath || typeof relPath !== "string") return null;
  const cleanRel = relPath.replace(/^\/+/, "");
  const rootAbs = path.resolve(workspaceRoot);
  const candidate = path.resolve(rootAbs, cleanRel);
  const rel = path.relative(rootAbs, candidate);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return null;
  }
  if (fs.existsSync(candidate)) {
    try {
      const realRoot = fs.realpathSync(rootAbs);
      const realTarget = fs.realpathSync(candidate);
      const realRel = path.relative(realRoot, realTarget);
      if (realRel === ".." || realRel.startsWith(`..${path.sep}`) || path.isAbsolute(realRel)) {
        return null;
      }
    } catch {
      return null;
    }
  }
  return candidate;
}

export function toPosixRel(workspaceRoot: string, absPath: string): string {
  return path.relative(path.resolve(workspaceRoot), path.resolve(absPath)).split(path.sep).join("/");
}

function parseRate(rateStr?: string): number {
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

export function formatBytes(bytes: number): string {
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

export async function probeMedia(workspaceRoot: string, relPath: string): Promise<MediaProbeInfo | null> {
  const absPath = resolveSafePath(workspaceRoot, relPath);
  if (!absPath || !fs.existsSync(absPath)) return null;
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) return null;

  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", absPath],
      { timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
    );
    const data = JSON.parse(stdout) as {
      format?: { duration?: string; size?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        pix_fmt?: string;
        color_space?: string;
        color_transfer?: string;
        r_frame_rate?: string;
        avg_frame_rate?: string;
        duration?: string;
        channels?: number;
        sample_rate?: string;
      }>;
    };

    const v = data.streams?.find((s) => s.codec_type === "video");
    const a = data.streams?.find((s) => s.codec_type === "audio");
    const durationSec = Number(data.format?.duration ?? v?.duration ?? a?.duration ?? 0) || 0;
    const sizeBytes = Number(data.format?.size ?? stat.size) || stat.size;
    const rFps = parseRate(v?.r_frame_rate);
    const avgFps = parseRate(v?.avg_frame_rate) || rFps;
    const pixFmt = v?.pix_fmt || "";
    const colorSpace = v?.color_space || "";
    const colorTransfer = v?.color_transfer || "";
    const isHLG =
      colorTransfer === "arib-std-b67" ||
      (pixFmt.includes("10le") && colorSpace.includes("bt2020"));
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
      probedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function listFilesShallow(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  try {
    return fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((d) => !d.name.startsWith(".") && d.isFile())
      .map((d) => path.join(dirPath, d.name));
  } catch {
    return [];
  }
}

function listFilesRecursive(dirPath: string, maxDepth = 3, depth = 0): string[] {
  if (depth > maxDepth || !fs.existsSync(dirPath)) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const p = path.join(dirPath, e.name);
    if (e.isFile()) out.push(p);
    else if (e.isDirectory()) out.push(...listFilesRecursive(p, maxDepth, depth + 1));
  }
  return out;
}

function deriveProjectIdFromStem(filename: string): string {
  let stripped = path.basename(filename, path.extname(filename));
  const suffixRe =
    /_(storyboard|a[1-3]|v[1-8]|master|editorial_light|hybrid_zoomed|hybrid_unzoomed|zoomed|unzoomed|marubadi|story|reel|cover|thumb_9x16)$/i;
  while (suffixRe.test(stripped)) {
    stripped = stripped.replace(suffixRe, "");
  }
  return stripped.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "project";
}

function guessModeFromProject(id: string, title: string, storyboardJson: Record<string, unknown> | null): VideoModeId {
  const hay = `${id} ${title} ${JSON.stringify(storyboardJson ?? {})}`.toLowerCase();
  if (hay.includes("edharkaga") || hay.includes("lyric")) return 5;
  if (hay.includes("father_son") || hay.includes("documentary") || hay.includes("interview")) return 6;
  if (hay.includes("sdlc") || hay.includes("ep19") || hay.includes("wall-embedded")) return 4;
  if (hay.includes("ml_types") || hay.includes("taxonomy") || hay.includes("lemo-opuscar") || hay.includes("3d")) return 3;
  if (hay.includes("ep22") || hay.includes("gemini_live") || hay.includes("split-stage")) return 2;
  return 1;
}

function humanTitle(id: string): string {
  return id
    .split(/[_-]+/)
    .filter(Boolean)
    .map((w) => (w === "ds" ? "DS" : w === "ml" ? "ML" : w === "ai" ? "AI" : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}

export function discoverAndSyncProjects(draft: StudioState): void {
  const root = draft.activeWorkspace;
  if (!root || !fs.existsSync(root)) return;

  const exportDir = path.join(root, "export");
  const rawDir = path.join(root, "raw_footage");
  const scratchDir = path.join(root, "scratch");
  const thumbDir = path.join(exportDir, "thumbnails");
  const assetsDir = path.join(root, "assets");
  const referenceDir = path.join(root, "reference");

  const rawFilesAll = listFilesRecursive(rawDir, 2).filter((f) => /\.(mp4|mov|mkv|webm|mp3|wav|m4a|jpg|jpeg|png)$/i.test(f));
  const exportFiles = listFilesRecursive(exportDir, 2);
  const thumbFiles = listFilesShallow(thumbDir).filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f));
  const allAssetsRel = listFilesRecursive(assetsDir, 3).map((f) => toPosixRel(root, f)).sort();
  const refDirs = [
    referenceDir,
    path.join(root, "prompts"),
    path.join(root, "styles"),
    path.join(root, "templates"),
  ];
  const allRefsRel = Array.from(
    new Set(refDirs.flatMap((d) => listFilesRecursive(d, 3).map((f) => toPosixRel(root, f)))),
  ).sort();

  const projectIds = new Set<string>(Object.keys(draft.projects));
  const sbHtmls = exportFiles.filter((f) => /_storyboard\.html$/i.test(f));
  const sbJsons = exportFiles.filter((f) => /_storyboard\.json$/i.test(f));
  const exportVideos = exportFiles.filter((f) => /\.(mp4|mov)$/i.test(f) && !f.includes("previews"));

  for (const f of [...sbHtmls, ...sbJsons, ...exportVideos]) {
    projectIds.add(deriveProjectIdFromStem(f));
  }

  // Also ensure scratch/*_build or *_reel folders surface
  if (fs.existsSync(scratchDir)) {
    try {
      for (const d of fs.readdirSync(scratchDir, { withFileTypes: true })) {
        if (!d.isDirectory() || d.name.startsWith(".")) continue;
        const pid = d.name.replace(/_(build|reel|gawx)$/i, "");
        if (pid) projectIds.add(pid);
      }
    } catch {
      // ignore
    }
  }

  // Track which raw files got linked to a known project
  const linkedRawRelPaths = new Set<string>();

  for (const pid of projectIds) {
    if (!pid) continue;
    const prefix = pid.toLowerCase();
    let sbMeta: Record<string, unknown> | null = null;
    const matchingJsons = sbJsons.filter((f) => path.basename(f).toLowerCase().startsWith(prefix));
    if (matchingJsons[0]) {
      try {
        sbMeta = JSON.parse(fs.readFileSync(matchingJsons[0], "utf-8")) as Record<string, unknown>;
      } catch {
        sbMeta = null;
      }
    }

    const existing = draft.projects[pid];
    const sbTitle = typeof sbMeta?.title === "string" ? sbMeta.title : humanTitle(pid);
    const mode = existing?.mode ?? guessModeFromProject(pid, sbTitle, sbMeta);
    const proj: ProjectRecord = existing
      ? { ...existing, title: existing.title || sbTitle }
      : createEmptyProject(pid, sbTitle, mode);

    // Master videos in export/
    const masters = exportVideos
      .filter((f) => path.basename(f).toLowerCase().startsWith(prefix))
      .map((f) => toPosixRel(root, f))
      .sort();
    proj.masterVideos = masters;

    // Preview videos in export/*previews*
    proj.previewVideos = exportFiles
      .filter((f) => /\.(mp4|mov)$/i.test(f) && f.includes("previews") && f.toLowerCase().includes(prefix.split("_")[0]))
      .map((f) => toPosixRel(root, f))
      .sort();

    // Storyboards
    const htmlMatches = sbHtmls.filter((f) => path.basename(f).toLowerCase().startsWith(prefix));
    proj.storyboards = htmlMatches.map((hf) => {
      const relH = toPosixRel(root, hf);
      const pairedJson = hf.replace(/\.html$/i, ".json");
      const relJ = fs.existsSync(pairedJson) ? toPosixRel(root, pairedJson) : undefined;
      return { htmlPath: relH, jsonPath: relJ, title: sbTitle };
    });

    // Thumbnails & Layered SVGs
    proj.thumbnails = thumbFiles
      .filter((f) => path.basename(f).toLowerCase().startsWith(prefix))
      .map((f) => toPosixRel(root, f))
      .sort();

    const svgSet = new Set<string>(
      (proj.svgAssets ?? []).filter((rel) => {
        const resolved = resolveSafePath(root, rel);
        return Boolean(resolved && fs.existsSync(resolved));
      }),
    );
    for (const tf of listFilesShallow(thumbDir)) {
      if (tf.toLowerCase().endsWith(".svg") && path.basename(tf).toLowerCase().startsWith(prefix)) {
        svgSet.add(toPosixRel(root, tf));
      }
    }

    // Scratch build inspection (offsets, colorsync, renderer html, contact sheets)
    const scratchCandidates = [
      path.join(scratchDir, `${pid}_build`),
      path.join(scratchDir, `${pid}_reel`),
      path.join(scratchDir, pid),
    ];
    const colorSyncs: string[] = [];
    const sheets: string[] = [];
    let offsetsPath: string | undefined = proj.offsetsPath;
    let rendererHtmlPath: string | undefined = proj.rendererHtmlPath;
    let sourceFromOffsets: string | undefined;
    let scratchDirRel: string | undefined;
    let scratchSizeBytes = 0;

    for (const sc of scratchCandidates) {
      if (!fs.existsSync(sc)) continue;
      if (!scratchDirRel) scratchDirRel = toPosixRel(root, sc);
      const files = listFilesRecursive(sc, 2);
      for (const f of files) {
        try {
          scratchSizeBytes += fs.statSync(f).size;
        } catch {
          // ignore
        }
        const bn = path.basename(f).toLowerCase();
        const rel = toPosixRel(root, f);
        if (bn.endsWith("colorsync_rec709.mov") || bn.includes("colorsync") && bn.endsWith(".mov")) {
          colorSyncs.push(rel);
        }
        if (bn === "full_segment_offsets.json" || bn === "segment_offsets.json") {
          if (!offsetsPath || bn === "full_segment_offsets.json") {
            offsetsPath = rel;
            try {
              const offObj = JSON.parse(fs.readFileSync(f, "utf-8")) as { source?: string };
              if (offObj.source) sourceFromOffsets = offObj.source;
            } catch {
              // ignore
            }
          }
        }
        if ((bn.includes("contact") || bn.includes("sheet") || bn.includes("strip") || bn.startsWith("qa_")) && /\.(jpg|jpeg|png)$/i.test(bn)) {
          sheets.push(rel);
        }
        if (f.includes("full_web") && bn.endsWith(".html")) {
          rendererHtmlPath = rel;
        }
        if (bn.endsWith(".svg") && (f.includes(`${path.sep}layers${path.sep}`) || f.includes(`${path.sep}thumb_refs${path.sep}`))) {
          svgSet.add(rel);
        }
      }
    }

    // Also include export/posters if present
    const postersDir = path.join(exportDir, "posters");
    for (const pf of listFilesShallow(postersDir)) {
      if (path.basename(pf).toLowerCase().includes(prefix.split("_")[0])) {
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

    // Raw footage linkage via storyboard.json.source_clip or offsets.source
    const rawMatches = new Set<string>(proj.rawFiles.filter((r) => Boolean(resolveSafePath(root, r) && fs.existsSync(resolveSafePath(root, r)!))));
    if (typeof sbMeta?.source_clip === "string") {
      const resolved = resolveSafePath(root, sbMeta.source_clip);
      if (resolved && fs.existsSync(resolved)) {
        const rel = toPosixRel(root, resolved);
        rawMatches.add(rel);
        linkedRawRelPaths.add(rel);
      }
    }
    if (sourceFromOffsets) {
      const candidate = resolveSafePath(root, path.join("raw_footage", sourceFromOffsets));
      if (candidate && fs.existsSync(candidate)) {
        const rel = toPosixRel(root, candidate);
        rawMatches.add(rel);
        linkedRawRelPaths.add(rel);
      }
    }
    proj.rawFiles = Array.from(rawMatches).sort();

    // Populate default thumb refs if already on disk
    const refSpeaker = path.join(scratchDir, `${pid}_build`, "thumb_refs", "ref_speaker.jpg");
    const refBroll = path.join(scratchDir, `${pid}_build`, "thumb_refs", "ref_broll.jpg");
    if (fs.existsSync(refSpeaker)) proj.publishMeta.speakerRefPath = toPosixRel(root, refSpeaker);
    if (fs.existsSync(refBroll)) proj.publishMeta.brollRefPath = toPosixRel(root, refBroll);
    if (!proj.publishMeta.selectedThumbnailPath && proj.thumbnails[0]) {
      proj.publishMeta.selectedThumbnailPath = proj.thumbnails[0];
    }

    draft.projects[pid] = proj;
  }

  // Any unlinked raw footage files in raw_footage/ get surfaced in an "inbox_raw" or auto project
  const unlinkedRaw = rawFilesAll
    .map((f) => toPosixRel(root, f))
    .filter((rel) => !linkedRawRelPaths.has(rel));

  if (unlinkedRaw.length > 0) {
    for (const rel of unlinkedRaw) {
      const baseId = deriveProjectIdFromStem(rel);
      if (!draft.projects[baseId]) {
        const p = createEmptyProject(baseId, `Raw · ${path.basename(rel)}`, 1);
        p.rawFiles = [rel];
        draft.projects[baseId] = p;
      } else if (!draft.projects[baseId].rawFiles.includes(rel)) {
        draft.projects[baseId].rawFiles.push(rel);
      }
    }
  }

  // Pick a sensible activeProjectId if unset or missing
  if (!draft.activeProjectId || !draft.projects[draft.activeProjectId]) {
    const ordered = Object.values(draft.projects).sort((a, b) => {
      const score = (p: ProjectRecord) =>
        (p.masterVideos.length > 0 ? 4 : 0) +
        (p.storyboards.length > 0 ? 2 : 0) +
        (p.rawFiles.length > 0 ? 1 : 0);
      return score(b) - score(a);
    });
    draft.activeProjectId = ordered[0]?.id ?? "";
  }

  const active = draft.projects[draft.activeProjectId];
  if (active) {
    if (!draft.activeVideoPath || !resolveSafePath(root, draft.activeVideoPath)) {
      draft.activeVideoPath =
        active.masterVideos[0] ||
        active.colorSyncFiles[0] ||
        active.rawFiles[0] ||
        active.previewVideos[0];
    }
    if (!draft.activeStoryboardPath && active.storyboards[0]) {
      draft.activeStoryboardPath = active.storyboards[0].htmlPath;
    }
  }
}

export function mapRawToEdit(rawSec: number, segments: TimelineSegment[]): number {
  if (!segments.length) return rawSec;
  for (const s of segments) {
    if (rawSec <= s.raw_start) return s.edit_start;
    if (rawSec <= s.raw_end) {
      return s.edit_start + (rawSec - s.raw_start) / (s.speed || 1);
    }
  }
  return segments[segments.length - 1].edit_end;
}

export function mapEditToRaw(editSec: number, segments: TimelineSegment[]): number | undefined {
  if (!segments.length) return undefined;
  for (const s of segments) {
    if (editSec >= s.edit_start && editSec <= s.edit_end) {
      return Number((s.raw_start + (editSec - s.edit_start) * (s.speed || 1)).toFixed(3));
    }
  }
  return undefined;
}

export function loadProjectTimeline(workspaceRoot: string, proj: ProjectRecord): ProjectTimeline {
  let segments: TimelineSegment[] = [];
  let speed = 1;
  let totalSec = 0;
  let totalFrames = 0;

  if (proj.offsetsPath) {
    const absOff = resolveSafePath(workspaceRoot, proj.offsetsPath);
    if (absOff && fs.existsSync(absOff)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(absOff, "utf-8")) as {
          speed?: number;
          total_sec?: number;
          total_frames?: number;
          segments?: TimelineSegment[];
        };
        segments = parsed.segments ?? [];
        speed = parsed.speed ?? 1;
        totalSec = parsed.total_sec ?? (segments.at(-1)?.edit_end || 0);
        totalFrames = parsed.total_frames ?? Math.round(totalSec * 30);
      } catch {
        // ignore malformed json
      }
    }
  }

  const cutaways: TimelineCutaway[] = [];
  const captions: TimelineCaption[] = [];
  const foleyCues: Array<{ timeSec: number; kind: string }> = [];

  if (proj.rendererHtmlPath) {
    const absHtml = resolveSafePath(workspaceRoot, proj.rendererHtmlPath);
    if (absHtml && fs.existsSync(absHtml)) {
      try {
        const html = fs.readFileSync(absHtml, "utf-8");

        // Extract FULL_SUBS_RAW array
        const subsMatch = html.match(/const\s+FULL_SUBS_RAW\s*=\s*(\[[\s\S]*?\n\]);/);
        if (subsMatch) {
          const itemRegex = /\{\s*s:\s*([0-9.]+)\s*,\s*e:\s*([0-9.]+)\s*,\s*text:\s*"((?:[^"\\]|\\.)*)"(?:\s*,\s*hl:\s*"((?:[^"\\]|\\.)*)")?\s*,?\s*\}/g;
          let m: RegExpExecArray | null;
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
              hl: m[4]?.replace(/\\"/g, '"'),
            });
          }
        }

        // Extract BROLL_WINDOWS_RAW array
        const brollMatch = html.match(/const\s+BROLL_WINDOWS_RAW\s*=\s*(\[[\s\S]*?\n\]);/);
        if (brollMatch) {
          const brRegex = /\[\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*"([^"]+)"\s*,?\s*\]/g;
          let m: RegExpExecArray | null;
          while ((m = brRegex.exec(brollMatch[1])) !== null) {
            const s = Number(mapRawToEdit(Number(m[1]), segments).toFixed(3));
            const e = Number(mapRawToEdit(Number(m[2]), segments).toFixed(3));
            cutaways.push({ s, e, kind: m[3] });
            foleyCues.push({ timeSec: s, kind: `whoosh_in:${m[3]}` });
            foleyCues.push({ timeSec: e, kind: `cut_out:${m[3]}` });
          }
        }
      } catch {
        // Ignore parse failures on non-standard renderers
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
    foleyCues,
  };
}
