import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Save,
  Sparkles,
  Wand2,
  Zap,
} from "lucide-react";
import type { App } from "@modelcontextprotocol/ext-apps/react";
import type {
  ExecutionMode,
  ModelProfile,
  ProjectRecord,
  PublishCopyOption,
  PublishMeta,
  SkillEntry,
} from "../types";
import { buildAgentBrief, dispatchToAgent, fmtTimecode, mediaUrl } from "../utils";
import { LayerStudio } from "./LayerStudio";

interface PublishTabProps {
  app: App | null;
  workspaceRoot: string;
  mediaBaseUrl: string;
  mediaToken: string;
  project: ProjectRecord;
  activeVideoPath?: string;
  watchTimeSec: number;
  skills: SkillEntry[];
  executionMode: ExecutionMode;
  modelProfile: ModelProfile;
  onCaptureFrame: (role: "speaker" | "broll", timeSec: number, videoPath: string) => Promise<void>;
  onSavePublishMeta: (meta: Partial<PublishMeta>) => Promise<void>;
  onCreateEditableSvg: (sourceRel?: string) => Promise<string | null>;
  onUpdateLayerMeta: (patch: { layeredSvgPath?: string; lastInteractionId?: string; maskPngPath?: string }) => Promise<void>;
  onRefreshBootstrap: () => Promise<void>;
  onRevealFinder: (relPath: string) => Promise<void>;
  onNotice: (msg: string) => void;
}

export const PublishTab: React.FC<PublishTabProps> = ({
  app,
  workspaceRoot,
  mediaBaseUrl,
  mediaToken,
  project,
  activeVideoPath,
  watchTimeSec,
  skills,
  executionMode,
  modelProfile,
  onCaptureFrame,
  onSavePublishMeta,
  onCreateEditableSvg,
  onUpdateLayerMeta,
  onRefreshBootstrap,
  onRevealFinder,
  onNotice,
}) => {
  const [subMode, setSubMode] = useState<"delivery" | "layers">("delivery");
  const [meta, setMeta] = useState<PublishMeta>(project.publishMeta);
  const [coverMask, setCoverMask] = useState<"none" | "ig34" | "ig45">("ig34");
  const [capturing, setCapturing] = useState(false);
  const [useHydraGen, setUseHydraGen] = useState(true);
  const [runInSideChat, setRunInSideChat] = useState(true);

  useEffect(() => {
    setMeta(project.publishMeta);
  }, [project.id, project.publishMeta]);

  const targetVideo =
    activeVideoPath || project.masterVideos[0] || project.colorSyncFiles[0] || "";
  const thumbPath = meta.selectedThumbnailPath || project.thumbnails[0] || "";
  const masterPath = project.masterVideos[0] || targetVideo;
  const masterProbe = project.probes[masterPath];
  const hasAngledBrackets = /[<>]/.test(meta.description);

  const speakerRefUrl = mediaUrl(mediaBaseUrl, mediaToken, project.publishMeta.speakerRefPath);
  const brollRefUrl = mediaUrl(mediaBaseUrl, mediaToken, project.publishMeta.brollRefPath);
  const thumbUrl = mediaUrl(mediaBaseUrl, mediaToken, thumbPath);

  const handleHydraGenSuggest = async (scope: "hooks" | "all") => {
    const effectiveProfile: ModelProfile = useHydraGen ? "fast" : modelProfile;
    const workerNote = useHydraGen
      ? `Delegate this to the video-publishing-packager subagent on the HydraGen fast worker tier (Model: "flash").`
      : `Delegate this to the video-publishing-packager subagent using the configured model routing.`;
    const instruction =
      scope === "hooks"
        ? [
            `Task: Generate 4-5 punchy 3-5 word thumbnail hook headlines for "${project.id}" (target video: ${masterPath || project.title}).`,
            workerNote,
            `Call set_publish_draft(projectId="${project.id}", autoFill=true, thumbnailHookOptions=[...], hookHeadline="<best option>") so the clickable hook chips and active thumbnail hook update live in Video Studio.`,
          ].join("\n")
        : [
            `Task: Generate 3 distinct high-CTR publishing options (e.g. "Curiosity hook", "Direct takeaway", "Contrarian / Punchy") for "${project.id}" (target video: ${masterPath || project.title}).`,
            workerNote,
            `Each option must include hookHeadline (3-5 words), title, YouTube description (using → instead of >/<), optional chapters, and fbCaption + hashtags.`,
            `Call set_publish_draft(projectId="${project.id}", autoFill=true, thumbnailHookOptions=[...], copyOptions=[...]) so the option cards and active fields auto-fill live in Video Studio.`,
          ].join("\n");

    const brief = buildAgentBrief(
      workspaceRoot,
      project,
      skills,
      executionMode,
      effectiveProfile,
      instruction,
    );
    await dispatchToAgent(app, brief, { newConversation: runInSideChat, onNotice });
  };

  const applyCopyOption = async (opt: PublishCopyOption) => {
    const patch: Partial<PublishMeta> = {
      hookHeadline: opt.hookHeadline,
      title: opt.title,
      description: opt.description,
      ...(opt.chapters !== undefined ? { chapters: opt.chapters } : {}),
      fbCaption: opt.fbCaption,
    };
    setMeta((prev) => ({ ...prev, ...patch }));
    await onSavePublishMeta(patch);
  };

  const copyField = async (label: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      onNotice(`Copied ${label}.`);
    } catch {
      onNotice(`Could not copy ${label}.`);
    }
  };

  const handleGenerateThumb = async () => {
    const brief = buildAgentBrief(
      workspaceRoot,
      project,
      skills,
      executionMode,
      modelProfile,
      [
        `Task: Generate a 9:16 Nano Banana Thumbnail for "${project.id}".`,
        `Hook Headline (3-5 words): "${meta.hookHeadline || project.title}"`,
        `Speaker Reference: ${project.publishMeta.speakerRefPath || "(extract calm eye-contact frame from master)"}`,
        `Diagram Reference: ${project.publishMeta.brollRefPath || "(extract signature diagram frame from master)"}`,
        `Delegate raster generation to the image-generator subagent (or Nano Banana 3 --task svg_layering) at export/thumbnails/${project.id}_layered.svg and call register_layered_asset so the result loads live in Video Studio.`,
      ].join("\n"),
    );
    await dispatchToAgent(app, brief, { newConversation: runInSideChat, onNotice });
  };

  const handlePrepPublish = async () => {
    await onSavePublishMeta(meta);
    const brief = buildAgentBrief(
      workspaceRoot,
      project,
      skills,
      executionMode,
      modelProfile,
      [
        `Task: Prepare YouTube Studio & Facebook Reels publishing for "${project.id}".`,
        `Master Video: ${masterPath}`,
        `Thumbnail: ${thumbPath || "latest in export/thumbnails/"}`,
        `Visibility: ${meta.visibility} | Audience: ${meta.audience}`,
        `Title: ${meta.title || project.title}`,
        `Enforce YouTube guardrails: replace >/< with →, respect 50 MiB browser setInputFiles cap (master size=${masterProbe?.sizeLabel || "unknown"}), and never reload an already-open facebook.com/reels/create tab.`,
      ].join("\n"),
    );
    await dispatchToAgent(app, brief, { onNotice });
  };

  return (
    <div className="stack-lg">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div className="segmented">
          <button
            className={`seg-btn ${subMode === "delivery" ? "active" : ""}`}
            onClick={() => setSubMode("delivery")}
          >
            <ImageIcon size={12} /> Thumbnail &amp; copy
          </button>
          <button
            className={`seg-btn ${subMode === "layers" ? "active" : ""}`}
            onClick={() => setSubMode("layers")}
          >
            <Layers size={12} /> Layer &amp; SVG studio ({project.svgAssets.length})
          </button>
        </div>

        <label
          className="row muted"
          style={{ cursor: "pointer" }}
          title="Run thumbnail, layer SVG, and caption/copy generation in an isolated background side chat so your main editing chat stays clean"
        >
          <input
            type="checkbox"
            checked={runInSideChat}
            onChange={(e) => setRunInSideChat(e.target.checked)}
          />
          Run in side chat
        </label>
      </div>

      {subMode === "layers" ? (
        <LayerStudio
          app={app}
          workspaceRoot={workspaceRoot}
          mediaBaseUrl={mediaBaseUrl}
          mediaToken={mediaToken}
          project={project}
          skills={skills}
          executionMode={executionMode}
          modelProfile={modelProfile}
          runInSideChat={runInSideChat}
          onCreateEditableSvg={onCreateEditableSvg}
          onUpdateLayerMeta={onUpdateLayerMeta}
          onRefreshBootstrap={onRefreshBootstrap}
          onNotice={onNotice}
        />
      ) : (
        <>
          <div className="grid-2">
            {/* Step 1: Reference Frames & Nano Banana */}
            <section className="surface-block stack-md">
              <div className="section-header" style={{ marginBottom: 0 }}>
                <h2 className="section-heading">
                  <Camera size={15} color="var(--vs-accent-text)" /> Reference frames &amp; hook
                </h2>
                <span className="num muted">Watch @ {fmtTimecode(watchTimeSec)}</span>
              </div>

              <div className="row">
                <button
                  className="btn btn-sm"
                  disabled={capturing || !targetVideo}
                  onClick={async () => {
                    setCapturing(true);
                    try {
                      await onCaptureFrame("speaker", watchTimeSec, targetVideo);
                    } finally {
                      setCapturing(false);
                    }
                  }}
                >
                  <Camera size={12} /> Save speaker ref
                </button>
                <button
                  className="btn btn-sm"
                  disabled={capturing || !targetVideo}
                  onClick={async () => {
                    setCapturing(true);
                    try {
                      await onCaptureFrame("broll", watchTimeSec, targetVideo);
                    } finally {
                      setCapturing(false);
                    }
                  }}
                >
                  <Camera size={12} /> Save diagram ref
                </button>
              </div>

              <div className="grid-2">
                <div className="stack-sm">
                  <div className="muted">Speaker reference</div>
                  {speakerRefUrl ? (
                    <img
                      src={`${speakerRefUrl}&t=${Date.now()}`}
                      alt="Speaker ref"
                      style={{ width: "100%", height: 150, objectFit: "cover", borderRadius: 8, border: "1px solid var(--vs-border)" }}
                    />
                  ) : (
                    <div className="muted" style={{ padding: 20, textAlign: "center", background: "var(--vs-bg)", borderRadius: 8 }}>
                      Pause on speaker in Watch and capture
                    </div>
                  )}
                </div>

                <div className="stack-sm">
                  <div className="muted">Diagram reference</div>
                  {brollRefUrl ? (
                    <img
                      src={`${brollRefUrl}&t=${Date.now()}`}
                      alt="Diagram ref"
                      style={{ width: "100%", height: 150, objectFit: "cover", borderRadius: 8, border: "1px solid var(--vs-border)" }}
                    />
                  ) : (
                    <div className="muted" style={{ padding: 20, textAlign: "center", background: "var(--vs-bg)", borderRadius: 8 }}>
                      Pause on diagram in Watch and capture
                    </div>
                  )}
                </div>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="thumb-hook-input">
                  Thumbnail hook (3–5 words)
                </label>
                <div className="row">
                  <input
                    id="thumb-hook-input"
                    className="input"
                    style={{ flex: "1 1 180px", minWidth: 0 }}
                    placeholder="e.g. Data Science in 8 Steps"
                    value={meta.hookHeadline}
                    onChange={(e) => setMeta({ ...meta, hookHeadline: e.target.value })}
                  />
                  <button
                    className="btn btn-sm btn-tonal"
                    onClick={() => handleHydraGenSuggest("hooks")}
                    title="Generate 4–5 clickable thumbnail hook options using HydraGen (Flash)"
                  >
                    <Zap size={12} /> HydraGen hooks
                  </button>
                  <button className="btn btn-primary" onClick={handleGenerateThumb}>
                    <Sparkles size={13} /> Generate thumbnail
                  </button>
                </div>
              </div>

              {meta.thumbnailHookOptions && meta.thumbnailHookOptions.length > 0 && (
                <div className="option-chip-row" aria-label="Thumbnail hook options">
                  {meta.thumbnailHookOptions.map((hook) => (
                    <button
                      key={hook}
                      type="button"
                      className={`option-chip ${meta.hookHeadline === hook ? "active" : ""}`}
                      onClick={async () => {
                        setMeta((prev) => ({ ...prev, hookHeadline: hook }));
                        await onSavePublishMeta({ hookHeadline: hook });
                      }}
                    >
                      {hook}
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Step 2: 9:16 Thumbnail & Cover Safe-Zone */}
            <section className="surface-block stack-md">
              <div className="section-header" style={{ marginBottom: 0 }}>
                <h2 className="section-heading">
                  <ImageIcon size={15} color="var(--vs-accent-text)" /> Thumbnail &amp; cover mask
                </h2>
                <div className="segmented">
                  <button
                    className={`seg-btn ${coverMask === "none" ? "active" : ""}`}
                    onClick={() => setCoverMask("none")}
                  >
                    9:16
                  </button>
                  <button
                    className={`seg-btn ${coverMask === "ig34" ? "active" : ""}`}
                    onClick={() => setCoverMask("ig34")}
                  >
                    3:4
                  </button>
                  <button
                    className={`seg-btn ${coverMask === "ig45" ? "active" : ""}`}
                    onClick={() => setCoverMask("ig45")}
                  >
                    4:5
                  </button>
                </div>
              </div>

              {project.thumbnails.length > 1 && (
                <select
                  className="select select-compact"
                  value={thumbPath}
                  onChange={(e) => setMeta({ ...meta, selectedThumbnailPath: e.target.value })}
                >
                  {project.thumbnails.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              )}

              {thumbUrl ? (
                <div
                  style={{
                    position: "relative",
                    width: 210,
                    height: 373,
                    margin: "0 auto",
                    background: "#000",
                    borderRadius: 8,
                    overflow: "hidden",
                    border: "1px solid var(--vs-border)",
                  }}
                >
                  <img
                    src={thumbUrl}
                    alt="9:16 Thumbnail"
                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                  />
                  {coverMask !== "none" && (
                    <svg className="overlay-svg" viewBox="0 0 1080 1920" preserveAspectRatio="none">
                      <rect
                        x="0"
                        y={coverMask === "ig34" ? 240 : 285}
                        width="1080"
                        height={coverMask === "ig34" ? 1440 : 1350}
                        fill="none"
                        stroke="var(--vs-accent-fill)"
                        strokeWidth="6"
                        strokeDasharray="16 10"
                      />
                    </svg>
                  )}
                </div>
              ) : (
                <div className="body-muted" style={{ padding: 24, textAlign: "center" }}>
                  No thumbnail in <span className="path-text">export/thumbnails/</span> yet.
                </div>
              )}

              <div className="row" style={{ justifyContent: "center" }}>
                <button
                  className="btn btn-sm btn-tonal"
                  onClick={async () => {
                    if (project.svgAssets.length === 0) {
                      await onCreateEditableSvg(thumbPath || undefined);
                    }
                    setSubMode("layers");
                  }}
                >
                  <Layers size={12} /> Edit layers / SVG
                </button>
                {thumbPath && (
                  <button className="btn btn-sm" onClick={() => onRevealFinder(thumbPath)}>
                    <FolderOpen size={12} /> Reveal thumbnail
                  </button>
                )}
                {masterPath && (
                  <button className="btn btn-sm" onClick={() => onRevealFinder(masterPath)}>
                    <FolderOpen size={12} /> Reveal master MP4
                  </button>
                )}
              </div>
            </section>
          </div>

          {/* Step 3: YouTube & Facebook Reels Publishing */}
          <section className="surface-block stack-md">
            <div className="section-header" style={{ marginBottom: 0 }}>
              <h2 className="section-heading">YouTube Shorts &amp; Facebook Reels copy</h2>
              <div className="row">
                {masterProbe?.exceedsStudio50MiB && (
                  <span className="status-text warn num">
                    <AlertTriangle size={13} style={{ verticalAlign: "text-bottom", marginRight: 4 }} />
                    Master is {masterProbe.sizeLabel} (exceeds 50 MiB limit)
                  </span>
                )}
                <label
                  className="row muted"
                  style={{ cursor: "pointer" }}
                  title="Use HydraGen (Flash) worker for fast title, description, hook, and caption options"
                >
                  <input
                    type="checkbox"
                    checked={useHydraGen}
                    onChange={(e) => setUseHydraGen(e.target.checked)}
                  />
                  HydraGen (fast)
                </label>
                <button
                  className="btn btn-sm btn-tonal"
                  onClick={() => handleHydraGenSuggest("all")}
                >
                  <Zap size={12} /> {useHydraGen ? "HydraGen: Suggest & fill" : "Suggest & fill"}
                </button>
              </div>
            </div>

            {meta.copyOptions && meta.copyOptions.length > 0 && (
              <div className="stack-sm">
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span className="muted" style={{ fontWeight: 600 }}>
                    Generated options ({meta.copyOptions.length}) · click to auto-fill
                  </span>
                  <button
                    className="btn btn-sm btn-ghost"
                    onClick={async () => {
                      setMeta((prev) => ({ ...prev, copyOptions: [] }));
                      await onSavePublishMeta({ copyOptions: [] });
                    }}
                  >
                    Clear
                  </button>
                </div>
                <div className="copy-options-grid">
                  {meta.copyOptions.map((opt) => {
                    const isApplied = meta.title === opt.title && meta.hookHeadline === opt.hookHeadline;
                    return (
                      <div
                        key={opt.id}
                        className={`copy-option-card ${isApplied ? "active" : ""}`}
                      >
                        <div className="row" style={{ justifyContent: "space-between" }}>
                          <span className="scope-badge">{opt.angle}</span>
                          <button
                            className={`btn btn-sm ${isApplied ? "btn-primary" : ""}`}
                            onClick={() => applyCopyOption(opt)}
                          >
                            {isApplied ? (
                              <>
                                <Check size={12} /> Applied
                              </>
                            ) : (
                              "Use & fill"
                            )}
                          </button>
                        </div>
                        <div style={{ fontWeight: 700, fontSize: 13.5 }}>{opt.title}</div>
                        <div className="muted">Hook: {opt.hookHeadline}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid-2" style={{ alignItems: "start" }}>
              <div className="stack-md">
                <div className="field-group">
                  <div className="field-header">
                    <label className="field-label" htmlFor="yt-title-input">
                      YouTube title
                    </label>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="muted num">{meta.title.length}/100</span>
                      {meta.title && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ padding: "2px 6px" }}
                          onClick={() => copyField("YouTube title", meta.title)}
                          title="Copy title"
                        >
                          <Copy size={11} /> Copy
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    id="yt-title-input"
                    className="input"
                    placeholder="Concise, high-CTR Shorts title"
                    value={meta.title}
                    onChange={(e) => setMeta({ ...meta, title: e.target.value })}
                  />
                </div>

                <div className="field-group">
                  <div className="field-header">
                    <label className="field-label" htmlFor="yt-desc-input">
                      YouTube description
                    </label>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="muted num">{meta.description.length} chars</span>
                      {meta.description && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ padding: "2px 6px" }}
                          onClick={() => copyField("YouTube description", meta.description)}
                          title="Copy description"
                        >
                          <Copy size={11} /> Copy
                        </button>
                      )}
                    </div>
                  </div>
                  <textarea
                    id="yt-desc-input"
                    className="textarea"
                    rows={4}
                    placeholder="Uses → instead of >/<"
                    value={meta.description}
                    onChange={(e) => setMeta({ ...meta, description: e.target.value })}
                  />
                  {hasAngledBrackets && (
                    <div className="row">
                      <span className="status-text warn">
                        YouTube rejects &lt; and &gt; brackets in descriptions
                      </span>
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          setMeta({
                            ...meta,
                            description: meta.description.replace(/>/g, "→").replace(/</g, "←"),
                          })
                        }
                      >
                        <Wand2 size={12} /> Replace with →
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="field-group" style={{ height: "100%" }}>
                <div className="field-header">
                  <label className="field-label" htmlFor="fb-caption-input">
                    Facebook Reels caption &amp; hashtags
                  </label>
                  <div className="row" style={{ gap: 6 }}>
                    <span className="muted num">{meta.fbCaption.length} chars</span>
                    {meta.fbCaption && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        style={{ padding: "2px 6px" }}
                        onClick={() => copyField("Facebook Reels caption", meta.fbCaption)}
                        title="Copy caption"
                      >
                        <Copy size={11} /> Copy
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  id="fb-caption-input"
                  className="textarea"
                  rows={7}
                  style={{ flex: 1, minHeight: 158 }}
                  placeholder="Engaging Reels hook + #hashtags"
                  value={meta.fbCaption}
                  onChange={(e) => setMeta({ ...meta, fbCaption: e.target.value })}
                />
              </div>
            </div>

            <div className="section-footer">
              <div className="row">
                <label className="row">
                  <span className="field-label">Visibility</span>
                  <select
                    className="select select-compact"
                    value={meta.visibility}
                    onChange={(e) =>
                      setMeta({
                        ...meta,
                        visibility: e.target.value as PublishMeta["visibility"],
                      })
                    }
                  >
                    <option value="Private">Private (default safe)</option>
                    <option value="Unlisted">Unlisted</option>
                    <option value="Public">Public</option>
                  </select>
                </label>
                <label className="row">
                  <span className="field-label">Audience</span>
                  <select
                    className="select select-compact"
                    value={meta.audience}
                    onChange={(e) =>
                      setMeta({
                        ...meta,
                        audience: e.target.value as PublishMeta["audience"],
                      })
                    }
                  >
                    <option value="Not made for kids">Not made for kids</option>
                    <option value="Made for kids">Made for kids</option>
                  </select>
                </label>
              </div>
              <div className="row">
                <button className="btn btn-sm" onClick={() => onSavePublishMeta(meta)}>
                  <Save size={12} /> Save draft
                </button>
                <button className="btn btn-primary" onClick={handlePrepPublish}>
                  Stage YouTube &amp; FB upload
                </button>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
