import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import type { QcAnomaly, QcMetrics, QcReport } from "./types.js";
import { probeMedia, resolveSafePath } from "./workspace.js";

const execFileAsync = promisify(execFile);

export async function runQuickQcAudit(
  workspaceRoot: string,
  videoRelPath: string,
  range?: { startSec?: number; endSec?: number },
): Promise<QcReport> {
  const absPath = resolveSafePath(workspaceRoot, videoRelPath);
  if (!absPath || !fs.existsSync(absPath)) {
    throw new Error(`Video not found in workspace: ${videoRelPath}`);
  }

  const probe = await probeMedia(workspaceRoot, videoRelPath);
  const totalDur = probe?.durationSec ?? 0;
  const reqStart =
    range?.startSec !== undefined && Number.isFinite(range.startSec)
      ? Math.max(0, range.startSec)
      : undefined;
  const reqEnd =
    range?.endSec !== undefined && Number.isFinite(range.endSec)
      ? Math.max(0, range.endSec)
      : undefined;
  const hasRange = reqStart !== undefined || reqEnd !== undefined;
  const startSec = hasRange ? Math.min(totalDur || Infinity, reqStart ?? 0) : 0;
  const endSec = hasRange
    ? reqEnd !== undefined
      ? Math.min(totalDur || reqEnd, reqEnd)
      : totalDur
    : totalDur;
  const isScoped =
    hasRange &&
    endSec > startSec + 0.05 &&
    (startSec > 0.05 || (totalDur > 0 && endSec < totalDur - 0.05));

  const anomalies: QcAnomaly[] = [];
  const metrics: QcMetrics = {
    resolution: probe ? `${probe.width}x${probe.height}` : "unknown",
    fps: probe?.avgFps || probe?.rFps || 0,
    durationSec: probe?.durationSec ?? 0,
    sizeMb: probe ? Number((probe.sizeBytes / (1024 * 1024)).toFixed(2)) : 0,
    colorTags: probe ? `${probe.colorSpace || "unset"} / ${probe.colorTransfer || "unset"}` : "unknown",
  };

  if (probe?.isHLG) {
    anomalies.push({
      id: "hlg-warning",
      timeSec: 0,
      severity: "warn",
      category: "color",
      message: "10-bit HLG stream detected — run macOS Apple ColorSync avconvert before editing.",
    });
  }

  // Packet audit via ffprobe (fast even on multi-minute 1080x1920 masters)
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_packets",
        "-show_entries",
        "packet=codec_type,pts_time,dts_time,size,flags",
        "-of",
        "json",
        absPath,
      ],
      { timeout: 30000, maxBuffer: 64 * 1024 * 1024 },
    );

    const parsed = JSON.parse(stdout) as {
      packets?: Array<{
        codec_type?: string;
        pts_time?: string;
        dts_time?: string;
        size?: string;
        flags?: string;
      }>;
    };

    const packets = parsed.packets ?? [];
    const inRange = (ptsStr?: string) => {
      if (!isScoped) return true;
      const t = Number(ptsStr);
      return Number.isFinite(t) && t >= startSec && t <= endSec;
    };
    const vPackets = packets.filter((p) => p.codec_type === "video" && inRange(p.pts_time));
    const aPackets = packets.filter((p) => p.codec_type === "audio" && inRange(p.pts_time));

    const vPts = vPackets
      .map((p) => Number(p.pts_time))
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => a - b);

    const expectedDt = metrics.fps && metrics.fps > 20 ? 1 / metrics.fps : 1 / 30;
    let badDt = 0;
    let ptsNeDts = 0;
    let firstBadDtTime = 0;

    for (let i = 1; i < vPts.length; i++) {
      const dt = vPts[i] - vPts[i - 1];
      if (Math.abs(dt - expectedDt) > 0.002) {
        badDt++;
        if (badDt === 1) firstBadDtTime = vPts[i];
      }
    }

    for (const p of vPackets) {
      const pts = Number(p.pts_time);
      const dts = Number(p.dts_time);
      if (Number.isFinite(pts) && Number.isFinite(dts) && Math.abs(pts - dts) > 0.001) {
        ptsNeDts++;
      }
    }

    // 1-second sliding bitrate peak
    let peakBitsPerSec = 0;
    let left = 0;
    let windowBytes = 0;
    const sized = vPackets
      .map((p) => ({ t: Number(p.pts_time) || 0, sz: Number(p.size) || 0 }))
      .sort((a, b) => a.t - b.t);
    for (let right = 0; right < sized.length; right++) {
      windowBytes += sized[right].sz;
      while (left < right && sized[right].t - sized[left].t > 1.0) {
        windowBytes -= sized[left].sz;
        left++;
      }
      if (windowBytes * 8 > peakBitsPerSec) peakBitsPerSec = windowBytes * 8;
    }

    // Estimate B-frames by checking if any packet DTS order differs from PTS order
    const bFrames = ptsNeDts > 0 ? ptsNeDts : 0;
    const peakMbps = Number((peakBitsPerSec / 1_000_000).toFixed(2));
    const vFirst = vPts.length > 0 ? vPts[0] : 0;
    const vLast = vPts.length > 0 ? vPts[vPts.length - 1] + expectedDt : 0;
    const aPts = aPackets
      .map((p) => Number(p.pts_time))
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => a - b);
    const aFirst = aPts.length > 0 ? aPts[0] : 0;
    const aLast = aPts.length > 0 ? aPts[aPts.length - 1] : 0;
    const vaDelta =
      aPts.length > 0 && vPts.length > 0
        ? isScoped
          ? Number(Math.abs(vLast - vFirst - (aLast - aFirst)).toFixed(4))
          : Number(Math.abs(vLast - aLast).toFixed(4))
        : 0;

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
        message: `${badDt} frame interval spikes detected (first at ${firstBadDtTime.toFixed(2)}s). Check native 1.00x CFR base.`,
      });
    }
    if (ptsNeDts > 0) {
      anomalies.push({
        id: "pts-dts",
        timeSec: 0,
        severity: "warn",
        category: "codec",
        message: `Found ${ptsNeDts} packets where PTS != DTS (B-frames present; re-encode with -bf 0).`,
      });
    }
    if (peakMbps > 9.5) {
      anomalies.push({
        id: "bitrate-peak",
        timeSec: 0,
        severity: "warn",
        category: "bitrate",
        message: `1s bitrate peak ${peakMbps} Mbps exceeds 9.5 Mbps VBV ceiling.`,
      });
    }
    if (vaDelta >= 0.04) {
      anomalies.push({
        id: "av-delta",
        timeSec: Math.max(0, vLast - 1),
        severity: "warn",
        category: "sync",
        message: `Video/audio end delta is ${vaDelta}s (target < 0.04s).`,
      });
    }
  } catch (err) {
    anomalies.push({
      id: "probe-err",
      timeSec: 0,
      severity: "warn",
      category: "probe",
      message: `Packet scan warning: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  // Optional LUFS measurement via ebur128
  try {
    const ffmpegArgs = isScoped
      ? [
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
          "-",
        ]
      : ["-hide_banner", "-nostats", "-i", absPath, "-af", "ebur128=framelog=quiet", "-f", "null", "-"];
    const { stderr } = await execFileAsync("ffmpeg", ffmpegArgs, {
      timeout: 30000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const lufsMatch = stderr.match(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/);
    if (lufsMatch) {
      metrics.lufsIntegrated = Number(lufsMatch[1]);
    }
  } catch {
    // Ignore if video has no audio stream
  }

  const hasError = anomalies.some((a) => a.severity === "error");
  return {
    videoPath: videoRelPath,
    source: "quick_probe",
    passed: !hasError,
    updatedAt: new Date().toISOString(),
    ...(isScoped
      ? { checkedRange: { startSec: Number(startSec.toFixed(2)), endSec: Number(endSec.toFixed(2)) } }
      : {}),
    metrics,
    anomalies,
  };
}
