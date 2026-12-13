import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import type { StateStore } from "./state.js";
import type { StudioState } from "./types.js";
import { discoverAndSyncProjects, probeMedia, resolveSafePath, toPosixRel } from "./workspace.js";

const execFileAsync = promisify(execFile);

const MIME_MAP: Record<string, string> = {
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
  ".ttf": "font/ttf",
};

function getMime(filePath: string): string {
  return MIME_MAP[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function sanitizeFilename(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]+/g, "_");
  return base.replace(/^\.+/, "") || `clip_${Date.now()}.mp4`;
}

export interface MediaServerHandle {
  port: number;
  baseUrl: string;
  token: string;
  broadcastEvent: (event: string, payload: unknown) => void;
  resetWatchers: (workspaceRoot: string) => void;
  close: () => Promise<void>;
}

export async function startMediaServer(
  store: StateStore,
  dataDir: string,
  preferredPort = 47821,
): Promise<MediaServerHandle> {
  const token = crypto.randomBytes(24).toString("hex");
  const cacheDir = path.join(dataDir, "cache");
  fs.mkdirSync(cacheDir, { recursive: true });

  const sseClients = new Set<http.ServerResponse>();
  const watchers: fs.FSWatcher[] = [];
  let watchTimer: NodeJS.Timeout | null = null;
  let boundPort = preferredPort;

  const broadcastEvent = (event: string, payload: unknown) => {
    const line = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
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

  const resetWatchers = (workspaceRoot: string) => {
    while (watchers.length > 0) {
      watchers.pop()?.close();
    }
    const watchTargets = [
      workspaceRoot,
      path.join(workspaceRoot, "raw_footage"),
      path.join(workspaceRoot, "assets"),
      path.join(workspaceRoot, "reference"),
      path.join(workspaceRoot, "prompts"),
      path.join(workspaceRoot, "styles"),
      path.join(workspaceRoot, "templates"),
      path.join(workspaceRoot, "export"),
      path.join(workspaceRoot, "export", "thumbnails"),
    ];
    for (const dir of watchTargets) {
      if (!fs.existsSync(dir)) continue;
      try {
        const w = fs.watch(dir, { persistent: false }, () => {
          if (watchTimer) clearTimeout(watchTimer);
          watchTimer = setTimeout(() => {
            store.update((draft: StudioState) => {
              discoverAndSyncProjects(draft);
            });
            broadcastEvent("workspace_changed", { workspaceRoot, ts: Date.now() });
          }, 450);
        });
        watchers.push(w);
      } catch {
        // Ignore watch errors on unsupported directories
      }
    }
  };

  const isAuthorized = (req: http.IncomingMessage, url: URL, allowReferer = false): boolean => {
    if (url.searchParams.get("token") === token) return true;
    const hdr = req.headers["x-studio-token"];
    if (typeof hdr === "string" && hdr === token) return true;
    const cookies = parseCookies(req.headers.cookie);
    if (cookies["vs_token"] === token) return true;
    if (allowReferer && typeof req.headers.referer === "string") {
      try {
        const refUrl = new URL(req.headers.referer);
        if (
          refUrl.hostname === "127.0.0.1" &&
          Number(refUrl.port) === boundPort &&
          refUrl.searchParams.get("token") === token
        ) {
          return true;
        }
      } catch {
        // Invalid referer URL
      }
    }
    return false;
  };

  const sendJson = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(body));
  };

  const readJsonBody = (req: http.IncomingMessage, maxBytes = 12 * 1024 * 1024): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on("data", (c: Buffer) => {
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
          resolve(JSON.parse(text) as Record<string, unknown>);
        } catch {
          reject(new Error("Invalid JSON body"));
        }
      });
      req.on("error", reject);
    });

  const handleWorkspaceFile = (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
    if (!isAuthorized(req, url, true)) {
      return sendJson(res, 401, { error: "unauthorized" });
    }
    const workspaceRoot = store.getState().activeWorkspace;
    const rawRel = decodeURIComponent(url.pathname.slice(4));
    const absPath = resolveSafePath(workspaceRoot, rawRel);
    if (!absPath || !fs.existsSync(absPath)) {
      return sendJson(res, 404, { error: "Not found" });
    }
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) {
      return sendJson(res, 404, { error: "Not a file" });
    }

    const mime = getMime(absPath);
    const total = stat.size;
    const headers: Record<string, string | number> = {
      "Content-Type": mime,
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-cache",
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
        "Content-Length": chunkLen,
      });
      fs.createReadStream(absPath, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, { ...headers, "Content-Length": total });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(absPath).pipe(res);
  };

  const handleUpload = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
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
    fs.mkdirSync(dirAbs, { recursive: true });

    let filename = sanitizeFilename(rawName);
    let destAbs = resolveSafePath(workspaceRoot, path.join(targetDir, filename));
    if (!destAbs) return sendJson(res, 403, { error: "Invalid filename" });

    if (!overwrite && fs.existsSync(destAbs)) {
      const ext = path.extname(filename);
      const stem = path.basename(filename, ext);
      let idx = 2;
      while (fs.existsSync(destAbs)) {
        filename = `${stem}_${idx}${ext}`;
        destAbs = resolveSafePath(workspaceRoot, path.join(targetDir, filename))!;
        idx++;
      }
    }

    const tmpPath = `${destAbs}.part.${Date.now()}`;
    try {
      await new Promise<void>((resolve, reject) => {
        const ws = fs.createWriteStream(tmpPath);
        req.pipe(ws);
        ws.on("finish", () => resolve());
        ws.on("error", reject);
        req.on("error", reject);
      });
      fs.renameSync(tmpPath, destAbs);
    } catch (err) {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // ignore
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

  const handleWaveform = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
    const relPath = url.searchParams.get("path") || "";
    const buckets = Math.min(800, Math.max(80, Number(url.searchParams.get("buckets") || 320)));
    const workspaceRoot = store.getState().activeWorkspace;
    const absPath = resolveSafePath(workspaceRoot, relPath);
    if (!absPath || !fs.existsSync(absPath)) {
      return sendJson(res, 404, { error: "Media file not found" });
    }
    const stat = fs.statSync(absPath);
    const key = crypto
      .createHash("sha256")
      .update(`${absPath}:${stat.mtimeMs}:${stat.size}:${buckets}`)
      .digest("hex")
      .slice(0, 20);
    const cacheFile = path.join(cacheDir, `wave_${key}.json`);
    if (fs.existsSync(cacheFile)) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      fs.createReadStream(cacheFile).pipe(res);
      return;
    }

    try {
      const pcmBuf = await new Promise<Buffer>((resolve, reject) => {
        const proc = spawn("ffmpeg", ["-v", "error", "-i", absPath, "-vn", "-ac", "1", "-ar", "4000", "-f", "s16le", "pipe:1"]);
        const chunks: Buffer[] = [];
        proc.stdout.on("data", (d: Buffer) => chunks.push(d));
        proc.on("error", reject);
        proc.on("close", (code) => {
          if (code === 0) resolve(Buffer.concat(chunks));
          else reject(new Error(`ffmpeg exited ${code}`));
        });
      });

      const sampleCount = Math.floor(pcmBuf.length / 2);
      const durationSec = sampleCount / 4000;
      const peaks: number[] = new Array(buckets).fill(0);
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

      // 50ms RMS silence detection matching studio workflow (< -33 dB for >= 0.14s)
      const silences: Array<{ s: number; e: number }> = [];
      const winSamples = 200; // 50ms @ 4000Hz
      const threshLinear = Math.pow(10, -33 / 20);
      let silStart: number | null = null;
      for (let i = 0; i < sampleCount; i += winSamples) {
        const end = Math.min(sampleCount, i + winSamples);
        let sumSq = 0;
        for (let j = i; j < end; j++) {
          const v = pcmBuf.readInt16LE(j * 2) / 32768;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, end - i));
        const t = i / 4000;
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
      fs.writeFileSync(cacheFile, JSON.stringify(payload), "utf-8");
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleAudioSlice = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
    const relPath = url.searchParams.get("path") || "";
    const start = Math.max(0, Number(url.searchParams.get("start") || 0));
    const dur = Math.min(60, Math.max(1, Number(url.searchParams.get("dur") || 12)));
    const workspaceRoot = store.getState().activeWorkspace;
    const absPath = resolveSafePath(workspaceRoot, relPath);
    if (!absPath || !fs.existsSync(absPath)) {
      return sendJson(res, 404, { error: "Media file not found" });
    }
    const stat = fs.statSync(absPath);
    const key = crypto
      .createHash("sha256")
      .update(`${absPath}:${stat.mtimeMs}:${start.toFixed(2)}:${dur.toFixed(2)}`)
      .digest("hex")
      .slice(0, 20);
    const outMp3 = path.join(cacheDir, `slice_${key}.mp3`);
    if (!fs.existsSync(outMp3)) {
      try {
        await execFileAsync(
          "ffmpeg",
          ["-y", "-v", "error", "-ss", String(start), "-t", String(dur), "-i", absPath, "-vn", "-c:a", "libmp3lame", "-b:a", "128k", outMp3],
          { timeout: 15000 },
        );
      } catch (err) {
        return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
    }
    const mp3Stat = fs.statSync(outMp3);
    res.writeHead(200, {
      "Content-Type": "audio/mpeg",
      "Content-Length": mp3Stat.size,
      "Accept-Ranges": "bytes",
    });
    fs.createReadStream(outMp3).pipe(res);
  };

  const handleLoudness = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
    const relPath = url.searchParams.get("path") || "";
    const startParam = url.searchParams.get("start");
    const durParam = url.searchParams.get("dur");
    const hasStart = startParam !== null && startParam !== "" && Number.isFinite(Number(startParam));
    const hasDur = durParam !== null && durParam !== "" && Number.isFinite(Number(durParam));
    const startSec = hasStart ? Math.max(0, Number(startParam)) : undefined;
    const durSec = hasDur ? Math.min(600, Math.max(1, Number(durParam))) : undefined;
    const workspaceRoot = store.getState().activeWorkspace;
    const absPath = resolveSafePath(workspaceRoot, relPath);
    if (!absPath || !fs.existsSync(absPath)) {
      return sendJson(res, 404, { error: "Media file not found" });
    }
    const stat = fs.statSync(absPath);
    const rangeKey =
      startSec !== undefined || durSec !== undefined
        ? `:${(startSec ?? 0).toFixed(2)}:${durSec?.toFixed(2) ?? "end"}`
        : "";
    const key = crypto
      .createHash("sha256")
      .update(`lufs:${absPath}:${stat.mtimeMs}:${stat.size}${rangeKey}`)
      .digest("hex")
      .slice(0, 20);
    const cacheFile = path.join(cacheDir, `lufs_${key}.json`);
    if (fs.existsSync(cacheFile)) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      fs.createReadStream(cacheFile).pipe(res);
      return;
    }
    try {
      const ffmpegArgs = ["-hide_banner", "-nostats"];
      if (startSec !== undefined) ffmpegArgs.push("-ss", String(startSec));
      if (durSec !== undefined) ffmpegArgs.push("-t", String(durSec));
      ffmpegArgs.push("-i", absPath, "-af", "ebur128=framelog=quiet", "-f", "null", "-");
      const { stderr } = await execFileAsync("ffmpeg", ffmpegArgs, {
        timeout: 30000,
        maxBuffer: 4 * 1024 * 1024,
      });
      const iMatch = stderr.match(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/);
      const tpMatch = stderr.match(/True peak:[\s\S]*?Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/);
      const lraMatch = stderr.match(/LRA:\s*(-?\d+(?:\.\d+)?)\s*LU/);
      const payload = {
        relPath,
        lufs: iMatch ? Number(iMatch[1]) : null,
        truePeakDbfs: tpMatch ? Number(tpMatch[1]) : null,
        lra: lraMatch ? Number(lraMatch[1]) : null,
      };
      fs.writeFileSync(cacheFile, JSON.stringify(payload), "utf-8");
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleCaptureFrame = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
    try {
      const body = await readJsonBody(req);
      const videoPath = String(body.videoPath || "");
      const timeSec = Math.max(0, Number(body.timeSec || 0));
      const role = String(body.role || "custom").replace(/[^a-z0-9_-]/gi, "_");
      const projectId = String(body.projectId || store.getState().activeProjectId || "project").replace(/[^a-z0-9_-]/gi, "_");
      const workspaceRoot = store.getState().activeWorkspace;
      const absVideo = resolveSafePath(workspaceRoot, videoPath);
      if (!absVideo || !fs.existsSync(absVideo)) {
        return sendJson(res, 404, { error: "Video not found" });
      }
      const refDirRel = path.join("scratch", `${projectId}_build`, "thumb_refs");
      const refDirAbs = resolveSafePath(workspaceRoot, refDirRel);
      if (!refDirAbs) return sendJson(res, 403, { error: "Invalid reference path" });
      fs.mkdirSync(refDirAbs, { recursive: true });
      const fileName = role === "speaker" || role === "broll" ? `ref_${role}.jpg` : `ref_${role}_${Math.round(timeSec * 100)}.jpg`;
      const destAbs = path.join(refDirAbs, fileName);

      await execFileAsync(
        "ffmpeg",
        ["-y", "-v", "error", "-ss", timeSec.toFixed(4), "-i", absVideo, "-frames:v", "1", "-q:v", "2", destAbs],
        { timeout: 15000 },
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

  const handleSvgContent = (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: "unauthorized" });
    const relPath = url.searchParams.get("path") || "";
    if (!relPath.toLowerCase().endsWith(".svg")) {
      return sendJson(res, 400, { error: "Path must end with .svg" });
    }
    const workspaceRoot = store.getState().activeWorkspace;
    const absPath = resolveSafePath(workspaceRoot, relPath);
    if (!absPath || !fs.existsSync(absPath)) {
      return sendJson(res, 404, { error: "SVG file not found" });
    }
    const stat = fs.statSync(absPath);
    if (stat.size > 10 * 1024 * 1024) {
      return sendJson(res, 413, { error: "SVG exceeds 10 MiB limit" });
    }
    const svgText = fs.readFileSync(absPath, "utf-8");
    return sendJson(res, 200, { ok: true, relPath, svgText });
  };

  const handleSaveSvg = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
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
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      const tmp = `${absPath}.tmp.${Date.now()}`;
      fs.writeFileSync(tmp, svgText, "utf-8");
      fs.renameSync(tmp, absPath);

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

  const handleSaveRasterExport = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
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
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, buf);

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
      "Content-Type, X-Studio-Token, X-Filename, X-Target-Dir, X-Overwrite, Range",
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
        Connection: "keep-alive",
      });
      res.write(`event: ready\ndata: ${JSON.stringify({ ok: true, port: boundPort })}\n\n`);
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

  const candidatePorts = Array.from(new Set([preferredPort, 47821, 47822, 47823]));
  let started = false;
  for (const p of candidatePorts) {
    try {
      await new Promise<void>((resolve, reject) => {
        const onErr = (err: Error) => {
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
      // Try next candidate port in CSP allowlist
    }
  }

  if (!started) {
    // Ephemeral fallback if all 3 preset ports are occupied
    await new Promise<void>((resolve, reject) => {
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
          // ignore
        }
      }
      sseClients.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
