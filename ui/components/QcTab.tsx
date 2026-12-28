import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Image as ImageIcon,
  Play,
  Volume2,
  Zap,
} from "lucide-react";
import type { App } from "@modelcontextprotocol/ext-apps/react";
import type {
  ExecutionMode,
  ModelProfile,
  ProjectRecord,
  SkillEntry,
} from "../types";
import { forHost, isClaudeHost } from "../host";
import { buildAgentBrief, dispatchToAgent, fmtTimecode, mediaUrl } from "../utils";

interface QcTabProps {
  app: App | null;
  workspaceRoot: string;
  mediaBaseUrl: string;
  mediaToken: string;
  project: ProjectRecord;
  activeVideoPath?: string;
  initialRange?: { videoPath: string; startSec: number; endSec: number } | null;
  skills: SkillEntry[];
  executionMode: ExecutionMode;
  modelProfile: ModelProfile;
  onSelectVideo: (videoPath: string) => void;
  onRunQuickQc: (
    videoPath: string,
    range?: { startSec?: number; endSec?: number },
  ) => Promise<void>;
  onJumpToTimestamp: (videoPath: string, sec: number) => void;
  onNotice: (msg: string) => void;
}

const PIPELINE_STEPS: Array<[string, string]> = [
  ["audit", "Audit"],
  ["colorsync", "ColorSync"],
  ["storyboard", "Storyboard"],
  ["base_cut", "Base cut"],
  ["render", "Render"],
  ["mix", "Mix"],
  ["encode", "Encode"],
  ["qc", "QC"],
];

export const QcTab: React.FC<QcTabProps> = ({
  app,
  workspaceRoot,
  mediaBaseUrl,
  mediaToken,
  project,
  activeVideoPath,
  initialRange,
  skills,
  executionMode,
  modelProfile,
  onSelectVideo,
  onRunQuickQc,
  onJumpToTimestamp,
  onNotice,
}) => {
  const [busy, setBusy] = useState(false);
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const [lufs, setLufs] = useState<{ lufs: number | null; truePeakDbfs: number | null } | null>(null);
  const [bgSprint, setBgSprint] = useState(false);
  const [qcScopeMode, setQcScopeMode] = useState<"full" | "range">("full");
  const [rangeStartSec, setRangeStartSec] = useState(0);
  const [rangeDurSec, setRangeDurSec] = useState(10);

  const allVideos = useMemo(
    () =>
      Array.from(
        new Set([
          ...project.masterVideos,
          ...project.colorSyncFiles,
          ...project.rawFiles,
          ...project.previewVideos,
        ]),
      ),
    [project],
  );

  const targetVideo =
    activeVideoPath && allVideos.includes(activeVideoPath) ? activeVideoPath : allVideos[0] || "";
  const qc = project.qcReport;

  useEffect(() => {
    if (!initialRange) return;
    if (!targetVideo || initialRange.videoPath === targetVideo) {
      setQcScopeMode("range");
      setRangeStartSec(Math.max(0, Number(initialRange.startSec.toFixed(2))));
      setRangeDurSec(
        Math.min(60, Math.max(1, Number((initialRange.endSec - initialRange.startSec).toFixed(1)))),
      );
    }
  }, [initialRange, targetVideo]);

  useEffect(() => {
    if (!mediaBaseUrl || !targetVideo) {
      setLufs(null);
      return;
    }
    let cancelled = false;
    const rangeQs =
      qcScopeMode === "range"
        ? `&start=${encodeURIComponent(String(rangeStartSec))}&dur=${encodeURIComponent(String(rangeDurSec))}`
        : "";
    fetch(
      `${mediaBaseUrl}/api/loudness?path=${encodeURIComponent(targetVideo)}${rangeQs}&token=${encodeURIComponent(mediaToken)}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d) setLufs(d);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mediaBaseUrl, mediaToken, targetVideo, qcScopeMode, rangeStartSec, rangeDurSec]);

  const duration =
    project.probes[targetVideo]?.durationSec ||
    (qc?.videoPath === targetVideo ? qc.metrics.durationSec : undefined) ||
    60;
  const effectiveRangeEnd = Math.min(duration, rangeStartSec + rangeDurSec);
  const audioSlices = [
    ...(qcScopeMode === "range" && targetVideo
      ? [
          {
            label: `Selected duration (${rangeStartSec.toFixed(1)}s–${effectiveRangeEnd.toFixed(1)}s)`,
            start: rangeStartSec,
            dur: Math.min(60, Math.max(1, effectiveRangeEnd - rangeStartSec)),
            isCustom: true,
          },
        ]
      : []),
    { label: "Start (0–12s)", start: 0, dur: Math.min(12, duration), isCustom: false },
    { label: "Mid / Hidden-cut zone", start: Math.max(0, duration * 0.5 - 6), dur: Math.min(12, duration), isCustom: false },
    { label: "Finale / CTA tail", start: Math.max(0, duration - 12), dur: Math.min(12, duration), isCustom: false },
  ];

  const handleTurboFinishSprint = async () => {
    if (!targetVideo) return;
    const brief = buildAgentBrief(
      workspaceRoot,
      project,
      skills,
      "turbo",
      modelProfile,
      [
        `Task: Run the 3-way Parallel Finish Sprint for "${project.id}" on ONLY "${targetVideo}" (do not modify other videos in the project).`,
        ...forHost({
          claude: [
            `Run these three independent jobs in parallel subagents if you have them, then push the results yourself:`,
            `1. video-qc-auditor: cadence/freeze/contact-sheet + measured audio levels -> push with load_qc_report.`,
            `2. video-thumbnail-designer: layered 9:16 SVG using thumb_refs if present -> push with register_layered_asset.`,
          ],
          antigravity: [
            `Use workflows/parallel_finish_sprint.py:`,
            `1. video-qc-auditor: cadence/freeze/contact-sheet + 3-slice audio QC -> push with load_qc_report.`,
            `2. Thumbnail generation via Nano Banana 9:16 using thumb_refs if present.`,
          ],
        }),
        `3. video-publishing-packager: YouTube chapters/copy (using -> arrows) + Facebook Reels caption.`,
      ].join("\n"),
    );
    await dispatchToAgent(app, brief, { newConversation: bgSprint, onNotice });
  };

  return (
    <div className="stack-lg">
      {/* Pipeline Progress */}
      <section className="surface-block stack-md">
        <div className="section-header" style={{ marginBottom: 0 }}>
          <h2 className="section-heading">
            <Activity size={15} color="var(--vs-accent-text)" /> Production progress
          </h2>
          <span className="num status-text accent">
            {project.pipelineStage || "idle"} · {project.pipelineProgress}%
          </span>
        </div>

        <div style={{ height: 6, borderRadius: 4, background: "var(--vs-bg)", overflow: "hidden" }}>
          <div
            style={{
              width: `${Math.max(4, project.pipelineProgress)}%`,
              height: "100%",
              background: "var(--vs-accent-fill)",
              transition: "width 200ms var(--ease-out)",
            }}
          />
        </div>

        <div className="row">
          {PIPELINE_STEPS.map(([st, label], idx) => {
            const curIdx = PIPELINE_STEPS.findIndex(([k]) => k === project.pipelineStage);
            const done = curIdx > idx || project.pipelineStatus === "done";
            const active = st === project.pipelineStage && project.pipelineStatus === "running";
            return (
              <span
                key={st}
                className={`status-text ${done ? "ok" : active ? "accent" : "muted"}`}
              >
                {done ? "✓ " : active ? "● " : ""}
                {label}
              </span>
            );
          })}
        </div>

        {project.pipelineLog.length > 0 && (
          <div className="muted num" style={{ borderTop: "1px solid var(--vs-border)", paddingTop: 8 }}>
            {project.pipelineLog.slice(-4).map((l, i) => (
              <div key={i}>
                [{l.stage}] {l.message}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Zero-Stutter Scorecard */}
      <section className="surface-block stack-md">
        <div className="section-header" style={{ marginBottom: 0 }}>
          <h2 className="section-heading">
            {qc ? (
              qc.passed ? (
                <CheckCircle2 size={15} color="var(--vs-ok)" />
              ) : (
                <AlertCircle size={15} color="var(--vs-danger)" />
              )
            ) : null}{" "}
            Zero-stutter &amp; codec scorecard
          </h2>
          <div className="row">
            {qc && (
              <span className="scope-badge num">
                {qc.checkedRange
                  ? `Checked ${fmtTimecode(qc.checkedRange.startSec)} → ${fmtTimecode(qc.checkedRange.endSec)}`
                  : "Checked: Full video"}
              </span>
            )}
            <button
              className="btn btn-sm btn-primary"
              disabled={busy || !targetVideo}
              onClick={async () => {
                setBusy(true);
                try {
                  await onRunQuickQc(
                    targetVideo,
                    qcScopeMode === "range"
                      ? { startSec: rangeStartSec, endSec: effectiveRangeEnd }
                      : undefined,
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Play size={12} /> {busy ? "Auditing..." : "Run automated QC"}
            </button>
          </div>
        </div>

        {/* Single-video target & selectable check duration */}
        <div className="range-check-bar">
          <select
            className="select select-compact"
            style={{ flex: "1 1 180px", minWidth: 140 }}
            value={targetVideo}
            onChange={(e) => onSelectVideo(e.target.value)}
            aria-label="QC target video"
          >
            {allVideos.length === 0 ? (
              <option value="">No videos in project</option>
            ) : (
              allVideos.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))
            )}
          </select>

          <div className="segmented" aria-label="QC check duration scope">
            <button
              className={`seg-btn ${qcScopeMode === "full" ? "active" : ""}`}
              onClick={() => setQcScopeMode("full")}
            >
              Full video
            </button>
            <button
              className={`seg-btn ${qcScopeMode === "range" ? "active" : ""}`}
              onClick={() => setQcScopeMode("range")}
            >
              Selected duration
            </button>
          </div>

          {qcScopeMode === "range" && (
            <>
              <label className="row muted" style={{ gap: 4 }}>
                Start
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, duration - 1)}
                  step={0.5}
                  className="input num-input-sm"
                  aria-label="QC start seconds"
                  value={rangeStartSec}
                  onChange={(e) => setRangeStartSec(Math.max(0, Number(e.target.value) || 0))}
                />
              </label>
              <label className="row muted" style={{ gap: 4 }}>
                Dur (s)
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, Math.min(60, Math.ceil(duration)))}
                  step={1}
                  className="input num-input-sm"
                  aria-label="QC duration seconds"
                  value={rangeDurSec}
                  onChange={(e) =>
                    setRangeDurSec(Math.min(60, Math.max(1, Number(e.target.value) || 1)))
                  }
                />
              </label>
              <div className="segmented" aria-label="Duration presets">
                {[5, 10, 15, 30].map((d) => (
                  <button
                    key={d}
                    className={`seg-btn ${rangeDurSec === d ? "active" : ""}`}
                    onClick={() => setRangeDurSec(d)}
                  >
                    {d}s
                  </button>
                ))}
              </div>
              <span className="num muted">
                {fmtTimecode(rangeStartSec)} → {fmtTimecode(effectiveRangeEnd)} / {fmtTimecode(duration)}
              </span>
            </>
          )}
        </div>

        {qc && targetVideo && qc.videoPath !== targetVideo && (
          <div className="status-text warn">
            Showing previous report for <span className="path-text">{qc.videoPath}</span>. Click
            &ldquo;Run automated QC&rdquo; to audit <span className="path-text">{targetVideo}</span>.
          </div>
        )}

        {qc ? (
          <>
            <div className="metric-strip">
              <div className="metric-cell">
                <div className="muted">bad_dt</div>
                <div className="metric-val" style={{ color: (qc.metrics.badDt ?? 0) === 0 ? "var(--vs-ok)" : "var(--vs-danger)" }}>
                  {qc.metrics.badDt ?? "—"}
                </div>
              </div>
              <div className="metric-cell">
                <div className="muted">B-frames / PTS≠DTS</div>
                <div className="metric-val" style={{ color: (qc.metrics.ptsNeDts ?? 0) === 0 ? "var(--vs-ok)" : "var(--vs-warn)" }}>
                  {qc.metrics.bFrames ?? 0} / {qc.metrics.ptsNeDts ?? 0}
                </div>
              </div>
              <div className="metric-cell">
                <div className="muted">Peak 1s bitrate</div>
                <div className="metric-val" style={{ color: (qc.metrics.peakBitrateMbps ?? 0) <= 9.5 ? "var(--vs-ok)" : "var(--vs-warn)" }}>
                  {qc.metrics.peakBitrateMbps ?? "—"} Mbps
                </div>
              </div>
              <div className="metric-cell">
                <div className="muted">A/V delta</div>
                <div className="metric-val" style={{ color: (qc.metrics.videoAudioDeltaSec ?? 0) < 0.04 ? "var(--vs-ok)" : "var(--vs-warn)" }}>
                  {qc.metrics.videoAudioDeltaSec ?? "—"}s
                </div>
              </div>
              <div className="metric-cell">
                <div className="muted">A-roll freezes</div>
                <div className="metric-val">{qc.metrics.aRollFreezes ?? "—"}</div>
              </div>
              <div className="metric-cell">
                <div className="muted">Loudness</div>
                <div className="metric-val">{qc.metrics.lufsIntegrated ?? lufs?.lufs ?? "—"} LUFS</div>
              </div>
              <div className="metric-cell">
                <div className="muted">Stream</div>
                <div className="metric-val" style={{ fontSize: 13.5 }}>
                  {qc.metrics.resolution} · {qc.metrics.fps} fps
                </div>
              </div>
            </div>

            {qc.anomalies.length > 0 && (
              <div>
                {qc.anomalies.map((an) => (
                  <div
                    key={an.id}
                    className="hairline-row"
                    style={{ cursor: "pointer" }}
                    onClick={() => onJumpToTimestamp(qc.videoPath, an.timeSec)}
                  >
                    <div className="row">
                      <span className={`num status-text ${an.severity === "error" ? "err" : "warn"}`}>
                        {fmtTimecode(an.timeSec)}
                      </span>
                      <span className="muted">· {an.category}</span>
                      <span>{an.message}</span>
                    </div>
                    <span className="status-text accent">Inspect →</span>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="body-muted">
            Run automated QC to audit frame intervals, B-frames, 1s VBV bitrate peaks, and LUFS on{" "}
            <span className="path-text">{targetVideo || "selected video"}</span>.
          </div>
        )}
      </section>

      {/* 3-Slice Rendered Audio QC */}
      <section className="surface-block stack-md">
        <div className="section-header" style={{ marginBottom: 0 }}>
          <h2 className="section-heading">
            <Volume2 size={15} color="var(--vs-accent-text)" /> 3-slice audio QC
          </h2>
          {lufs?.lufs !== null && lufs?.lufs !== undefined && (
            <span
              className={`num status-text ${Math.abs(lufs.lufs - (project.mode === 6 ? -16 : -14)) <= 2 ? "ok" : "warn"}`}
            >
              {lufs.lufs} LUFS (target {project.mode === 6 ? "-16" : "-14"} LUFS)
            </span>
          )}
        </div>

        <div className="grid-2">
          {audioSlices.map((sl) => (
            <div
              key={sl.label}
              className="stack-sm"
              style={
                sl.isCustom
                  ? {
                      padding: 8,
                      borderRadius: 8,
                      border: "1px solid var(--vs-accent-ring)",
                      background: "var(--vs-accent-soft)",
                    }
                  : undefined
              }
            >
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>{sl.label}</strong>
                <span className="num muted">@{sl.start.toFixed(1)}s</span>
              </div>
              {targetVideo && mediaBaseUrl && (
                <audio
                  controls
                  preload="none"
                  style={{ width: "100%", height: 34 }}
                  src={`${mediaBaseUrl}/api/audio-slice?path=${encodeURIComponent(targetVideo)}&start=${sl.start.toFixed(2)}&dur=${sl.dur.toFixed(2)}&token=${encodeURIComponent(mediaToken)}`}
                />
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Contact Sheets & Finish Sprint */}
      <section className="surface-block stack-md">
        <div className="section-header" style={{ marginBottom: 0 }}>
          <h2 className="section-heading">
            <ImageIcon size={15} color="var(--vs-accent-text)" /> Contact sheets ({project.contactSheets.length})
          </h2>
          <div className="row">
            {!isClaudeHost() && (
              <label className="row muted" style={{ cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={bgSprint}
                  onChange={(e) => setBgSprint(e.target.checked)}
                />
                Background sprint
              </label>
            )}
            <button className="btn btn-sm btn-primary" onClick={handleTurboFinishSprint}>
              <Zap size={12} /> Run finish sprint
            </button>
          </div>
        </div>

        {project.contactSheets.length === 0 ? (
          <div className="body-muted">
            No contact sheets found yet in <span className="path-text">scratch/{project.id}_build/</span> or{" "}
            <span className="path-text">export/posters/</span>.
          </div>
        ) : (
          <div className="grid-2">
            {project.contactSheets.map((rel) => {
              const url = mediaUrl(mediaBaseUrl, mediaToken, rel);
              return (
                <div
                  key={rel}
                  className="stack-sm"
                  style={{ cursor: "pointer" }}
                  onClick={() => setZoomImg(url)}
                >
                  <img
                    src={url}
                    alt={rel}
                    style={{
                      width: "100%",
                      maxHeight: 220,
                      objectFit: "contain",
                      borderRadius: 8,
                      background: "var(--vs-bg)",
                      border: "1px solid var(--vs-border)",
                    }}
                  />
                  <span className="muted path-text">{rel}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {zoomImg && (
        <div className="drawer-backdrop" onClick={() => setZoomImg(null)}>
          <img
            src={zoomImg}
            alt="Zoomed contact sheet"
            style={{ maxWidth: "95vw", maxHeight: "92vh", borderRadius: 10 }}
          />
        </div>
      )}
    </div>
  );
};
