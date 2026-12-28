import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  FolderInput,
  FolderOpen,
  FolderTree,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import type { App } from "@modelcontextprotocol/ext-apps/react";
import type {
  ExecutionMode,
  ModelProfile,
  ProjectRecord,
  SkillEntry,
  VideoModeId,
  WorkspaceBucketUsage,
  WorkspaceCleanupBucketId,
} from "../types";
import { forHost } from "../host";
import { VIDEO_MODES, buildAgentBrief, dispatchToAgent, formatBytesClient } from "../utils";
import { ContextMenu, type ContextMenuState } from "./ContextMenu";
import { WorkspaceResetPanel } from "./WorkspaceResetPanel";

interface IngestTabProps {
  app: App | null;
  workspaceRoot: string;
  mediaBaseUrl: string;
  mediaToken: string;
  project: ProjectRecord;
  skills: SkillEntry[];
  workspaceUsage: WorkspaceBucketUsage[];
  executionMode: ExecutionMode;
  modelProfile: ModelProfile;
  onRefreshBootstrap: () => Promise<void>;
  onUpdateConfig: (patch: { mode?: VideoModeId; applyModeDefaultSkills?: boolean; subtitleLang?: string }) => Promise<void>;
  onImportLocal: (sourceAbsPath: string, targetDir: string, op: "copy" | "move") => Promise<void>;
  onProbeFiles: (paths: string[]) => Promise<void>;
  onDeleteAsset: (relPath: string) => Promise<void>;
  onRevealFinder: (relPath: string, isDir?: boolean) => Promise<void>;
  onCleanScratch: (mode: "caches" | "all") => Promise<void>;
  onCleanWorkspace: (targets: WorkspaceCleanupBucketId[]) => Promise<void>;
  onWatchFile: (relPath: string) => void;
  onNotice: (msg: string) => void;
}

const UPLOAD_DESTINATIONS = [
  { dir: "raw_footage", label: "raw_footage/ (Primary camera footage)" },
  { dir: "assets/broll_clips", label: "assets/broll_clips/ (Pro clips & screen recordings)" },
  { dir: "assets/audio", label: "assets/audio/ (Music, voiceover, SFX)" },
  { dir: "assets/graphics", label: "assets/graphics/ (Logos, overlays, SVGs)" },
  { dir: "reference/style", label: "reference/style/ (Color, lighting & moodboards)" },
  { dir: "reference/thumbnails", label: "reference/thumbnails/ (Thumbnail & composition refs)" },
  { dir: "reference/scripts", label: "reference/scripts/ (Outlines, notes, prompts)" },
  { dir: "prompts", label: "prompts/ (Prompt templates)" },
  { dir: "styles", label: "styles/ (Style sheets & look JSONs)" },
  { dir: "templates", label: "templates/ (Reusable HTML overlays)" },
];

function fmtSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const IngestTab: React.FC<IngestTabProps> = ({
  app,
  workspaceRoot,
  mediaBaseUrl,
  mediaToken,
  project,
  skills,
  workspaceUsage,
  executionMode,
  modelProfile,
  onRefreshBootstrap,
  onUpdateConfig,
  onImportLocal,
  onProbeFiles,
  onDeleteAsset,
  onRevealFinder,
  onCleanScratch,
  onCleanWorkspace,
  onWatchFile,
  onNotice,
}) => {
  const [dragging, setDragging] = useState(false);
  const [targetDir, setTargetDir] = useState("raw_footage");
  const [uploadState, setUploadState] = useState<{ name: string; pct: number; speedMbps: string } | null>(null);
  const [showLocalImport, setShowLocalImport] = useState(false);
  const [showRefGuide, setShowRefGuide] = useState(false);
  const [showWorkspaceReset, setShowWorkspaceReset] = useState(false);
  const [localPath, setLocalPath] = useState("");
  const [localOp, setLocalOp] = useState<"copy" | "move">("copy");
  const [busy, setBusy] = useState(false);
  const [assetFilter, setAssetFilter] = useState<"all" | "raw" | "assets" | "reference" | "outputs">("all");
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [confirmCleanScratch, setConfirmCleanScratch] = useState<"caches" | "all" | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);

  const defaultCleanBytes = useMemo(
    () => workspaceUsage.filter((u) => u.defaultSelected).reduce((acc, u) => acc + u.bytes, 0),
    [workspaceUsage],
  );

  const uploadSingleFile = (file: File, destDir = targetDir) =>
    new Promise<void>((resolve) => {
      const xhr = new XMLHttpRequest();
      const startTs = performance.now();
      const url = `${mediaBaseUrl}/api/upload?token=${encodeURIComponent(mediaToken)}&projectId=${encodeURIComponent(project.id)}&targetDir=${encodeURIComponent(destDir)}`;

      xhr.open("POST", url, true);
      xhr.setRequestHeader("X-Studio-Token", mediaToken);
      xhr.setRequestHeader("X-Filename", file.name);
      xhr.setRequestHeader("X-Target-Dir", destDir);

      xhr.upload.onprogress = (ev) => {
        if (!ev.lengthComputable) return;
        const pct = Math.round((ev.loaded / ev.total) * 100);
        const elapsedSec = Math.max(0.05, (performance.now() - startTs) / 1000);
        const mbps = (ev.loaded / (1024 * 1024) / elapsedSec).toFixed(1);
        setUploadState({ name: file.name, pct, speedMbps: mbps });
      };

      xhr.onload = async () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          const res = JSON.parse(xhr.responseText) as { relPath: string };
          onNotice(`Uploaded ${res.relPath}`);
        } else {
          onNotice(`Upload failed (${xhr.status}): ${xhr.responseText}`);
        }
        resolve();
      };

      xhr.onerror = () => {
        onNotice(`Upload error for ${file.name}`);
        resolve();
      };

      xhr.send(file);
    });

  const uploadFiles = async (files: FileList | null, destDir = targetDir) => {
    if (!files || !files.length) return;
    if (!mediaBaseUrl) {
      onNotice("Local media server unavailable.");
      return;
    }
    for (const f of Array.from(files)) {
      await uploadSingleFile(f, destDir);
    }
    setUploadState(null);
    await onRefreshBootstrap();
  };

  const categorizedAssets = useMemo(() => {
    const items: Array<{ rel: string; group: "raw" | "assets" | "reference" | "outputs"; playable: boolean }> = [];
    const seen = new Set<string>();
    const add = (list: string[] | undefined, group: "raw" | "assets" | "reference" | "outputs") => {
      for (const rel of list ?? []) {
        if (seen.has(rel)) continue;
        seen.add(rel);
        items.push({ rel, group, playable: /\.(mp4|mov|mkv|webm)$/i.test(rel) });
      }
    };
    add(project.rawFiles, "raw");
    add(project.assetFiles, "assets");
    add(project.referenceFiles, "reference");
    add(project.colorSyncFiles, "outputs");
    add(project.masterVideos, "outputs");
    add(project.previewVideos, "outputs");
    add(project.thumbnails, "outputs");
    add(project.svgAssets, "outputs");
    add(project.contactSheets, "outputs");
    return items;
  }, [project]);

  const visibleAssets = useMemo(
    () => (assetFilter === "all" ? categorizedAssets : categorizedAssets.filter((x) => x.group === assetFilter)),
    [categorizedAssets, assetFilter],
  );

  const probeTargets = useMemo(
    () => categorizedAssets.filter((x) => x.playable).map((x) => x.rel),
    [categorizedAssets],
  );
  const hasHlg = project.rawFiles.some((f) => project.probes[f]?.isHLG);

  const handleStartAudit = async () => {
    const rawList = project.rawFiles.length ? project.rawFiles.join(", ") : "(inspect newest files in raw_footage/)";
    const assetHint = project.assetFiles?.length ? `\nPro clips & assets: ${project.assetFiles.join(", ")}` : "";
    const refHint = project.referenceFiles?.length ? `\nReference files: ${project.referenceFiles.join(", ")}` : "";
    const brief = buildAgentBrief(
      workspaceRoot,
      project,
      skills,
      executionMode,
      modelProfile,
      [
        `Task: Start Footage Audit, ColorSync Calibration & Storyboard Gate for project "${project.id}".`,
        `Source clips: ${rawList}${assetHint}${refHint}`,
        `1. Run ffprobe audit; if 10-bit HLG is present, run macOS /usr/bin/avconvert -p Preset3840x2160 outside sandbox into scratch/${project.id}_build/raw_colorsync_rec709.mov.`,
        forHost({
          claude: `2. Extract a 50ms RMS silence table (< -33 dB, >= 0.14s) and ground Tamil/English timestamps with the video-audio-grounder steps: transcribe 20s slices locally, snap to the silence table, and list low-confidence lines for me to check. You cannot hear audio, so do not claim to have listened.`,
          antigravity: `2. Extract 50ms RMS silence table (< -33 dB, >= 0.14s) + 20s MP3 slices and ground Tamil/English timestamps (${executionMode === "turbo" ? "use workflows/parallel_audio_audit.py" : "listen directly via read_file"}).`,
        }),
        `3. Build interactive export/${project.id}_storyboard.html + json and call load_storyboard(projectId="${project.id}", ...).`,
      ].join("\n"),
    );
    await dispatchToAgent(app, brief, { onNotice });
  };

  return (
    <div className="stack-lg">
      <div className="grid-2">
        {/* Upload Media, Pro Clips, Assets & References */}
        <section className="surface-block stack-md">
          <div className="section-header" style={{ marginBottom: 0 }}>
            <h2 className="section-heading">Upload footage, assets &amp; references</h2>
            <button
              className="btn btn-sm btn-ghost"
              onClick={() => setShowRefGuide((v) => !v)}
              title="View recommended folder structure for references and assets"
            >
              <FolderTree size={13} /> Folder structure
            </button>
          </div>

          <div className="row">
            <select
              className="select"
              style={{ flex: 1, minWidth: 160 }}
              value={targetDir}
              onChange={(e) => setTargetDir(e.target.value)}
              aria-label="Destination folder"
            >
              {UPLOAD_DESTINATIONS.map((d) => (
                <option key={d.dir} value={d.dir}>
                  {d.label}
                </option>
              ))}
              <option value={`scratch/${project.id}_build`}>
                scratch/{project.id}_build/ (Project temp &amp; references)
              </option>
            </select>
            <button
              className="btn btn-sm"
              onClick={() => onRevealFinder(targetDir, true)}
              title="Open destination folder in file manager"
            >
              <FolderOpen size={13} /> Open folder
            </button>
          </div>

          <label
            className={`dropzone ${dragging ? "dragging" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              uploadFiles(e.dataTransfer.files);
            }}
          >
            <input
              type="file"
              multiple
              accept="video/*,audio/*,image/*,.svg,.md,.txt,.pdf,.json"
              style={{ display: "none" }}
              onChange={(e) => uploadFiles(e.target.files)}
            />
            <Upload size={22} color="var(--vs-accent-text)" />
            <div style={{ fontWeight: 700, marginTop: 8 }}>
              Drop raw clips, pro B-roll, SVG/images, or scripts here
            </div>
            <div className="muted" style={{ marginTop: 3 }}>
              Streams multi-file batches straight to {targetDir}/
            </div>
          </label>

          {uploadState && (
            <div className="stack-sm">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span className="path-text">{uploadState.name}</span>
                <span className="num status-text accent">
                  {uploadState.pct}% · {uploadState.speedMbps} MB/s
                </span>
              </div>
              <div style={{ height: 6, borderRadius: 4, background: "var(--vs-bg)", overflow: "hidden" }}>
                <div style={{ width: `${uploadState.pct}%`, height: "100%", background: "var(--vs-accent-fill)" }} />
              </div>
            </div>
          )}

          {showRefGuide && (
            <div
              className="stack-sm"
              style={{
                background: "var(--vs-bg)",
                padding: 10,
                borderRadius: 8,
                border: "1px solid var(--vs-border)",
              }}
            >
              <strong>Recommended asset &amp; reference layout</strong>
              <div className="muted" style={{ lineHeight: 1.55 }}>
                <div><strong>raw_footage/</strong> — Primary camera recordings (A-roll)</div>
                <div><strong>assets/broll_clips/</strong> — Pro clips, screen recordings, stock B-roll</div>
                <div><strong>assets/audio/</strong> — Music beds, SFX, standalone voiceovers</div>
                <div><strong>assets/graphics/</strong> — Logos, overlays, reusable SVG diagrams</div>
                <div><strong>reference/style/</strong> — Lighting, color grade &amp; visual moodboards</div>
                <div><strong>reference/thumbnails/</strong> — Benchmark 9:16 thumbnails &amp; pose refs</div>
                <div><strong>reference/scripts/</strong> — Outlines &amp; notes</div>
                <div><strong>prompts/ · styles/ · templates/</strong> — Prompt, JSON look &amp; HTML overlay templates</div>
                <div><strong>scratch/{project.id}_build/</strong> — Temp ColorSync, frames, masks &amp; thumb_refs</div>
              </div>
            </div>
          )}

          <div>
            <button
              className="btn btn-sm btn-ghost"
              onClick={() => setShowLocalImport((v) => !v)}
            >
              <FolderInput size={13} />
              {showLocalImport ? "Hide local file path import" : "Copy or move from local file path"}
            </button>
            {showLocalImport && (
              <div className="row" style={{ marginTop: 8 }}>
                <input
                  className="input path-text"
                  style={{ flex: 1 }}
                  placeholder="~/Downloads/clip.mp4"
                  value={localPath}
                  onChange={(e) => setLocalPath(e.target.value)}
                />
                <select
                  className="select select-compact"
                  value={localOp}
                  onChange={(e) => setLocalOp(e.target.value as "copy" | "move")}
                >
                  <option value="copy">Copy</option>
                  <option value="move">Move</option>
                </select>
                <button
                  className="btn btn-sm btn-primary"
                  disabled={busy || !localPath.trim()}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onImportLocal(localPath, targetDir, localOp);
                      setLocalPath("");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Import
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Workflow Mode Selector */}
        <section className="surface-block stack-md">
          <div className="section-header" style={{ marginBottom: 0 }}>
            <h2 className="section-heading">Editing style &amp; captions</h2>
            <select
              className="select select-compact"
              value={project.subtitleLang}
              onChange={(e) => onUpdateConfig({ subtitleLang: e.target.value })}
              aria-label="Subtitle language"
            >
              <option value="Pure English">Pure English</option>
              <option value="Tamil + English">Tamil + English</option>
              <option value="Pure Tamil">Pure Tamil</option>
            </select>
          </div>

          <div className="stack-sm">
            {VIDEO_MODES.map((m) => {
              const active = project.mode === m.id;
              return (
                <button
                  key={m.id}
                  className={`mode-option ${active ? "active" : ""}`}
                  onClick={() => onUpdateConfig({ mode: m.id, applyModeDefaultSkills: true })}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {m.short} · {m.label}
                    </div>
                    <div className="muted" style={{ whiteSpace: "normal" }}>
                      {m.desc}
                    </div>
                  </div>
                  {active && <Check size={15} color="var(--vs-accent-text)" style={{ flexShrink: 0, marginTop: 2 }} />}
                </button>
              );
            })}
          </div>

          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn btn-primary" onClick={handleStartAudit}>
              <Play size={14} /> Start audit &amp; storyboard
            </button>
          </div>
        </section>
      </div>

      {/* Asset Manager & Cleanup */}
      <section className="surface-block stack-md">
        <div className="section-header" style={{ marginBottom: 0 }}>
          <h2 className="section-heading">Manage &amp; clean project assets ({categorizedAssets.length})</h2>
          <div className="row">
            <div className="segmented">
              {(
                [
                  ["all", "All", undefined],
                  ["raw", "Raw", "raw_footage"],
                  ["assets", "Pro clips", "assets/broll_clips"],
                  ["reference", "References", "reference/style"],
                  ["outputs", "Outputs", undefined],
                ] as const
              ).map(([k, lbl, dropDir]) => (
                <button
                  key={k}
                  className={`seg-btn ${assetFilter === k ? "active" : ""}`}
                  onClick={() => setAssetFilter(k)}
                  title={dropDir ? `Click to filter · Drop files here to upload to ${dropDir}/` : undefined}
                  onDragOver={dropDir ? (e) => e.preventDefault() : undefined}
                  onDrop={
                    dropDir
                      ? (e) => {
                          e.preventDefault();
                          uploadFiles(e.dataTransfer.files, dropDir);
                        }
                      : undefined
                  }
                >
                  {lbl}
                </button>
              ))}
            </div>

            <button
              className="btn btn-sm"
              disabled={busy || probeTargets.length === 0}
              onClick={async () => {
                setBusy(true);
                try {
                  await onProbeFiles(probeTargets);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <RefreshCw size={12} /> {busy ? "Probing..." : "Audit streams"}
            </button>

            <button
              className={`btn btn-sm ${showWorkspaceReset ? "btn-primary" : ""}`}
              onClick={() => setShowWorkspaceReset((v) => !v)}
              title="Reset workspace folders (raw footage, exports, scratch & temp caches) on demand"
            >
              <RotateCcw size={12} /> Reset workspace
              {defaultCleanBytes > 0 ? ` (${formatBytesClient(defaultCleanBytes)})` : ""}
            </button>
          </div>
        </div>

        {showWorkspaceReset && (
          <WorkspaceResetPanel
            usage={workspaceUsage}
            onCleanWorkspace={async (targets) => {
              await onCleanWorkspace(targets);
              setShowWorkspaceReset(false);
            }}
            onClose={() => setShowWorkspaceReset(false)}
          />
        )}

        {(project.scratchSizeBytes ?? 0) > 0 && (
          <div
            className="row"
            style={{
              justifyContent: "space-between",
              padding: "8px 10px",
              background: "var(--vs-bg)",
              borderRadius: 8,
              border: "1px solid var(--vs-border)",
            }}
          >
            <span className="num muted">
              Temp build scratch (<span className="path-text">{project.scratchDirRel}</span>):{" "}
              <strong>{fmtSize(project.scratchSizeBytes)}</strong>
            </span>
            {confirmCleanScratch ? (
              <div className="row">
                <button
                  className="btn btn-sm btn-danger-soft"
                  onClick={async () => {
                    await onCleanScratch(confirmCleanScratch);
                    setConfirmCleanScratch(null);
                  }}
                >
                  Confirm clean ({confirmCleanScratch === "caches" ? "temp caches" : "entire scratch"})
                </button>
                <button className="btn btn-sm btn-ghost" onClick={() => setConfirmCleanScratch(null)}>
                  Cancel
                </button>
              </div>
            ) : (
              <div className="row">
                <button
                  className="btn btn-sm btn-ghost"
                  onClick={() => project.scratchDirRel && onRevealFinder(project.scratchDirRel, true)}
                  title="Open scratch folder in file manager"
                >
                  <FolderOpen size={12} /> Open folder
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => setConfirmCleanScratch("caches")}
                  title="Deletes render chunks, frame JPEGs, temp wavs & base mp4s while keeping thumb_refs, layers & offsets"
                >
                  <Trash2 size={12} /> Clean temp caches
                </button>
              </div>
            )}
          </div>
        )}

        {hasHlg && (
          <div className="row status-text warn">
            <AlertTriangle size={14} />
            <span>
              10-bit HLG detected: needs macOS ColorSync avconvert to Rec.709 before editing.
            </span>
          </div>
        )}

        {visibleAssets.length === 0 ? (
          <div className="body-muted">No files in this asset category yet.</div>
        ) : (
          <div>
            {visibleAssets.map(({ rel, group, playable }) => {
              const p = project.probes[rel];
              const isConfirming = confirmDeletePath === rel;
              const isDeleting = deletingPath === rel;
              return (
                <div
                  key={rel}
                  className="hairline-row asset-row"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setCtxMenu({
                      x: e.clientX,
                      y: e.clientY,
                      header: rel.split("/").pop() || rel,
                      items: [
                        ...(playable ? [{ label: "Open in Watch", onClick: () => onWatchFile(rel) }] : []),
                        ...(playable
                          ? [{ label: "Audit stream (ffprobe)", onClick: () => onProbeFiles([rel]) }]
                          : []),
                        { label: "Reveal in Finder", onClick: () => onRevealFinder(rel) },
                        {
                          label: "Copy path",
                          onClick: async () => {
                            try {
                              await navigator.clipboard.writeText(rel);
                              onNotice(`Copied ${rel}`);
                            } catch {
                              // ignore
                            }
                          },
                        },
                        {
                          label: "Delete asset",
                          danger: true,
                          separatorBefore: true,
                          onClick: () => setConfirmDeletePath(rel),
                        },
                      ],
                    });
                  }}
                >
                  <div className="asset-info">
                    <div className="row" style={{ gap: 6 }}>
                      <span className="muted" style={{ fontWeight: 700, textTransform: "capitalize" }}>
                        {group}
                      </span>
                      <span
                        className="path-text"
                        style={{
                          fontWeight: 600,
                          cursor: playable ? "pointer" : "default",
                        }}
                        title={playable ? "Left-click to watch · Right-click for actions" : "Right-click for actions"}
                        onClick={playable ? () => onWatchFile(rel) : undefined}
                      >
                        {rel}
                      </span>
                    </div>
                    {p && (
                      <div className="row num muted" style={{ marginTop: 2 }}>
                        <span>
                          {p.width}×{p.height} · {p.avgFps} fps · {p.durationSec.toFixed(1)}s · {p.sizeLabel}
                        </span>
                        <span className={`status-text ${p.isHLG ? "warn" : "ok"}`}>
                          {p.isHLG ? "HLG ColorSync needed" : "Rec.709 ready"}
                        </span>
                        {p.isVFR && <span className="status-text warn">VFR</span>}
                      </div>
                    )}
                  </div>

                  <div className="row asset-actions" style={{ gap: 6 }}>
                    {playable && (
                      <button className="btn btn-sm" onClick={() => onWatchFile(rel)}>
                        <Play size={12} /> Watch
                      </button>
                    )}
                    <button
                      className="btn btn-sm"
                      onClick={() => onRevealFinder(rel, false)}
                      title="Reveal in Finder / File Explorer"
                    >
                      <FolderOpen size={12} /> Reveal
                    </button>
                    {isConfirming ? (
                      <>
                        <button
                          className="btn btn-sm btn-danger-soft"
                          disabled={isDeleting}
                          onClick={async () => {
                            setDeletingPath(rel);
                            try {
                              await onDeleteAsset(rel);
                            } finally {
                              setDeletingPath(null);
                              setConfirmDeletePath(null);
                            }
                          }}
                        >
                          {isDeleting ? "Deleting..." : "Confirm delete"}
                        </button>
                        <button
                          className="btn btn-sm btn-ghost"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeletePath(null)}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        className="btn btn-sm btn-ghost"
                        onClick={() => setConfirmDeletePath(rel)}
                        title="Delete completed or unnecessary file"
                        aria-label={`Delete ${rel}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      <ContextMenu menu={ctxMenu} onClose={() => setCtxMenu(null)} />
    </div>
  );
};
