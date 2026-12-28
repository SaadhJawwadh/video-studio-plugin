import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Calendar,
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
import {
  buildAgentBrief,
  dispatchToAgent,
  fmtTimecode,
  getLocalTimeZone,
  getRecommendedPublishSlots,
  mediaUrl,
  offsetLocalDateTime,
} from "../utils";
import { forHost, isClaudeHost } from "../host";

/** In Claude, sign-in and the final publish click stay with the user. */
function uploadConfirmLines(): string[] {
  return isClaudeHost()
    ? [`I'll sign in myself. Show me the title, account, visibility and time, and wait for my OK before you publish or schedule.`]
    : [];
}
import { ContextMenu, type ContextMenuState } from "./ContextMenu";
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
  sameThreadBusy?: boolean;
  activeChatTaskLabel?: string;
  onStartSameThreadTask?: (label: string) => Promise<void>;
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
  sameThreadBusy = false,
  activeChatTaskLabel,
  onStartSameThreadTask,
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
  const [runInSideChat, setRunInSideChat] = useState(false);
  const [enableYouTube, setEnableYouTube] = useState(true);
  const [enableFacebook, setEnableFacebook] = useState(true);
  const [dropHover, setDropHover] = useState<"speaker" | "broll" | "thumbnail" | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const dispatchingRef = useRef(false);

  const localTz = useMemo(() => getLocalTimeZone(), []);
  const ytSlots = useMemo(() => getRecommendedPublishSlots("youtube"), []);
  const fbSlots = useMemo(() => getRecommendedPublishSlots("facebook"), []);

  const sameChatLocked = !runInSideChat && sameThreadBusy;
  const lockHint = sameThreadBusy
    ? `Wait for "${activeChatTaskLabel || "current chat task"}" to finish in this chat${isClaudeHost() ? "" : ", or switch to New side chat"}`
    : undefined;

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

  const guardedDispatch = async (label: string, brief: string, useSideChat: boolean) => {
    if (!useSideChat && (sameThreadBusy || dispatchingRef.current)) {
      onNotice(
        `Wait for "${activeChatTaskLabel || "current chat task"}" to finish in this chat${isClaudeHost() ? "." : ", or switch to New side chat."}`,
      );
      return;
    }
    dispatchingRef.current = true;
    try {
      const res = await dispatchToAgent(app, brief, { newConversation: useSideChat, onNotice });
      if (res.sent && !useSideChat) {
        await onStartSameThreadTask?.(label);
      }
    } finally {
      dispatchingRef.current = false;
    }
  };

  const handleHydraGenSuggest = async (scope: "hooks" | "all") => {
    const effectiveProfile: ModelProfile = useHydraGen ? "fast" : modelProfile;
    const workerNote = isClaudeHost()
      ? `Follow the video-publishing-packager steps${useHydraGen ? ", in a Haiku subagent if you have one" : ""}.`
      : useHydraGen
      ? `Delegate this to the video-publishing-packager subagent on the HydraGen fast worker tier (Model: "flash").`
      : `Delegate this to the video-publishing-packager subagent using the configured model routing.`;
    const targetPlatforms =
      enableYouTube && enableFacebook
        ? "YouTube Shorts and Facebook Reels"
        : enableYouTube
          ? "YouTube Shorts only"
          : enableFacebook
            ? "Facebook Reels only"
            : "YouTube Shorts and Facebook Reels";
    const instruction =
      scope === "hooks"
        ? [
            `Task: Generate 4-5 punchy 3-5 word thumbnail hook headlines for "${project.id}" (target video: ${masterPath || project.title}).`,
            workerNote,
            `Call set_publish_draft(projectId="${project.id}", autoFill=true, thumbnailHookOptions=[...], hookHeadline="<best option>") so the clickable hook chips and active thumbnail hook update live in Video Studio.`,
          ].join("\n")
        : [
            `Task: Generate 3 distinct high-CTR publishing options (e.g. "Curiosity hook", "Direct takeaway", "Contrarian / Punchy") for "${project.id}" targeting ${targetPlatforms} (target video: ${masterPath || project.title}).`,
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
    await guardedDispatch(
      isClaudeHost()
        ? scope === "hooks"
          ? "Thumbnail hooks"
          : "Copy & options"
        : scope === "hooks"
          ? "HydraGen thumbnail hooks"
          : "HydraGen copy & options",
      brief,
      runInSideChat,
    );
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
        forHost({
          claude: `Task: Design a 9:16 layered SVG thumbnail for "${project.id}".`,
          antigravity: `Task: Generate a 9:16 Nano Banana Thumbnail for "${project.id}".`,
        }),
        `Hook Headline (3-5 words): "${meta.hookHeadline || project.title}"`,
        `Speaker Reference: ${project.publishMeta.speakerRefPath || "(extract calm eye-contact frame from master)"}`,
        `Diagram Reference: ${project.publishMeta.brollRefPath || "(extract signature diagram frame from master)"}`,
        forHost({
          claude: `Follow the video-thumbnail-designer steps: build a 1080x1920 SVG from the real reference frames with live <text>, save it to export/thumbnails/${project.id}_layered.svg and call register_layered_asset so it loads live in Video Studio.`,
          antigravity: `Delegate raster generation to the image-generator subagent (or Nano Banana 3 --task svg_layering) at export/thumbnails/${project.id}_layered.svg and call register_layered_asset so the result loads live in Video Studio.`,
        }),
      ].join("\n"),
    );
    await guardedDispatch("Generate thumbnail", brief, runInSideChat);
  };

  const uploadDroppedImage = async (
    file: File,
    targetDir: string,
    role: "speaker" | "broll" | "thumbnail",
  ) => {
    if (!mediaBaseUrl) {
      onNotice("Local media server unavailable for drag-and-drop upload.");
      return;
    }
    try {
      const resp = await fetch(
        `${mediaBaseUrl}/api/upload?token=${encodeURIComponent(mediaToken)}&projectId=${encodeURIComponent(project.id)}&targetDir=${encodeURIComponent(targetDir)}`,
        {
          method: "POST",
          headers: {
            "X-Studio-Token": mediaToken,
            "X-Filename": file.name,
            "X-Target-Dir": targetDir,
          },
          body: file,
        },
      );
      if (!resp.ok) {
        onNotice(`Drop upload failed (${resp.status}).`);
        return;
      }
      const res = (await resp.json()) as { relPath: string };
      if (role === "speaker") {
        setMeta((prev) => ({ ...prev, speakerRefPath: res.relPath }));
        await onSavePublishMeta({ speakerRefPath: res.relPath });
      } else if (role === "broll") {
        setMeta((prev) => ({ ...prev, brollRefPath: res.relPath }));
        await onSavePublishMeta({ brollRefPath: res.relPath });
      } else {
        setMeta((prev) => ({ ...prev, selectedThumbnailPath: res.relPath }));
        await onSavePublishMeta({ selectedThumbnailPath: res.relPath });
      }
      await onRefreshBootstrap();
      onNotice(`Updated ${role} image: ${res.relPath}`);
    } catch {
      onNotice("Failed to upload dropped image.");
    }
  };

  const tzName = meta.scheduleTimeZone || localTz;
  const ytMode = meta.ytPublishMode || "draft";
  const fbMode = meta.fbPublishMode || "draft";

  const handleStageYouTube = async () => {
    if (sameThreadBusy || dispatchingRef.current) {
      onNotice(`Wait for "${activeChatTaskLabel || "current chat task"}" to finish in this chat before triggering another upload.`);
      return;
    }
    const payload: PublishMeta = { ...meta, scheduleTimeZone: tzName };
    await onSavePublishMeta(payload);
    const schedLine =
      ytMode === "schedule" && payload.ytScheduledAt
        ? `Publish Mode: SCHEDULE for ${payload.ytScheduledAt} (${tzName}) — set exact date & time in YouTube Studio's Schedule tab and verify before confirming.`
        : `Publish Mode: Save as ${payload.visibility} draft | Audience: ${payload.audience}`;
    const brief = buildAgentBrief(
      workspaceRoot,
      project,
      skills,
      executionMode,
      modelProfile,
      [
        `Task: ${ytMode === "schedule" ? "Schedule" : "Stage"} YouTube Shorts upload ONLY for "${project.id}" (do NOT open or touch Facebook Reels).`,
        `Master Video: ${masterPath}`,
        `Thumbnail: ${thumbPath || "latest in export/thumbnails/"}`,
        `Title: ${payload.title || project.title}`,
        schedLine,
        `Enforce YouTube guardrails: replace >/< with →, respect 50 MiB browser setInputFiles cap (master size=${masterProbe?.sizeLabel || "unknown"}).`,
        ...uploadConfirmLines(),
      ].join("\n"),
    );
    await guardedDispatch(
      ytMode === "schedule" ? "Schedule YouTube upload" : "Stage YouTube upload",
      brief,
      false,
    );
  };

  const handleStageFacebook = async () => {
    if (sameThreadBusy || dispatchingRef.current) {
      onNotice(`Wait for "${activeChatTaskLabel || "current chat task"}" to finish in this chat before triggering another upload.`);
      return;
    }
    const payload: PublishMeta = { ...meta, scheduleTimeZone: tzName };
    await onSavePublishMeta(payload);
    const schedLine =
      fbMode === "schedule" && payload.fbScheduledAt
        ? `Publish Mode: SCHEDULE for ${payload.fbScheduledAt} (${tzName}) — select Schedule in Facebook Reels, set exact date & time, and verify before confirming.`
        : `Publish Mode: Stage draft / publish manually`;
    const brief = buildAgentBrief(
      workspaceRoot,
      project,
      skills,
      executionMode,
      modelProfile,
      [
        `Task: ${fbMode === "schedule" ? "Schedule" : "Stage"} Facebook Reels upload ONLY for "${project.id}" (do NOT open or touch YouTube Studio).`,
        `Master Video: ${masterPath}`,
        `Cover / Thumbnail: ${thumbPath || "latest in export/thumbnails/"}`,
        `Caption: ${payload.fbCaption || payload.title || project.title}`,
        schedLine,
        `Never reload an already-open facebook.com/reels/create tab, and respect 50 MiB browser setInputFiles cap (master size=${masterProbe?.sizeLabel || "unknown"}).`,
        ...uploadConfirmLines(),
      ].join("\n"),
    );
    await guardedDispatch(
      fbMode === "schedule" ? "Schedule Facebook Reels" : "Stage Facebook Reels",
      brief,
      false,
    );
  };

  const handleStageBoth = async () => {
    if (sameThreadBusy || dispatchingRef.current) {
      onNotice(`Wait for "${activeChatTaskLabel || "current chat task"}" to finish in this chat before triggering another upload.`);
      return;
    }
    const payload: PublishMeta = { ...meta, scheduleTimeZone: tzName };
    await onSavePublishMeta(payload);
    const ytLine =
      ytMode === "schedule" && payload.ytScheduledAt
        ? `YouTube Shorts: SCHEDULE for ${payload.ytScheduledAt} (${tzName}) | Title: ${payload.title || project.title}`
        : `YouTube Shorts: ${payload.visibility} draft | Audience: ${payload.audience} | Title: ${payload.title || project.title}`;
    const fbLine =
      fbMode === "schedule" && payload.fbScheduledAt
        ? `Facebook Reels: SCHEDULE for ${payload.fbScheduledAt} (${tzName}) | Caption: ${payload.fbCaption || payload.title || project.title}`
        : `Facebook Reels: Stage draft | Caption: ${payload.fbCaption || payload.title || project.title}`;
    const brief = buildAgentBrief(
      workspaceRoot,
      project,
      skills,
      executionMode,
      modelProfile,
      [
        `Task: Stage/Schedule BOTH YouTube Shorts & Facebook Reels uploads sequentially for "${project.id}".`,
        `Complete and verify YouTube Shorts first, then proceed to Facebook Reels — do not overlap both browser sessions simultaneously.`,
        `Master Video: ${masterPath}`,
        `Thumbnail: ${thumbPath || "latest in export/thumbnails/"}`,
        ytLine,
        fbLine,
        `Enforce YouTube guardrails: replace >/< with →, respect 50 MiB browser setInputFiles cap (master size=${masterProbe?.sizeLabel || "unknown"}), and never reload an already-open facebook.com/reels/create tab.`,
        ...uploadConfirmLines(),
      ].join("\n"),
    );
    await guardedDispatch("Stage/Schedule YouTube & Facebook", brief, false);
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

        {!isClaudeHost() && (
        <div className="segmented" aria-label="Chat thread mode">
          <button
            type="button"
            className={`seg-btn ${!runInSideChat ? "active" : ""}`}
            onClick={() => setRunInSideChat(false)}
            title="Share the active chat thread (runs one task at a time to prevent overlaps)"
          >
            Same chat
          </button>
          <button
            type="button"
            className={`seg-btn ${runInSideChat ? "active" : ""}`}
            onClick={() => setRunInSideChat(true)}
            title="Start a separate background side chat for thumbnails and copy"
          >
            New side chat
          </button>
        </div>
        )}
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
          sameThreadBusy={sameThreadBusy}
          onStartSameThreadTask={onStartSameThreadTask}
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
                <div
                  className={`stack-sm drop-slot ${dropHover === "speaker" ? "dragging" : ""}`}
                  style={{ padding: 4 }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDropHover("speaker");
                  }}
                  onDragLeave={() => setDropHover(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDropHover(null);
                    const f = e.dataTransfer.files?.[0];
                    if (f) uploadDroppedImage(f, `scratch/${project.id}_build/thumb_refs`, "speaker");
                  }}
                >
                  <div className="muted">Speaker reference (drop image)</div>
                  {speakerRefUrl ? (
                    <img
                      src={`${speakerRefUrl}&t=${Date.now()}`}
                      alt="Speaker ref"
                      style={{ width: "100%", height: 150, objectFit: "cover", borderRadius: 8, border: "1px solid var(--vs-border)" }}
                    />
                  ) : (
                    <div className="muted" style={{ padding: 20, textAlign: "center", background: "var(--vs-bg)", borderRadius: 8 }}>
                      Pause in Watch &amp; capture, or drop image here
                    </div>
                  )}
                </div>

                <div
                  className={`stack-sm drop-slot ${dropHover === "broll" ? "dragging" : ""}`}
                  style={{ padding: 4 }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDropHover("broll");
                  }}
                  onDragLeave={() => setDropHover(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDropHover(null);
                    const f = e.dataTransfer.files?.[0];
                    if (f) uploadDroppedImage(f, `scratch/${project.id}_build/thumb_refs`, "broll");
                  }}
                >
                  <div className="muted">Diagram reference (drop image)</div>
                  {brollRefUrl ? (
                    <img
                      src={`${brollRefUrl}&t=${Date.now()}`}
                      alt="Diagram ref"
                      style={{ width: "100%", height: 150, objectFit: "cover", borderRadius: 8, border: "1px solid var(--vs-border)" }}
                    />
                  ) : (
                    <div className="muted" style={{ padding: 20, textAlign: "center", background: "var(--vs-bg)", borderRadius: 8 }}>
                      Pause in Watch &amp; capture, or drop image here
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
                    disabled={sameChatLocked}
                    onClick={() => handleHydraGenSuggest("hooks")}
                    title={lockHint || `Generate 4–5 clickable thumbnail hook options${isClaudeHost() ? "" : " using HydraGen (Flash)"}`}
                  >
                    <Zap size={12} /> {forHost({ claude: "Suggest hooks", antigravity: "HydraGen hooks" })}
                  </button>
                  <button
                    className="btn btn-primary"
                    disabled={sameChatLocked}
                    onClick={handleGenerateThumb}
                    title={lockHint}
                  >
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

              <div
                className={`drop-slot ${dropHover === "thumbnail" ? "dragging" : ""}`}
                style={{ padding: 4 }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDropHover("thumbnail");
                }}
                onDragLeave={() => setDropHover(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropHover(null);
                  const f = e.dataTransfer.files?.[0];
                  if (f) uploadDroppedImage(f, "export/thumbnails", "thumbnail");
                }}
              >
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
                    No thumbnail in <span className="path-text">export/thumbnails/</span> yet — drop an image here.
                  </div>
                )}
              </div>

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
                  title={`Use ${forHost({ claude: "Haiku", antigravity: "HydraGen (Flash) worker" })} for fast title, description, hook, and caption options`}
                >
                  <input
                    type="checkbox"
                    checked={useHydraGen}
                    onChange={(e) => setUseHydraGen(e.target.checked)}
                  />
                  {forHost({ claude: "Fast (Haiku)", antigravity: "HydraGen (fast)" })}
                </label>
                <button
                  className="btn btn-sm btn-tonal"
                  disabled={sameChatLocked}
                  onClick={() => handleHydraGenSuggest("all")}
                  title={lockHint}
                >
                  <Zap size={12} /> {useHydraGen && !isClaudeHost() ? "HydraGen: Suggest & fill" : "Suggest & fill"}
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
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setCtxMenu({
                            x: e.clientX,
                            y: e.clientY,
                            header: opt.angle,
                            items: [
                              { label: "Use & fill", onClick: () => applyCopyOption(opt) },
                              { label: "Copy YouTube title", onClick: () => copyField("YouTube title", opt.title) },
                              { label: "Copy Facebook caption", onClick: () => copyField("Facebook caption", opt.fbCaption) },
                            ],
                          });
                        }}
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
              {/* Separate & Optional YouTube Shorts Flow */}
              <div className={`platform-column ${enableYouTube ? "" : "skipped"}`}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <label className="row" style={{ cursor: "pointer", fontWeight: 700 }}>
                    <input
                      type="checkbox"
                      checked={enableYouTube}
                      onChange={(e) => setEnableYouTube(e.target.checked)}
                    />
                    YouTube Shorts
                  </label>
                  {enableYouTube ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-tonal"
                      disabled={sameThreadBusy}
                      onClick={handleStageYouTube}
                      title={lockHint}
                    >
                      {ytMode === "schedule" ? "Schedule YouTube upload" : "Stage YouTube upload"}
                    </button>
                  ) : (
                    <span className="muted">Optional · Skipped</span>
                  )}
                </div>

                {enableYouTube && (
                  <>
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

                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <div className="segmented" aria-label="YouTube publish timing">
                        <button
                          type="button"
                          className={`seg-btn ${ytMode === "draft" ? "active" : ""}`}
                          onClick={() => setMeta({ ...meta, ytPublishMode: "draft" })}
                        >
                          Draft
                        </button>
                        <button
                          type="button"
                          className={`seg-btn ${ytMode === "schedule" ? "active" : ""}`}
                          onClick={() =>
                            setMeta({
                              ...meta,
                              ytPublishMode: "schedule",
                              ytScheduledAt: meta.ytScheduledAt || ytSlots[0]?.value || "",
                              scheduleTimeZone: tzName,
                            })
                          }
                        >
                          <Calendar size={11} /> Schedule
                        </button>
                      </div>

                      <div className="row">
                        {ytMode === "draft" && (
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
                        )}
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
                    </div>

                    {ytMode === "schedule" && (
                      <div className="stack-sm">
                        <div className="row">
                          <input
                            type="datetime-local"
                            className="input select-compact num"
                            aria-label="YouTube scheduled date and time"
                            value={meta.ytScheduledAt || ""}
                            onChange={(e) =>
                              setMeta({
                                ...meta,
                                ytPublishMode: "schedule",
                                ytScheduledAt: e.target.value,
                                scheduleTimeZone: tzName,
                              })
                            }
                          />
                          <span className="muted">{tzName}</span>
                        </div>
                        <div className="option-chip-row" aria-label="YouTube suggested times">
                          {ytSlots.map((slot) => (
                            <button
                              key={slot.id}
                              type="button"
                              className={`option-chip ${meta.ytScheduledAt === slot.value ? "active" : ""}`}
                              title={slot.reason}
                              onClick={() =>
                                setMeta({
                                  ...meta,
                                  ytPublishMode: "schedule",
                                  ytScheduledAt: slot.value,
                                  scheduleTimeZone: tzName,
                                })
                              }
                            >
                              {slot.label} ({slot.reason})
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Separate & Optional Facebook Reels Flow */}
              <div className={`platform-column ${enableFacebook ? "" : "skipped"}`}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <label className="row" style={{ cursor: "pointer", fontWeight: 700 }}>
                    <input
                      type="checkbox"
                      checked={enableFacebook}
                      onChange={(e) => setEnableFacebook(e.target.checked)}
                    />
                    Facebook Reels
                  </label>
                  {enableFacebook ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-tonal"
                      disabled={sameThreadBusy}
                      onClick={handleStageFacebook}
                      title={lockHint}
                    >
                      {fbMode === "schedule" ? "Schedule Facebook Reels" : "Stage Facebook Reels"}
                    </button>
                  ) : (
                    <span className="muted">Optional · Skipped</span>
                  )}
                </div>

                {enableFacebook && (
                  <>
                    <div className="field-group" style={{ flex: 1 }}>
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
                        rows={6}
                        style={{ flex: 1, minHeight: 132 }}
                        placeholder="Engaging Reels hook + #hashtags"
                        value={meta.fbCaption}
                        onChange={(e) => setMeta({ ...meta, fbCaption: e.target.value })}
                      />
                    </div>

                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <div className="segmented" aria-label="Facebook publish timing">
                        <button
                          type="button"
                          className={`seg-btn ${fbMode === "draft" ? "active" : ""}`}
                          onClick={() => setMeta({ ...meta, fbPublishMode: "draft" })}
                        >
                          Draft / Now
                        </button>
                        <button
                          type="button"
                          className={`seg-btn ${fbMode === "schedule" ? "active" : ""}`}
                          onClick={() =>
                            setMeta({
                              ...meta,
                              fbPublishMode: "schedule",
                              fbScheduledAt: meta.fbScheduledAt || fbSlots[0]?.value || "",
                              scheduleTimeZone: tzName,
                            })
                          }
                        >
                          <Calendar size={11} /> Schedule
                        </button>
                      </div>
                      {fbMode === "schedule" && <span className="muted">{tzName}</span>}
                    </div>

                    {fbMode === "schedule" && (
                      <div className="stack-sm">
                        <input
                          type="datetime-local"
                          className="input select-compact num"
                          aria-label="Facebook scheduled date and time"
                          value={meta.fbScheduledAt || ""}
                          onChange={(e) =>
                            setMeta({
                              ...meta,
                              fbPublishMode: "schedule",
                              fbScheduledAt: e.target.value,
                              scheduleTimeZone: tzName,
                            })
                          }
                        />
                        <div className="option-chip-row" aria-label="Facebook suggested times">
                          {fbSlots.map((slot) => (
                            <button
                              key={slot.id}
                              type="button"
                              className={`option-chip ${meta.fbScheduledAt === slot.value ? "active" : ""}`}
                              title={slot.reason}
                              onClick={() =>
                                setMeta({
                                  ...meta,
                                  fbPublishMode: "schedule",
                                  fbScheduledAt: slot.value,
                                  scheduleTimeZone: tzName,
                                })
                              }
                            >
                              {slot.label} ({slot.reason})
                            </button>
                          ))}
                          {meta.ytScheduledAt && (
                            <>
                              <button
                                type="button"
                                className={`option-chip ${meta.fbScheduledAt === meta.ytScheduledAt ? "active" : ""}`}
                                onClick={() =>
                                  setMeta({
                                    ...meta,
                                    fbPublishMode: "schedule",
                                    fbScheduledAt: meta.ytScheduledAt,
                                    scheduleTimeZone: tzName,
                                  })
                                }
                              >
                                Match YT
                              </button>
                              <button
                                type="button"
                                className={`option-chip ${meta.fbScheduledAt === offsetLocalDateTime(meta.ytScheduledAt, 1) ? "active" : ""}`}
                                onClick={() =>
                                  setMeta({
                                    ...meta,
                                    fbPublishMode: "schedule",
                                    fbScheduledAt: offsetLocalDateTime(meta.ytScheduledAt!, 1),
                                    scheduleTimeZone: tzName,
                                  })
                                }
                              >
                                YT +1h
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="section-footer">
              <span className="muted">
                {enableYouTube && enableFacebook
                  ? "Active: YouTube Shorts, Facebook Reels"
                  : enableYouTube
                    ? "Active: YouTube Shorts only"
                    : enableFacebook
                      ? "Active: Facebook Reels only"
                      : "No platform selected"}
              </span>
              <div className="row">
                <button className="btn btn-sm" onClick={() => onSavePublishMeta(meta)}>
                  <Save size={12} /> Save draft
                </button>
                {enableYouTube && enableFacebook ? (
                  <button
                    className="btn btn-primary"
                    disabled={sameThreadBusy}
                    onClick={handleStageBoth}
                    title={lockHint}
                  >
                    {ytMode === "schedule" || fbMode === "schedule" ? "Schedule / stage both" : "Stage both"}
                  </button>
                ) : enableYouTube ? (
                  <button
                    className="btn btn-primary"
                    disabled={sameThreadBusy}
                    onClick={handleStageYouTube}
                    title={lockHint}
                  >
                    {ytMode === "schedule" ? "Schedule YouTube upload" : "Stage YouTube upload"}
                  </button>
                ) : enableFacebook ? (
                  <button
                    className="btn btn-primary"
                    disabled={sameThreadBusy}
                    onClick={handleStageFacebook}
                    title={lockHint}
                  >
                    {fbMode === "schedule" ? "Schedule Facebook Reels" : "Stage Facebook Reels"}
                  </button>
                ) : null}
              </div>
            </div>
          </section>
        </>
      )}
      <ContextMenu menu={ctxMenu} onClose={() => setCtxMenu(null)} />
    </div>
  );
};
