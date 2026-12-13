import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Camera,
  Check,
  Columns,
  Eye,
  MousePointer2,
  Paperclip,
  Pause,
  Play,
  Repeat,
  Send,
  SkipBack,
  SkipForward,
  Trash2,
  X,
} from "lucide-react";
import type { App } from "@modelcontextprotocol/ext-apps/react";
import type {
  AnnotationScope,
  AnnotationTag,
  ExecutionMode,
  ModelProfile,
  ProjectRecord,
  ProjectTimeline,
  SkillEntry,
  SpatialOverlay,
  TimelineCaption,
} from "../types";
import {
  ANNOTATION_TAGS,
  attachStudioContextPill,
  buildAgentBrief,
  dispatchToAgent,
  fmtShortTime,
  fmtTimecode,
  mapEditToRawClient,
  mediaUrl,
} from "../utils";
import { ContextMenu, type ContextMenuState } from "./ContextMenu";

interface WaveformResponse {
  durationSec: number;
  buckets: number;
  peaks: number[];
  silences: Array<{ s: number; e: number }>;
}

interface WatchTabProps {
  app: App | null;
  workspaceRoot: string;
  mediaBaseUrl: string;
  mediaToken: string;
  project: ProjectRecord;
  activeVideoPath?: string;
  compareVideoPath?: string;
  requestedSeekSec?: number;
  skills: SkillEntry[];
  executionMode: ExecutionMode;
  modelProfile: ModelProfile;
  onSelectVideo: (videoPath: string, comparePath?: string) => void;
  onSaveAnnotation: (payload: {
    videoPath: string;
    scope?: AnnotationScope;
    timeSec?: number;
    endSec?: number;
    tag: AnnotationTag;
    note: string;
    spatial?: SpatialOverlay;
  }) => Promise<void>;
  onToggleResolved: (annId: string) => Promise<void>;
  onDeleteAnnotation: (annId: string) => Promise<void>;
  onSaveCaptionEdit: (
    cap: TimelineCaption,
    newText: string,
    newHl: string,
    videoPath?: string,
  ) => Promise<void>;
  onCaptureFrame: (role: "speaker" | "broll", timeSec: number, videoPath: string) => Promise<void>;
  onGoToIngest?: () => void;
  onInspectRangeInQc?: (videoPath: string, startSec: number, endSec: number) => void;
  onCurrentTimeUpdate: (sec: number) => void;
  onNotice: (msg: string) => void;
}

type MouseDrawMode = "smart" | "arrow" | "scrub";

export const WatchTab: React.FC<WatchTabProps> = ({
  app,
  workspaceRoot,
  mediaBaseUrl,
  mediaToken,
  project,
  activeVideoPath,
  compareVideoPath,
  requestedSeekSec,
  skills,
  executionMode,
  modelProfile,
  onSelectVideo,
  onSaveAnnotation,
  onToggleResolved,
  onDeleteAnnotation,
  onSaveCaptionEdit,
  onCaptureFrame,
  onGoToIngest,
  onInspectRangeInQc,
  onCurrentTimeUpdate,
  onNotice,
}) => {
  const videoARef = useRef<HTMLVideoElement | null>(null);
  const videoBRef = useRef<HTMLVideoElement | null>(null);
  const guidesRef = useRef<HTMLDivElement | null>(null);
  const grabRef = useRef<HTMLDivElement | null>(null);
  const inlineInputRef = useRef<HTMLInputElement | null>(null);

  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [aspectLandscape, setAspectLandscape] = useState(false);

  const [splitCompare, setSplitCompare] = useState(false);
  const [splitPct, setSplitPct] = useState(50);
  const [guidesOpen, setGuidesOpen] = useState(false);
  const [grabOpen, setGrabOpen] = useState(false);

  const [safeZones, setSafeZones] = useState<Record<string, boolean>>({
    shorts: false,
    igCover: false,
    opt1Pill: false,
    opt2Split: false,
    opt4Hair: false,
  });

  // Mouse annotation is READY by default in Watch! Click = Pin, Drag = Focus Box
  const [drawMode, setDrawMode] = useState<MouseDrawMode>("smart");
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(null);
  const [draftSpatial, setDraftSpatial] = useState<SpatialOverlay | undefined>(undefined);
  const [floatingOpen, setFloatingOpen] = useState(false);
  const [tag, setTag] = useState<AnnotationTag>("diagram");
  const [note, setNote] = useState("");
  const [inSec, setInSec] = useState<number | undefined>(undefined);
  const [outSec, setOutSec] = useState<number | undefined>(undefined);
  const [loopRange, setLoopRange] = useState(false);
  const [timelineDragStartX, setTimelineDragStartX] = useState<number | null>(null);
  const [timelineDragStartSec, setTimelineDragStartSec] = useState<number | null>(null);
  const [timelineDragged, setTimelineDragged] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [scopeAllVideos, setScopeAllVideos] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [overallNote, setOverallNote] = useState("");
  const [overallTag, setOverallTag] = useState<AnnotationTag>("general");
  const [noteScopeFilter, setNoteScopeFilter] = useState<"all" | "overall" | "precise">("all");
  const [savingOverall, setSavingOverall] = useState(false);

  const [timeline, setTimeline] = useState<ProjectTimeline | null>(null);
  const [waveform, setWaveform] = useState<WaveformResponse | null>(null);
  const [editingCap, setEditingCap] = useState<TimelineCaption | null>(null);
  const [capText, setCapText] = useState("");
  const [capHl, setCapHl] = useState("");

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (guidesRef.current && !guidesRef.current.contains(e.target as Node)) setGuidesOpen(false);
      if (grabRef.current && !grabRef.current.contains(e.target as Node)) setGrabOpen(false);
    };
    window.addEventListener("mousedown", onOutside);
    return () => window.removeEventListener("mousedown", onOutside);
  }, []);

  useEffect(() => {
    if (floatingOpen) {
      window.setTimeout(() => inlineInputRef.current?.focus(), 30);
    }
  }, [floatingOpen]);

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

  const currentVideo =
    activeVideoPath && allVideos.includes(activeVideoPath) ? activeVideoPath : allVideos[0] || "";
  const compareVideo = compareVideoPath || allVideos.find((v) => v !== currentVideo) || currentVideo;
  const srcA = mediaUrl(mediaBaseUrl, mediaToken, currentVideo);
  const srcB = mediaUrl(mediaBaseUrl, mediaToken, compareVideo);

  useEffect(() => {
    setAspectLandscape(false);
    setInSec(undefined);
    setOutSec(undefined);
    setLoopRange(false);
    setFloatingOpen(false);
    setDraftSpatial(undefined);
    setEditingCap(null);
  }, [currentVideo]);

  useEffect(() => {
    if (!app) return;
    let cancelled = false;
    app
      .callServerTool({ name: "app_get_timeline_data", arguments: { projectId: project.id } })
      .then((res) => {
        if (cancelled || res.isError) return;
        const sc = res.structuredContent as { timeline?: ProjectTimeline } | undefined;
        if (sc?.timeline) setTimeline(sc.timeline);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [app, project.id, project.offsetsPath, project.rendererHtmlPath]);

  useEffect(() => {
    if (!mediaBaseUrl || !currentVideo) {
      setWaveform(null);
      return;
    }
    let cancelled = false;
    fetch(
      `${mediaBaseUrl}/api/waveform?path=${encodeURIComponent(currentVideo)}&buckets=260&token=${encodeURIComponent(mediaToken)}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((d: WaveformResponse | null) => {
        if (!cancelled && d && Array.isArray(d.peaks)) setWaveform(d);
      })
      .catch(() => {
        if (!cancelled) setWaveform(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mediaBaseUrl, mediaToken, currentVideo]);

  useEffect(() => {
    if (typeof requestedSeekSec === "number" && videoARef.current) {
      videoARef.current.currentTime = requestedSeekSec;
      if (videoBRef.current) videoBRef.current.currentTime = requestedSeekSec;
      setCurrentTime(requestedSeekSec);
    }
  }, [requestedSeekSec]);

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(duration || timeline?.totalSec || 99999, sec));
    if (videoARef.current) videoARef.current.currentTime = clamped;
    if (videoBRef.current && splitCompare) videoBRef.current.currentTime = clamped;
    setCurrentTime(clamped);
    onCurrentTimeUpdate(clamped);
  };

  const pauseAll = () => {
    videoARef.current?.pause();
    videoBRef.current?.pause();
    setPlaying(false);
  };

  const togglePlay = () => {
    const va = videoARef.current;
    if (!va) return;
    if (va.paused) {
      setFloatingOpen(false);
      va.playbackRate = speed;
      va.play().catch(() => {});
      if (splitCompare && videoBRef.current) {
        videoBRef.current.currentTime = va.currentTime;
        videoBRef.current.playbackRate = speed;
        videoBRef.current.play().catch(() => {});
      }
      setPlaying(true);
    } else {
      pauseAll();
    }
  };

  const stepFrame = (deltaFrames: number) => {
    const va = videoARef.current;
    if (!va) return;
    pauseAll();
    seekTo(va.currentTime + deltaFrames / 30);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
      ) {
        return;
      }
      if (e.code === "Space" || e.key.toLowerCase() === "k") {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === "j") {
        e.preventDefault();
        setSpeed(0.5);
        if (videoARef.current) videoARef.current.playbackRate = 0.5;
        if (videoBRef.current) videoBRef.current.playbackRate = 0.5;
      } else if (e.key.toLowerCase() === "l") {
        e.preventDefault();
        const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
        setSpeed(next);
        if (videoARef.current) videoARef.current.playbackRate = next;
        if (videoBRef.current) videoBRef.current.playbackRate = next;
      } else if (e.key === ",") {
        e.preventDefault();
        stepFrame(-1);
      } else if (e.key === ".") {
        e.preventDefault();
        stepFrame(1);
      } else if (e.key.toLowerCase() === "i") {
        e.preventDefault();
        setInSec(Number((videoARef.current?.currentTime ?? currentTime).toFixed(2)));
      } else if (e.key.toLowerCase() === "o") {
        e.preventDefault();
        setOutSec(Number((videoARef.current?.currentTime ?? currentTime).toFixed(2)));
      } else if (e.key === "Escape" && floatingOpen) {
        setFloatingOpen(false);
        setDraftSpatial(undefined);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const toSpatialPx = (normX: number, normY: number) => {
    const refW = aspectLandscape ? 1920 : 1080;
    const refH = aspectLandscape ? 1080 : 1920;
    return { x: Math.round(normX * refW), y: Math.round(normY * refH) };
  };

  const getRelPoint = (ev: React.MouseEvent<HTMLDivElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handleDrawDown = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (ev.button !== 0) return;
    if (drawMode === "scrub") {
      togglePlay();
      return;
    }
    if (playing) pauseAll();
    const pt = getRelPoint(ev);
    setDragOrigin(pt);
    setFloatingOpen(false);
    if (drawMode === "smart") {
      const px = toSpatialPx(pt.x, pt.y);
      setDraftSpatial({ kind: "pin", x: Number(pt.x.toFixed(4)), y: Number(pt.y.toFixed(4)), px });
    }
  };

  const handleDrawMove = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (!dragOrigin || drawMode === "scrub") return;
    const pt = getRelPoint(ev);
    const dx = Math.abs(pt.x - dragOrigin.x);
    const dy = Math.abs(pt.y - dragOrigin.y);
    if (dx < 0.015 && dy < 0.015) return;

    if (drawMode === "smart") {
      const x = Math.min(dragOrigin.x, pt.x);
      const y = Math.min(dragOrigin.y, pt.y);
      const w = Math.abs(pt.x - dragOrigin.x);
      const h = Math.abs(pt.y - dragOrigin.y);
      const p1 = toSpatialPx(x, y);
      const p2 = toSpatialPx(w, h);
      setDraftSpatial({
        kind: "box",
        x: Number(x.toFixed(4)),
        y: Number(y.toFixed(4)),
        w: Number(w.toFixed(4)),
        h: Number(h.toFixed(4)),
        px: { x: p1.x, y: p1.y, w: p2.x, h: p2.y },
      });
    } else if (drawMode === "arrow") {
      const p1 = toSpatialPx(dragOrigin.x, dragOrigin.y);
      const p2 = toSpatialPx(pt.x, pt.y);
      setDraftSpatial({
        kind: "arrow",
        x: Number(dragOrigin.x.toFixed(4)),
        y: Number(dragOrigin.y.toFixed(4)),
        x2: Number(pt.x.toFixed(4)),
        y2: Number(pt.y.toFixed(4)),
        px: { x: p1.x, y: p1.y, x2: p2.x, y2: p2.y },
      });
    }
  };

  const handleDrawUp = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (!dragOrigin || drawMode === "scrub") return;
    const pt = getRelPoint(ev);
    const dx = Math.abs(pt.x - dragOrigin.x);
    const dy = Math.abs(pt.y - dragOrigin.y);
    if (drawMode === "arrow" && dx < 0.015 && dy < 0.015) {
      const px = toSpatialPx(pt.x, pt.y);
      setDraftSpatial({ kind: "pin", x: Number(pt.x.toFixed(4)), y: Number(pt.y.toFixed(4)), px });
    }
    setDragOrigin(null);
    setFloatingOpen(true);
  };

  const rawTimeMapped = useMemo(() => {
    if (!timeline?.segments.length) return undefined;
    return mapEditToRawClient(currentTime, timeline.segments);
  }, [currentTime, timeline]);

  const currentVideoAnnotations = useMemo(
    () => project.annotations.filter((a) => a.videoPath === currentVideo),
    [project.annotations, currentVideo],
  );
  const otherVideosOpenCount = useMemo(
    () => project.annotations.filter((a) => !a.resolved && a.videoPath !== currentVideo).length,
    [project.annotations, currentVideo],
  );
  const openAnnotations = useMemo(
    () => currentVideoAnnotations.filter((a) => !a.resolved),
    [currentVideoAnnotations],
  );
  const currentVideoCaptionEdits = useMemo(
    () => project.captionEdits.filter((c) => !c.videoPath || c.videoPath === currentVideo),
    [project.captionEdits, currentVideo],
  );
  const browsableAnnotations = useMemo(() => {
    const source = scopeAllVideos ? project.annotations : currentVideoAnnotations;
    return source.filter((a) => (showResolved ? true : !a.resolved));
  }, [scopeAllVideos, project.annotations, currentVideoAnnotations, showResolved]);
  const overallCount = useMemo(
    () => browsableAnnotations.filter((a) => a.scope === "overall").length,
    [browsableAnnotations],
  );
  const preciseCount = useMemo(
    () => browsableAnnotations.filter((a) => a.scope !== "overall").length,
    [browsableAnnotations],
  );
  const filteredAnnotations = useMemo(
    () =>
      noteScopeFilter === "all"
        ? browsableAnnotations
        : browsableAnnotations.filter((a) =>
            noteScopeFilter === "overall" ? a.scope === "overall" : a.scope !== "overall",
          ),
    [browsableAnnotations, noteScopeFilter],
  );
  const visibleOverlays = useMemo(
    () =>
      openAnnotations.filter(
        (a) =>
          a.scope !== "overall" &&
          a.spatial &&
          Math.abs(a.timeSec - currentTime) <= 0.9,
      ),
    [openAnnotations, currentTime],
  );

  const handleCreateAnnotation = async () => {
    if (!currentVideo || !note.trim()) return;
    const t = inSec ?? currentTime;
    const end = outSec !== undefined && outSec > t ? outSec : undefined;
    await onSaveAnnotation({
      videoPath: currentVideo,
      scope: "precise",
      timeSec: t,
      endSec: end,
      tag,
      note: note.trim(),
      spatial: draftSpatial,
    });
    setNote("");
    setInSec(undefined);
    setOutSec(undefined);
    setDraftSpatial(undefined);
    setFloatingOpen(false);
    onNotice("Saved video mark.");
  };

  const handleCreateOverallNote = async () => {
    const trimmed = overallNote.trim();
    if (!trimmed || savingOverall) return;
    setSavingOverall(true);
    try {
      await onSaveAnnotation({
        videoPath: currentVideo || project.id,
        scope: "overall",
        timeSec: 0,
        tag: overallTag,
        note: trimmed,
      });
      setOverallNote("");
      onNotice("Saved overall video note.");
    } finally {
      setSavingOverall(false);
    }
  };

  const formatAnnotationSummary = () => {
    const overallLines = openAnnotations
      .filter((a) => a.scope === "overall")
      .map((a) => `- [OVERALL · ${a.tag}] | ${a.videoPath}: ${a.note}`);
    const preciseLines = openAnnotations
      .filter((a) => a.scope !== "overall")
      .map((a) => {
        const rng = a.endSec ? `${fmtTimecode(a.timeSec)}->${fmtTimecode(a.endSec)}` : fmtTimecode(a.timeSec);
        const rawNote = a.rawTimeSec !== undefined ? ` (raw ${fmtTimecode(a.rawTimeSec)})` : "";
        const sp = a.spatial
          ? ` [${a.spatial.kind} @ ${a.spatial.px.x},${a.spatial.px.y}${
              a.spatial.px.w ? ` ${a.spatial.px.w}x${a.spatial.px.h}` : ""
            }]`
          : "";
        return `- [${a.tag}] ${rng}${rawNote} | ${a.videoPath}${sp}: ${a.note}`;
      });
    const capLines = currentVideoCaptionEdits.map(
      (c) => `- [caption #${c.index} ${fmtTimecode(c.editStart)}]: "${c.originalText}" -> "${c.newText}" (hl: "${c.newHl || ""}")`,
    );
    const blocks: string[] = [];
    if (currentVideo) {
      blocks.push(`Target video: ${currentVideo} (ONLY edit this video — do not touch other project videos)`);
    }
    if (overallLines.length) blocks.push("Overall video notes:\n" + overallLines.join("\n"));
    if (preciseLines.length) blocks.push("Precise timestamp & spatial notes:\n" + preciseLines.join("\n"));
    if (capLines.length) blocks.push("Caption edits:\n" + capLines.join("\n"));
    return blocks.join("\n\n");
  };

  const hasValidRange = inSec !== undefined && outSec !== undefined && outSec > inSec + 0.05;
  const applyPresetDuration = (secLen: number) => {
    const start = Number((inSec ?? currentTime).toFixed(2));
    const maxT = duration || timeline?.totalSec || start + secLen;
    const end = Number(Math.min(maxT, start + secLen).toFixed(2));
    setInSec(start);
    setOutSec(end);
  };

  // Position floating comment card right next to the user's drawing without overflowing the stage
  const anchorLeftPct = draftSpatial
    ? Math.max(4, Math.min(48, (draftSpatial.x + (draftSpatial.w ?? 0) * 0.5) * 100 - 15))
    : 12;
  const anchorTopPct = draftSpatial
    ? Math.max(6, Math.min(54, ((draftSpatial.y + (draftSpatial.h ?? 0)) * 100) + 4))
    : 22;

  const totalDur = duration || timeline?.totalSec || 1;
  const activeGuidesCount = Object.values(safeZones).filter(Boolean).length;

  return (
    <div className="stack-lg">
      <div className="surface-block stack-md">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <select
            className="select select-compact"
            style={{ flex: 1, minWidth: 160 }}
            value={currentVideo}
            onChange={(e) => onSelectVideo(e.target.value, splitCompare ? compareVideo : "")}
            aria-label="Video source"
          >
            {allVideos.length === 0 ? (
              <option value="">No videos in project</option>
            ) : (
              <>
                {project.masterVideos.length > 0 && (
                  <optgroup label="Masters">
                    {project.masterVideos.map((v) => (
                      <option key={v} value={v}>
                        {v}
                        {project.finalizedFootagePath === v ? " (Finalized)" : ""}
                      </option>
                    ))}
                  </optgroup>
                )}
                {project.previewVideos.length > 0 && (
                  <optgroup label="Storyboard previews">
                    {project.previewVideos.map((v) => (
                      <option key={v} value={v}>
                        {v}
                        {project.finalizedFootagePath === v ? " (Finalized)" : ""}
                      </option>
                    ))}
                  </optgroup>
                )}
                {project.colorSyncFiles.length > 0 && (
                  <optgroup label="ColorSync">
                    {project.colorSyncFiles.map((v) => (
                      <option key={v} value={v}>
                        {v}
                        {project.finalizedFootagePath === v ? " (Finalized)" : ""}
                      </option>
                    ))}
                  </optgroup>
                )}
                {project.rawFiles.length > 0 && (
                  <optgroup label="Raw footage">
                    {project.rawFiles.map((v) => (
                      <option key={v} value={v}>
                        {v}
                        {project.finalizedFootagePath === v ? " (Finalized)" : ""}
                      </option>
                    ))}
                  </optgroup>
                )}
              </>
            )}
          </select>

          <div className="row" style={{ gap: 6 }}>
            <div className="segmented" aria-label="Canvas mouse mode">
              <button
                className={`seg-btn ${drawMode === "smart" ? "active" : ""}`}
                onClick={() => setDrawMode("smart")}
                title="Click to pin, drag to box directly on video"
              >
                <MousePointer2 size={12} /> Draw pin/box
              </button>
              <button
                className={`seg-btn ${drawMode === "arrow" ? "active" : ""}`}
                onClick={() => setDrawMode("arrow")}
                title="Drag to point an arrow"
              >
                Arrow
              </button>
              <button
                className={`seg-btn ${drawMode === "scrub" ? "active" : ""}`}
                onClick={() => {
                  setDrawMode("scrub");
                  setFloatingOpen(false);
                }}
                title="Click video to play/pause without drawing"
              >
                Play
              </button>
            </div>

            <button
              className={`btn btn-sm ${splitCompare ? "btn-primary" : ""}`}
              disabled={allVideos.length < 2}
              onClick={() => {
                const next = !splitCompare;
                setSplitCompare(next);
                if (!next && currentVideo) onSelectVideo(currentVideo, "");
              }}
              title="Toggle split A/B video comparison"
            >
              <Columns size={13} /> Compare
            </button>

            <div className="segmented">
              <button
                className={`seg-btn ${!aspectLandscape ? "active" : ""}`}
                onClick={() => setAspectLandscape(false)}
              >
                9:16
              </button>
              <button
                className={`seg-btn ${aspectLandscape ? "active" : ""}`}
                onClick={() => setAspectLandscape(true)}
              >
                16:9
              </button>
            </div>

            <div className="popover-anchor" ref={guidesRef}>
              <button
                className={`btn btn-sm ${activeGuidesCount > 0 ? "btn-primary" : ""}`}
                onClick={() => setGuidesOpen((v) => !v)}
              >
                <Eye size={13} /> Guides{activeGuidesCount ? ` (${activeGuidesCount})` : ""}
              </button>
              {guidesOpen && (
                <div className="popover-menu stack-sm" style={{ minWidth: 230 }}>
                  {(
                    [
                      ["shorts", "Shorts & Reels UI zone"],
                      ["igCover", "Instagram 3:4 & 4:5 crops"],
                      ["opt1Pill", "Opt 1 caption pill (y=1618)"],
                      ["opt2Split", "Opt 2 split line (y=870)"],
                      ["opt4Hair", "Opt 4 wall hair line (y=325)"],
                    ] as const
                  ).map(([k, lbl]) => (
                    <label key={k} className="row" style={{ cursor: "pointer", padding: "3px 0" }}>
                      <input
                        type="checkbox"
                        checked={safeZones[k]}
                        onChange={() => setSafeZones((p) => ({ ...p, [k]: !p[k] }))}
                      />
                      <span>{lbl}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {splitCompare && (
          <div className="row">
            <select
              className="select select-compact"
              value={compareVideo}
              onChange={(e) => onSelectVideo(currentVideo, e.target.value)}
              aria-label="Compare video B"
            >
              {allVideos.map((v) => (
                <option key={v} value={v}>
                  Compare: {v}
                </option>
              ))}
            </select>
            <input
              type="range"
              min={0}
              max={100}
              value={splitPct}
              onChange={(e) => setSplitPct(Number(e.target.value))}
              style={{ flex: 1 }}
            />
            <span className="num muted">{splitPct}%</span>
          </div>
        )}

        <div className={`player-stage ${srcA ? "" : "empty"}`}>
          <div className={`player-frame-wrap ${aspectLandscape ? "landscape" : ""}`}>
            {srcA ? (
              <>
                <video
                  ref={videoARef}
                  className="player-video"
                  src={srcA}
                  preload="metadata"
                  onLoadedMetadata={(e) => {
                    const vid = e.currentTarget;
                    setDuration(vid.duration || 0);
                    setAspectLandscape(vid.videoWidth > vid.videoHeight);
                  }}
                  onTimeUpdate={(e) => {
                    const t = e.currentTarget.currentTime;
                    if (loopRange && hasValidRange && inSec !== undefined && outSec !== undefined && t >= outSec) {
                      e.currentTarget.currentTime = inSec;
                      if (videoBRef.current && splitCompare) videoBRef.current.currentTime = inSec;
                      setCurrentTime(inSec);
                      onCurrentTimeUpdate(inSec);
                      return;
                    }
                    setCurrentTime(t);
                    onCurrentTimeUpdate(t);
                  }}
                  onEnded={() => setPlaying(false)}
                />

                {splitCompare && srcB && (
                  <video
                    ref={videoBRef}
                    className="player-video"
                    src={srcB}
                    muted
                    preload="metadata"
                    style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
                  />
                )}

                {splitCompare && (
                  <div
                    style={{
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      left: `${splitPct}%`,
                      width: 2,
                      background: "var(--vs-accent-fill)",
                      pointerEvents: "none",
                    }}
                  />
                )}
              </>
            ) : (
              <div className="stack-sm" style={{ padding: 28, alignItems: "center", textAlign: "center" }}>
                <div className="body-muted">Upload or select a video in Ingest to start watching.</div>
                {onGoToIngest && (
                  <button className="btn btn-sm btn-primary" onClick={onGoToIngest}>
                    Go to Ingest
                  </button>
                )}
              </div>
            )}

            {!aspectLandscape && (
              <svg className="overlay-svg" viewBox="0 0 1080 1920" preserveAspectRatio="none">
                {safeZones.shorts && (
                  <g>
                    <rect x="890" y="920" width="160" height="720" rx="18" fill="rgba(239,68,68,0.16)" stroke="#ef4444" strokeDasharray="10 8" strokeWidth="3" />
                    <rect x="30" y="1660" width="840" height="230" rx="18" fill="rgba(239,68,68,0.16)" stroke="#ef4444" strokeDasharray="10 8" strokeWidth="3" />
                  </g>
                )}
                {safeZones.igCover && (
                  <g>
                    <rect x="0" y="240" width="1080" height="1440" fill="none" stroke="#38bdf8" strokeDasharray="12 8" strokeWidth="4" />
                    <rect x="0" y="285" width="1080" height="1350" fill="none" stroke="#f59e0b" strokeDasharray="8 8" strokeWidth="3" />
                  </g>
                )}
                {safeZones.opt1Pill && (
                  <rect x="82" y="1618" width="916" height="102" rx="18" fill="rgba(16,185,129,0.16)" stroke="#10b981" strokeWidth="4" />
                )}
                {safeZones.opt2Split && (
                  <line x1="0" y1="870" x2="1080" y2="870" stroke="#34d399" strokeWidth="4" strokeDasharray="14 8" />
                )}
                {safeZones.opt4Hair && (
                  <line x1="0" y1="325" x2="1080" y2="325" stroke="#a855f7" strokeWidth="4" strokeDasharray="10 8" />
                )}
              </svg>
            )}

            <svg className="overlay-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
              {[...visibleOverlays.map((a) => a.spatial!), ...(draftSpatial ? [draftSpatial] : [])].map(
                (sp, i) => {
                  if (sp.kind === "pin") {
                    return (
                      <circle
                        key={i}
                        cx={sp.x * 100}
                        cy={sp.y * 100}
                        r="2.4"
                        fill="var(--vs-accent-fill)"
                        stroke="#ffffff"
                        strokeWidth="0.6"
                      />
                    );
                  }
                  if (sp.kind === "box" && sp.w && sp.h) {
                    return (
                      <rect
                        key={i}
                        x={sp.x * 100}
                        y={sp.y * 100}
                        width={sp.w * 100}
                        height={sp.h * 100}
                        fill="var(--vs-accent-soft)"
                        stroke="var(--vs-accent-fill)"
                        strokeWidth="0.7"
                      />
                    );
                  }
                  if (sp.kind === "arrow" && sp.x2 !== undefined && sp.y2 !== undefined) {
                    return (
                      <line
                        key={i}
                        x1={sp.x * 100}
                        y1={sp.y * 100}
                        x2={sp.x2 * 100}
                        y2={sp.y2 * 100}
                        stroke="var(--vs-accent-fill)"
                        strokeWidth="0.9"
                      />
                    );
                  }
                  return null;
                },
              )}
            </svg>

            {srcA && (
              <div
                className="draw-canvas-layer"
                style={{ cursor: drawMode === "scrub" ? "pointer" : "crosshair" }}
                onMouseDown={handleDrawDown}
                onMouseMove={handleDrawMove}
                onMouseUp={handleDrawUp}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setCtxMenu({
                    x: e.clientX,
                    y: e.clientY,
                    header: `Frame · ${fmtTimecode(currentTime)}`,
                    items: [
                      { label: playing ? "Pause" : "Play", onClick: togglePlay },
                      {
                        label: "Add note at current frame",
                        onClick: () => {
                          pauseAll();
                          setFloatingOpen(true);
                        },
                      },
                      {
                        label: "Set In point",
                        onClick: () => setInSec(Number(currentTime.toFixed(2))),
                      },
                      {
                        label: "Set Out point",
                        onClick: () => setOutSec(Number(currentTime.toFixed(2))),
                      },
                      {
                        label: "Save speaker ref here",
                        separatorBefore: true,
                        onClick: () => onCaptureFrame("speaker", currentTime, currentVideo),
                      },
                      {
                        label: "Save diagram ref here",
                        onClick: () => onCaptureFrame("broll", currentTime, currentVideo),
                      },
                    ],
                  });
                }}
              />
            )}
          </div>

          {/* Floating Inline Comment Popover — appears right where you drew! */}
          {floatingOpen && (
            <div
              className="floating-comment-card stack-sm"
              style={{
                left: `${anchorLeftPct}%`,
                top: `${anchorTopPct}%`,
              }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span className="num status-text accent">
                  {fmtTimecode(inSec ?? currentTime)}
                  {outSec !== undefined ? ` → ${fmtTimecode(outSec)}` : ""}
                </span>
                <div className="row" style={{ gap: 4 }}>
                  <button
                    className="btn btn-sm btn-ghost"
                    style={{ padding: "2px 6px" }}
                    onClick={() => applyPresetDuration(3)}
                    title="Extend mark to +3s duration"
                  >
                    +3s
                  </button>
                  <button
                    className="btn btn-sm btn-ghost"
                    style={{ padding: "2px 6px" }}
                    onClick={() => applyPresetDuration(5)}
                    title="Extend mark to +5s duration"
                  >
                    +5s
                  </button>
                  {(inSec !== undefined || outSec !== undefined) && (
                    <button
                      className="btn btn-sm btn-ghost"
                      style={{ padding: "2px 5px" }}
                      onClick={() => {
                        setInSec(undefined);
                        setOutSec(undefined);
                        setLoopRange(false);
                      }}
                      title="Clear range"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    className="btn btn-sm btn-ghost"
                    style={{ padding: "2px 5px" }}
                    onClick={() => {
                      setFloatingOpen(false);
                      setDraftSpatial(undefined);
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              <div className="row" style={{ justifyContent: "space-between" }}>
                <select
                  className="select select-compact"
                  value={tag}
                  onChange={(e) => setTag(e.target.value as AnnotationTag)}
                  aria-label="Edit category"
                >
                  {ANNOTATION_TAGS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
                {draftSpatial && (
                  <span className="num muted">
                    {draftSpatial.kind} ({draftSpatial.px.x},{draftSpatial.px.y})
                  </span>
                )}
              </div>

              <input
                ref={inlineInputRef}
                className="input"
                placeholder="Write edit comment & press Enter..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleCreateAnnotation();
                  } else if (e.key === "Escape") {
                    setFloatingOpen(false);
                    setDraftSpatial(undefined);
                  }
                }}
              />

              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button
                  className="btn btn-sm btn-primary"
                  disabled={!note.trim() || !currentVideo}
                  onClick={handleCreateAnnotation}
                >
                  Add mark
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Transport Bar */}
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div className="row" style={{ gap: 5 }}>
            <button className="btn btn-sm" disabled={!srcA} onClick={() => stepFrame(-1)} title="Previous frame (,)">
              <SkipBack size={13} />
            </button>
            <button className="btn btn-sm btn-primary" disabled={!srcA} onClick={togglePlay} title="Play/Pause (Space / K)">
              {playing ? <Pause size={13} /> : <Play size={13} style={{ marginLeft: 1 }} />}
            </button>
            <button className="btn btn-sm" disabled={!srcA} onClick={() => stepFrame(1)} title="Next frame (.)">
              <SkipForward size={13} />
            </button>
            <button
              className="btn btn-sm num"
              disabled={!srcA}
              onClick={() => {
                const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : speed === 2 ? 0.5 : 1;
                setSpeed(next);
                if (videoARef.current) videoARef.current.playbackRate = next;
                if (videoBRef.current) videoBRef.current.playbackRate = next;
              }}
            >
              {speed}x
            </button>
            <button
              className="btn btn-sm"
              disabled={!srcA}
              onClick={() => setInSec(Number(currentTime.toFixed(2)))}
              title="Set in point [I]"
            >
              In{inSec !== undefined ? ` ${fmtShortTime(inSec)}` : ""}
            </button>
            <button
              className="btn btn-sm"
              disabled={!srcA}
              onClick={() => {
                setOutSec(Number(currentTime.toFixed(2)));
                setFloatingOpen(true);
              }}
              title="Set out point [O] & comment"
            >
              Out{outSec !== undefined ? ` ${fmtShortTime(outSec)}` : ""}
            </button>
            <button
              className="btn btn-sm"
              disabled={!srcA}
              onClick={() => {
                pauseAll();
                setFloatingOpen(true);
              }}
              title="Comment at current timestamp"
            >
              + Note
            </button>

            <div className="popover-anchor" ref={grabRef}>
              <button
                className="btn btn-sm"
                disabled={!currentVideo}
                onClick={() => setGrabOpen((v) => !v)}
                title="Grab current frame as thumbnail reference"
              >
                <Camera size={13} /> Grab ref
              </button>
              {grabOpen && (
                <div className="popover-menu stack-sm" style={{ minWidth: 210, left: 0, right: "auto" }}>
                  <button
                    className="btn btn-sm"
                    style={{ justifyContent: "flex-start" }}
                    onClick={async () => {
                      setGrabOpen(false);
                      await onCaptureFrame("speaker", currentTime, currentVideo);
                    }}
                  >
                    Save speaker ref (ref_speaker.jpg)
                  </button>
                  <button
                    className="btn btn-sm"
                    style={{ justifyContent: "flex-start" }}
                    onClick={async () => {
                      setGrabOpen(false);
                      await onCaptureFrame("broll", currentTime, currentVideo);
                    }}
                  >
                    Save diagram ref (ref_broll.jpg)
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="row num" style={{ gap: 10 }}>
            <span className="status-text accent">
              {fmtTimecode(currentTime)} · F{Math.round(currentTime * 30)}
            </span>
            {rawTimeMapped !== undefined && (
              <span className="muted">Raw {fmtTimecode(rawTimeMapped)}</span>
            )}
            <span className="muted">/ {fmtTimecode(duration)}</span>
          </div>
        </div>

        {/* Selectable Duration / Check Range Bar */}
        {currentVideo && (
          <div className="range-check-bar" aria-label="Check duration range">
            <span className="muted" style={{ fontWeight: 600 }}>Check range</span>
            <input
              type="number"
              min={0}
              max={totalDur || undefined}
              step={0.5}
              className="input num-input-sm"
              placeholder="Start"
              aria-label="Range start seconds"
              value={inSec ?? ""}
              onChange={(e) => {
                const v = e.target.value === "" ? undefined : Math.max(0, Number(e.target.value));
                setInSec(v !== undefined && Number.isFinite(v) ? v : undefined);
              }}
            />
            <span className="muted">→</span>
            <input
              type="number"
              min={0}
              max={totalDur || undefined}
              step={0.5}
              className="input num-input-sm"
              placeholder="End"
              aria-label="Range end seconds"
              value={outSec ?? ""}
              onChange={(e) => {
                const v = e.target.value === "" ? undefined : Math.max(0, Number(e.target.value));
                setOutSec(v !== undefined && Number.isFinite(v) ? v : undefined);
              }}
            />
            <div className="segmented" aria-label="Quick check duration presets">
              {[3, 5, 10, 15].map((secLen) => (
                <button
                  key={secLen}
                  className={`seg-btn ${
                    inSec !== undefined &&
                    outSec !== undefined &&
                    Math.abs(outSec - inSec - secLen) < 0.05
                      ? "active"
                      : ""
                  }`}
                  disabled={!srcA}
                  onClick={() => applyPresetDuration(secLen)}
                  title={`Select ${secLen}s check window from playhead or In point`}
                >
                  +{secLen}s
                </button>
              ))}
            </div>
            <button
              className={`btn btn-sm ${loopRange && hasValidRange ? "btn-primary" : ""}`}
              disabled={!hasValidRange || !srcA}
              onClick={() => {
                const next = !loopRange;
                setLoopRange(next);
                if (next && inSec !== undefined && outSec !== undefined) {
                  if (currentTime < inSec || currentTime >= outSec) seekTo(inSec);
                  if (!playing) togglePlay();
                }
              }}
              title="Loop playback within selected range"
            >
              <Repeat size={12} /> Loop
            </button>
            {onInspectRangeInQc && (
              <button
                className="btn btn-sm"
                disabled={!hasValidRange || !currentVideo}
                onClick={() => onInspectRangeInQc(currentVideo, inSec!, outSec!)}
                title="Run QC & loudness check on this exact duration"
              >
                <Activity size={12} /> QC range
              </button>
            )}
            <button
              className="btn btn-sm"
              disabled={!hasValidRange || !currentVideo}
              onClick={() => {
                pauseAll();
                setFloatingOpen(true);
              }}
              title="Attach edit note to this duration range"
            >
              Note range
            </button>
            {(inSec !== undefined || outSec !== undefined) && (
              <button
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  setInSec(undefined);
                  setOutSec(undefined);
                  setLoopRange(false);
                }}
              >
                Clear
              </button>
            )}
          </div>
        )}
      </div>

      {/* 4-Lane Visual Timeline */}
      <div className="timeline-box">
        <div style={{ display: "grid", gridTemplateColumns: "88px minmax(0, 1fr)", gap: 8 }}>
          <div className="stack-sm" style={{ gap: 6 }}>
            <div className="lane-label" style={{ height: 26, display: "flex", alignItems: "center" }}>Audio</div>
            <div className="lane-label" style={{ height: 26, display: "flex", alignItems: "center" }}>Cutaways</div>
            <div className="lane-label" style={{ height: 26, display: "flex", alignItems: "center" }}>Captions</div>
            <div className="lane-label" style={{ height: 26, display: "flex", alignItems: "center" }}>Notes</div>
          </div>

          <div
            style={{ position: "relative", cursor: "pointer", minWidth: 0 }}
            title="Left-click to seek · Left-drag to select range · Right-click for menu"
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              const t = Number((frac * totalDur).toFixed(2));
              setTimelineDragStartX(e.clientX);
              setTimelineDragStartSec(t);
              setTimelineDragged(false);
            }}
            onMouseMove={(e) => {
              if (timelineDragStartSec === null || timelineDragStartX === null) return;
              if (!timelineDragged && Math.abs(e.clientX - timelineDragStartX) < 6) return;
              setTimelineDragged(true);
              const rect = e.currentTarget.getBoundingClientRect();
              const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              const t = Number((frac * totalDur).toFixed(2));
              setInSec(Math.min(timelineDragStartSec, t));
              setOutSec(Math.max(timelineDragStartSec, t));
            }}
            onMouseUp={(e) => {
              if (e.button !== 0) return;
              if (!timelineDragged && timelineDragStartSec !== null) {
                seekTo(timelineDragStartSec);
              }
              setTimelineDragStartX(null);
              setTimelineDragStartSec(null);
              setTimelineDragged(false);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect();
              const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              const t = Number((frac * totalDur).toFixed(2));
              const items = [
                {
                  label: "Set In point here",
                  onClick: () => setInSec(t),
                },
                {
                  label: "Set Out point here",
                  onClick: () => setOutSec(t),
                },
                {
                  label: `Add note at ${fmtShortTime(t)}`,
                  onClick: () => {
                    seekTo(t);
                    pauseAll();
                    setFloatingOpen(true);
                  },
                },
                {
                  label: "Check +5s from here",
                  onClick: () => {
                    setInSec(t);
                    setOutSec(Number(Math.min(totalDur, t + 5).toFixed(2)));
                  },
                },
                {
                  label: "Check +10s from here",
                  onClick: () => {
                    setInSec(t);
                    setOutSec(Number(Math.min(totalDur, t + 10).toFixed(2)));
                  },
                },
              ];
              if (onInspectRangeInQc && currentVideo) {
                items.push({
                  label: "Run QC from here (+10s)",
                  onClick: () =>
                    onInspectRangeInQc(
                      currentVideo,
                      t,
                      Number(Math.min(totalDur, t + 10).toFixed(2)),
                    ),
                });
              }
              if (inSec !== undefined || outSec !== undefined) {
                items.push({
                  label: "Clear check range",
                  onClick: () => {
                    setInSec(undefined);
                    setOutSec(undefined);
                    setLoopRange(false);
                  },
                });
              }
              setCtxMenu({
                x: e.clientX,
                y: e.clientY,
                header: `Timeline · ${fmtTimecode(t)}`,
                items,
              });
            }}
          >
            {hasValidRange && inSec !== undefined && outSec !== undefined && (
              <div
                className="timeline-range-highlight"
                style={{
                  left: `${(inSec / totalDur) * 100}%`,
                  width: `${Math.max(0.5, ((outSec - inSec) / totalDur) * 100)}%`,
                }}
              />
            )}
            <div className="playhead-line" style={{ left: `${(currentTime / totalDur) * 100}%` }} />

            <div className="lane-row" style={{ marginBottom: 6 }}>
              {waveform && (
                <div style={{ display: "flex", alignItems: "flex-end", height: "100%", gap: 1 }}>
                  {waveform.peaks.map((pk, idx) => (
                    <div
                      key={idx}
                      style={{
                        flex: 1,
                        height: `${Math.max(8, pk * 100)}%`,
                        background: "rgba(148, 163, 184, 0.45)",
                      }}
                    />
                  ))}
                </div>
              )}
              {waveform?.silences.map((sil, i) => (
                <div
                  key={i}
                  title={`Silence ${sil.s.toFixed(2)}s – ${sil.e.toFixed(2)}s`}
                  style={{
                    position: "absolute",
                    top: 0,
                    bottom: 0,
                    left: `${(sil.s / totalDur) * 100}%`,
                    width: `${Math.max(0.5, ((sil.e - sil.s) / totalDur) * 100)}%`,
                    background: "var(--vs-danger-soft)",
                  }}
                />
              ))}
            </div>

            <div className="lane-row" style={{ marginBottom: 6 }}>
              {timeline?.cutaways.map((c, i) => (
                <div
                  key={i}
                  title={`B-Roll: ${c.kind} (${fmtShortTime(c.s)} – ${fmtShortTime(c.e)})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    seekTo(c.s);
                  }}
                  style={{
                    position: "absolute",
                    top: 3,
                    bottom: 3,
                    left: `${(c.s / totalDur) * 100}%`,
                    width: `${Math.max(0.6, ((c.e - c.s) / totalDur) * 100)}%`,
                    background: "var(--vs-accent-soft)",
                    border: "1px solid var(--vs-accent-fill)",
                    borderRadius: 4,
                  }}
                />
              ))}
            </div>

            <div className="lane-row" style={{ marginBottom: 6 }}>
              {timeline?.captions.map((cap) => {
                const modified = project.captionEdits.some((ce) => ce.index === cap.index);
                return (
                  <div
                    key={cap.index}
                    title={cap.text}
                    onClick={(e) => {
                      e.stopPropagation();
                      seekTo(cap.s);
                      const existing = project.captionEdits.find((ce) => ce.index === cap.index);
                      setEditingCap(cap);
                      setCapText(existing?.newText ?? cap.text);
                      setCapHl(existing?.newHl ?? cap.hl ?? "");
                    }}
                    style={{
                      position: "absolute",
                      top: 4,
                      bottom: 4,
                      left: `${(cap.s / totalDur) * 100}%`,
                      width: `${Math.max(0.6, ((cap.e - cap.s) / totalDur) * 100)}%`,
                      background: modified ? "var(--vs-warn)" : "rgba(148, 163, 184, 0.35)",
                      borderRadius: 3,
                    }}
                  />
                );
              })}
            </div>

            <div className="lane-row" style={{ marginBottom: 0 }}>
              {timeline?.foleyCues.map((fc, i) => (
                <div
                  key={`fc-${i}`}
                  title={fc.kind}
                  style={{
                    position: "absolute",
                    top: 6,
                    bottom: 6,
                    left: `${(fc.timeSec / totalDur) * 100}%`,
                    width: 2,
                    background: "var(--vs-text-2)",
                  }}
                />
              ))}
              {currentVideoAnnotations
                .filter((ann) => ann.scope !== "overall")
                .map((ann) => (
                  <div
                    key={ann.id}
                    title={`[${ann.tag}] ${ann.note}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      seekTo(ann.timeSec);
                    }}
                    style={{
                      position: "absolute",
                      top: 4,
                      width: 8,
                      height: 16,
                      borderRadius: 3,
                      left: `calc(${(ann.timeSec / totalDur) * 100}% - 4px)`,
                      background: ann.resolved ? "var(--vs-text-2)" : "var(--vs-accent-fill)",
                    }}
                  />
                ))}
            </div>
          </div>
        </div>
      </div>

      {editingCap && (
        <div className="surface-block stack-sm" style={{ borderColor: "var(--vs-accent-ring)" }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong className="num">
              Caption #{editingCap.index} ({fmtTimecode(editingCap.s)} → {fmtTimecode(editingCap.e)})
            </strong>
            <button className="btn btn-sm btn-ghost" onClick={() => setEditingCap(null)}>
              Close
            </button>
          </div>
          <div className="row">
            <input
              className="input"
              style={{ flex: 2 }}
              value={capText}
              onChange={(e) => setCapText(e.target.value)}
              placeholder="Caption wording"
            />
            <input
              className="input"
              style={{ flex: 1 }}
              value={capHl}
              onChange={(e) => setCapHl(e.target.value)}
              placeholder="Highlighted keyword"
            />
            <button
              className="btn btn-sm btn-primary"
              onClick={async () => {
                await onSaveCaptionEdit(editingCap, capText, capHl, currentVideo || undefined);
                setEditingCap(null);
                onNotice(`Saved caption diff #${editingCap.index}.`);
              }}
            >
              Save diff
            </button>
          </div>
        </div>
      )}

      {/* Compact Edit Queue Below (No Side Panel Required!) */}
      <section className="surface-block stack-md">
        <div className="section-header" style={{ marginBottom: 0 }}>
          <div className="row">
            <h3 className="section-heading">
              Edit queue ({openAnnotations.length} open
              {currentVideoCaptionEdits.length ? ` · ${currentVideoCaptionEdits.length} captions` : ""})
            </h3>
            {currentVideo && (
              <span className="video-target-pill" title={`Scoped strictly to ${currentVideo}`}>
                Target: {currentVideo.split("/").pop()}
              </span>
            )}
          </div>
          <div className="row">
            <div className="segmented" aria-label="Filter notes by scope">
              {(
                [
                  ["all", `All (${browsableAnnotations.length})`],
                  ["overall", `Overall (${overallCount})`],
                  ["precise", `Precise (${preciseCount})`],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  className={`seg-btn ${noteScopeFilter === k ? "active" : ""}`}
                  onClick={() => setNoteScopeFilter(k)}
                >
                  {lbl}
                </button>
              ))}
            </div>
            {otherVideosOpenCount > 0 && (
              <label className="row muted" style={{ cursor: "pointer" }} title="Browse notes from other videos (sending edits still targets only the active video)">
                <input
                  type="checkbox"
                  checked={scopeAllVideos}
                  onChange={(e) => setScopeAllVideos(e.target.checked)}
                />
                All videos (+{otherVideosOpenCount})
              </label>
            )}
            <label className="row muted" style={{ cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={showResolved}
                onChange={(e) => setShowResolved(e.target.checked)}
              />
              Show resolved
            </label>
            <button
              className="btn btn-sm"
              disabled={!currentVideo || (openAnnotations.length === 0 && currentVideoCaptionEdits.length === 0)}
              onClick={async () => {
                const summary = formatAnnotationSummary();
                if (!summary) return;
                const shortName = currentVideo.split("/").pop() || currentVideo;
                const label = `${shortName}: ${openAnnotations.length} note(s), ${currentVideoCaptionEdits.length} caption edit(s)`;
                await attachStudioContextPill(app, label, summary, onNotice);
              }}
              title="Attach notes for ONLY the active video"
            >
              <Paperclip size={13} /> Attach pill
            </button>
            <button
              className="btn btn-sm btn-primary"
              disabled={!currentVideo || (openAnnotations.length === 0 && currentVideoCaptionEdits.length === 0)}
              onClick={async () => {
                const summary = formatAnnotationSummary();
                if (!summary) return;
                const brief = buildAgentBrief(
                  workspaceRoot,
                  project,
                  skills,
                  executionMode,
                  modelProfile,
                  [
                    `Apply these Video Studio edit notes & caption diffs for project "${project.id}" on "${currentVideo}":`,
                    summary,
                    `IMPORTANT: Modify and re-render ONLY "${currentVideo}". Leave all other videos in the project untouched.`,
                    `Use get_pending_annotations(projectId="${project.id}", videoPath="${currentVideo}") to read overallNotes + exact coordinates/raw timestamps in preciseAnnotations, apply edits cleanly, verify QC, and call mark_annotations_resolved when complete.`,
                  ].join("\n\n"),
                );
                await dispatchToAgent(app, brief, { onNotice });
              }}
              title="Dispatch edits for ONLY the active video"
            >
              <Send size={13} /> Send edits to agent
            </button>
          </div>
        </div>

        {/* Overall Video Note Composer */}
        <div className="overall-note-bar">
          <select
            className="select select-compact"
            value={overallTag}
            onChange={(e) => setOverallTag(e.target.value as AnnotationTag)}
            aria-label="Overall note category"
          >
            {ANNOTATION_TAGS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          <input
            className="input"
            style={{ flex: "1 1 200px", minWidth: 0 }}
            placeholder="Add an overall video note (pacing, tone, color, audio mix)..."
            value={overallNote}
            onChange={(e) => setOverallNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleCreateOverallNote();
              }
            }}
          />
          <button
            className="btn btn-sm btn-tonal"
            disabled={!overallNote.trim() || savingOverall}
            onClick={handleCreateOverallNote}
          >
            {savingOverall ? "Saving..." : "+ Overall note"}
          </button>
        </div>

        {filteredAnnotations.length === 0 ? (
          <div className="body-muted">
            Click anywhere on the video to pin a precise point, drag a focus box, or add an overall video note above.
          </div>
        ) : (
          <div>
            {filteredAnnotations.map((a) => {
              const tagObj = ANNOTATION_TAGS.find((t) => t.id === a.tag);
              const isOverall = a.scope === "overall";
              return (
                <div
                  key={a.id}
                  className="hairline-row asset-row"
                  style={{ opacity: a.resolved ? 0.52 : 1 }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setCtxMenu({
                      x: e.clientX,
                      y: e.clientY,
                      header: isOverall ? "Overall note" : `Note · ${fmtTimecode(a.timeSec)}`,
                      items: [
                        ...(!isOverall
                          ? [
                              {
                                label: "Jump to timestamp",
                                onClick: () => {
                                  if (a.videoPath !== currentVideo) onSelectVideo(a.videoPath);
                                  seekTo(a.timeSec);
                                },
                              },
                            ]
                          : []),
                        {
                          label: a.resolved ? "Reopen" : "Mark resolved",
                          onClick: () => onToggleResolved(a.id),
                        },
                        {
                          label: "Copy note text",
                          onClick: async () => {
                            try {
                              await navigator.clipboard.writeText(a.note);
                              onNotice("Copied note text.");
                            } catch {
                              // ignore
                            }
                          },
                        },
                        {
                          label: "Delete note",
                          danger: true,
                          separatorBefore: true,
                          onClick: () => onDeleteAnnotation(a.id),
                        },
                      ],
                    });
                  }}
                >
                  <div
                    className="asset-info"
                    style={{ cursor: isOverall ? "default" : "pointer" }}
                    onClick={() => {
                      if (isOverall) {
                        if (a.videoPath && a.videoPath !== currentVideo && allVideos.includes(a.videoPath)) {
                          onSelectVideo(a.videoPath);
                        }
                        return;
                      }
                      if (a.videoPath !== currentVideo) onSelectVideo(a.videoPath);
                      seekTo(a.timeSec);
                    }}
                  >
                    <div className="row" style={{ gap: 6 }}>
                      {isOverall ? (
                        <span className="scope-badge">Overall</span>
                      ) : (
                        <span className="num status-text accent">
                          {fmtTimecode(a.timeSec)}
                          {a.endSec ? ` → ${fmtTimecode(a.endSec)}` : ""}
                        </span>
                      )}
                      <span className="muted" style={{ fontWeight: 600 }}>
                        · {tagObj?.label || a.tag}
                      </span>
                      {!isOverall && a.spatial && (
                        <span className="num muted">
                          {a.spatial.kind} ({a.spatial.px.x},{a.spatial.px.y})
                        </span>
                      )}
                      {scopeAllVideos && a.videoPath !== currentVideo && (
                        <span className="muted path-text">· {a.videoPath.split("/").pop()}</span>
                      )}
                    </div>
                    <div style={{ marginTop: 2 }}>{a.note}</div>
                  </div>
                  <div className="row asset-actions" style={{ gap: 4 }}>
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={() => onToggleResolved(a.id)}
                      title={a.resolved ? "Reopen" : "Mark resolved"}
                    >
                      <Check size={13} color={a.resolved ? "var(--vs-ok)" : undefined} />
                    </button>
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={() => onDeleteAnnotation(a.id)}
                      title="Delete"
                    >
                      <Trash2 size={13} />
                    </button>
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
