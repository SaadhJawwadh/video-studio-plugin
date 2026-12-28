import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  ExternalLink,
  Film,
  Layout,
  MessageSquarePlus,
  Paperclip,
  Play,
  RefreshCw,
  Send,
  Trash2,
  Zap,
} from "lucide-react";
import type { App } from "@modelcontextprotocol/ext-apps/react";
import type {
  ExecutionMode,
  ModelProfile,
  ProjectRecord,
  SkillEntry,
} from "../types";
import {
  attachStudioContextPill,
  buildAgentBrief,
  dispatchToAgent,
  mediaUrl,
} from "../utils";
import { forHost } from "../host";
import { StoryboardFrame } from "./StoryboardFrame";

interface StoryboardVariation {
  id: string;
  number?: string;
  name: string;
  tagline?: string;
  preview_mp4?: string;
  palette?: string;
  motion_feel?: string;
  best_fit?: string;
  beat_plans?: Record<string, string>;
}

interface StoryboardJsonData {
  title?: string;
  edited_runtime_sec?: number;
  variations?: StoryboardVariation[];
}

interface StoryboardTabProps {
  app: App | null;
  workspaceRoot: string;
  mediaBaseUrl: string;
  mediaToken: string;
  project: ProjectRecord;
  activeStoryboardPath?: string;
  skills: SkillEntry[];
  executionMode: ExecutionMode;
  modelProfile: ModelProfile;
  onSelectStoryboard: (htmlPath: string) => void;
  onLockVariation: (variationId: string) => Promise<void>;
  onFinalizeStoryboard: (payload: {
    variationId: string;
    footagePath?: string;
    openInWatch?: boolean;
  }) => Promise<void>;
  onSaveBeatDiff: (variationId: string, beatKey: string, orig: string, updated: string) => Promise<void>;
  onSaveStoryboardComment: (payload: {
    storyboardPath: string;
    variationId?: string;
    beatKey?: string;
    comment: string;
  }) => Promise<void>;
  onToggleStoryboardComment: (commentId: string) => Promise<void>;
  onDeleteStoryboardComment: (commentId: string) => Promise<void>;
  onWatchPreview: (relPath: string) => void;
  onNotice: (msg: string) => void;
}

export const StoryboardTab: React.FC<StoryboardTabProps> = ({
  app,
  workspaceRoot,
  mediaBaseUrl,
  mediaToken,
  project,
  activeStoryboardPath,
  skills,
  executionMode,
  modelProfile,
  onSelectStoryboard,
  onLockVariation,
  onFinalizeStoryboard,
  onSaveBeatDiff,
  onSaveStoryboardComment,
  onToggleStoryboardComment,
  onDeleteStoryboardComment,
  onWatchPreview,
  onNotice,
}) => {
  const [subView, setSubView] = useState<"html" | "beats">("html");
  const [reloadKey, setReloadKey] = useState(0);
  const [sbData, setSbData] = useState<StoryboardJsonData | null>(null);
  const [selectedVarId, setSelectedVarId] = useState<string>(project.lockedVariationId || "");
  const [editingBeats, setEditingBeats] = useState<Record<string, string>>({});
  const [commentVarId, setCommentVarId] = useState("");
  const [commentBeatKey, setCommentBeatKey] = useState("");
  const [commentText, setCommentText] = useState("");
  const [beatNotes, setBeatNotes] = useState<Record<string, string>>({});
  const [selectedFootagePath, setSelectedFootagePath] = useState(
    project.finalizedFootagePath ||
      project.previewVideos[0] ||
      project.masterVideos[0] ||
      project.colorSyncFiles[0] ||
      project.rawFiles[0] ||
      "",
  );
  const [expandPrompt, setExpandPrompt] = useState("");

  const currentHtml = activeStoryboardPath || project.storyboards[0]?.htmlPath || "";
  const pairedJson =
    project.storyboards.find((s) => s.htmlPath === currentHtml)?.jsonPath ||
    (currentHtml ? currentHtml.replace(/\.html$/i, ".json") : "");

  useEffect(() => {
    let cancelled = false;
    if (!app || !pairedJson) {
      setSbData(null);
      return;
    }
    app
      .callServerTool({
        name: "app_get_storyboard_json",
        arguments: { jsonPath: pairedJson },
      })
      .then((res) => {
        if (cancelled || res.isError) return;
        const sc = res.structuredContent as { storyboard?: StoryboardJsonData } | undefined;
        if (sc?.storyboard) {
          setSbData(sc.storyboard);
          if (!selectedVarId && sc.storyboard.variations?.[0]) {
            setSelectedVarId(project.lockedVariationId || sc.storyboard.variations[0].id);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setSbData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [app, pairedJson, reloadKey, project.lockedVariationId]);

  const variations = sbData?.variations ?? [];
  const activeVar = variations.find((v) => v.id === selectedVarId) || variations[0];
  const comments = project.storyboardComments ?? [];
  const openComments = comments.filter((c) => !c.resolved);

  const candidateFootages = useMemo(() => {
    const varPreview = activeVar?.preview_mp4 ? [`export/${activeVar.preview_mp4}`] : [];
    return Array.from(
      new Set([
        ...varPreview,
        ...(project.finalizedFootagePath ? [project.finalizedFootagePath] : []),
        ...project.previewVideos,
        ...project.masterVideos,
        ...project.colorSyncFiles,
        ...project.rawFiles,
      ]),
    );
  }, [activeVar, project]);

  useEffect(() => {
    const preferred =
      (activeVar?.preview_mp4 ? `export/${activeVar.preview_mp4}` : "") ||
      project.finalizedFootagePath ||
      candidateFootages[0] ||
      "";
    if (preferred && !candidateFootages.includes(selectedFootagePath)) {
      setSelectedFootagePath(preferred);
    } else if (!selectedFootagePath && preferred) {
      setSelectedFootagePath(preferred);
    }
  }, [activeVar?.id, project.finalizedFootagePath, candidateFootages, selectedFootagePath]);

  const formatStoryboardFeedback = () => {
    const lines: string[] = [];
    for (const c of openComments) {
      const target = [c.variationId, c.beatKey ? `Beat ${c.beatKey}` : ""].filter(Boolean).join(" · ");
      lines.push(`- [${target || "General"}] ${c.comment}`);
    }
    for (const d of project.beatDiffs) {
      lines.push(`- [Beat Diff ${d.variationId} · Beat ${d.beatKey}]: "${d.updatedPlan}"`);
    }
    return lines.join("\n");
  };

  const handleFinalizeAndWatch = async () => {
    const varId = activeVar?.id || project.lockedVariationId || "default";
    if (expandPrompt.trim()) {
      await onSaveStoryboardComment({
        storyboardPath: currentHtml,
        variationId: varId,
        comment: expandPrompt.trim(),
      });
      setExpandPrompt("");
    }
    await onFinalizeStoryboard({
      variationId: varId,
      footagePath: selectedFootagePath || undefined,
      openInWatch: true,
    });
    onNotice(`Finalized ${varId}${selectedFootagePath ? ` (${selectedFootagePath.split("/").pop()})` : ""} — ready in Watch to expand edits.`);
  };

  const handleLockAndRender = async () => {
    const varId = activeVar?.id || project.lockedVariationId || "default";
    if (expandPrompt.trim()) {
      await onSaveStoryboardComment({
        storyboardPath: currentHtml,
        variationId: varId,
        comment: expandPrompt.trim(),
      });
      setExpandPrompt("");
    }
    await onFinalizeStoryboard({
      variationId: varId,
      footagePath: selectedFootagePath || undefined,
      openInWatch: false,
    });
    const feedback = formatStoryboardFeedback();
    const extra = feedback ? `\n\nStoryboard Comments & Beat Diffs:\n${feedback}` : "";
    const expansion = expandPrompt.trim() ? `\nExpansion request: ${expandPrompt.trim()}` : "";
    const footageLine = selectedFootagePath ? `\nFinalized Footage: ${selectedFootagePath}` : "";
    const brief = buildAgentBrief(
      workspaceRoot,
      project,
      skills,
      executionMode,
      modelProfile,
      `Task: Finalize footage & expand full edits for project "${project.id}".\nLocked Variation: ${varId} (${activeVar?.name || "selected style"})${footageLine}${expansion}${extra}\nFollow the Stutter-Proof Zero-Drift backbone (1.00x native frame pass-through, cuts hidden inside B-roll, integer frame rendering, preloaded fonts, closed-GOP VBV H.264), run full QC verification, and push results back with load_qc_report.`,
    );
    await dispatchToAgent(app, brief, { onNotice });
  };

  const handleSendFeedback = async () => {
    const summary = formatStoryboardFeedback();
    if (!summary) return;
    const brief = buildAgentBrief(
      workspaceRoot,
      project,
      skills,
      executionMode,
      modelProfile,
      [
        `Update the storyboard for project "${project.id}" (${currentHtml}) based on this feedback:`,
        summary,
        `Call get_pending_annotations(projectId="${project.id}") to inspect all open storyboardComments & beatDiffs, regenerate the affected variations/HTML, call load_storyboard, and mark resolved.`,
      ].join("\n\n"),
    );
    await dispatchToAgent(app, brief, { onNotice });
  };

  const handleVariantSprint = async () => {
    const brief = buildAgentBrief(
      workspaceRoot,
      project,
      skills,
      "turbo",
      modelProfile,
      `Task: Generate 3-5 playable storyboard variation previews for project "${project.id}" ${forHost({ claude: "(one parallel subagent per variation if you have them)", antigravity: "using workflows/parallel_storyboard_variants.py" })} and stitch export/${project.id}_storyboard.html.`,
    );
    await dispatchToAgent(app, brief, { onNotice });
  };

  return (
    <div className="stack-lg">
      <div className="surface-block row" style={{ justifyContent: "space-between", padding: "10px 14px" }}>
        <div className="row">
          <Layout size={15} color="var(--vs-accent-text)" />
          <select
            className="select select-compact"
            value={currentHtml}
            onChange={(e) => onSelectStoryboard(e.target.value)}
            aria-label="Storyboard file"
          >
            {project.storyboards.length === 0 ? (
              <option value="">No HTML storyboards found yet</option>
            ) : (
              project.storyboards.map((s) => (
                <option key={s.htmlPath} value={s.htmlPath}>
                  {s.htmlPath}
                </option>
              ))
            )}
          </select>

          <button className="btn btn-sm btn-ghost" onClick={() => setReloadKey((k) => k + 1)} title="Reload storyboard">
            <RefreshCw size={13} />
          </button>
        </div>

        <div className="row">
          <div className="segmented">
            <button
              className={`seg-btn ${subView === "html" ? "active" : ""}`}
              onClick={() => setSubView("html")}
            >
              Live HTML
            </button>
            <button
              className={`seg-btn ${subView === "beats" ? "active" : ""}`}
              onClick={() => setSubView("beats")}
            >
              Beat diff ({variations.length})
            </button>
          </div>

          <button className="btn btn-sm" onClick={handleVariantSprint}>
            <Zap size={12} /> Variant sprint
          </button>
        </div>
      </div>

      {/* Finalize Footage from Storyboard & Expand Edits */}
      <section className="surface-block stack-sm">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <strong style={{ fontSize: 13.5 }}>Finalize footage &amp; expand edits</strong>
          {project.lockedVariationId && (
            <span className="scope-badge">
              Finalized: {project.lockedVariationId}
              {project.finalizedFootagePath ? ` · ${project.finalizedFootagePath.split("/").pop()}` : ""}
            </span>
          )}
        </div>
        <div className="row">
          {variations.length > 0 && (
            <select
              className="select select-compact"
              value={activeVar?.id || ""}
              onChange={(e) => setSelectedVarId(e.target.value)}
              aria-label="Storyboard variation to finalize"
            >
              {variations.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.number ? `${v.number} · ` : ""}{v.name}
                </option>
              ))}
            </select>
          )}
          <select
            className="select select-compact"
            style={{ flex: "1 1 180px", minWidth: 140 }}
            value={selectedFootagePath}
            onChange={(e) => setSelectedFootagePath(e.target.value)}
            aria-label="Footage to finalize"
          >
            {candidateFootages.length === 0 ? (
              <option value="">No footage files found yet</option>
            ) : (
              candidateFootages.map((fp) => (
                <option key={fp} value={fp}>
                  {fp}
                </option>
              ))
            )}
          </select>
        </div>
        <div className="row">
          <input
            className="input"
            style={{ flex: "1 1 200px", minWidth: 0 }}
            placeholder="Expand edits instructions (optional: pacing, B-roll additions, caption tweaks)..."
            value={expandPrompt}
            onChange={(e) => setExpandPrompt(e.target.value)}
          />
          <button
            className="btn btn-sm"
            onClick={handleFinalizeAndWatch}
            title="Lock this variation & footage and open directly in Watch to expand edits frame-by-frame"
          >
            <Film size={12} /> Finalize &amp; open in Watch
          </button>
          <button className="btn btn-sm btn-primary" onClick={handleLockAndRender}>
            <Check size={12} /> Finalize &amp; expand full edit
          </button>
        </div>
      </section>

      {subView === "html" ? (
        currentHtml ? (
          <div className="stack-sm">
            <StoryboardFrame
              key={`${currentHtml}-${reloadKey}`}
              mediaBaseUrl={mediaBaseUrl}
              mediaToken={mediaToken}
              htmlPath={currentHtml}
            />
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="muted path-text">{currentHtml}</span>
              <button
                className="btn btn-sm btn-ghost"
                onClick={() => app?.openLink({ url: mediaUrl(mediaBaseUrl, mediaToken, currentHtml) })}
              >
                <ExternalLink size={12} /> Open in browser
              </button>
            </div>
          </div>
        ) : (
          <div className="surface-block body-muted">
            No <span className="path-text">*_storyboard.html</span> found for this project yet. Generate one from Ingest or click <strong>Variant sprint</strong>.
          </div>
        )
      ) : (
        <div className="stack-lg">
          {variations.length === 0 ? (
            <div className="surface-block body-muted">
              No companion <span className="path-text">*_storyboard.json</span> found for Beat Diff editing.
            </div>
          ) : (
            <>
              <div className="grid-2">
                {variations.map((v) => {
                  const chosen = activeVar?.id === v.id;
                  const previewRel = v.preview_mp4 ? `export/${v.preview_mp4}` : "";
                  return (
                    <div
                      key={v.id}
                      className={`mode-option ${chosen ? "active" : ""}`}
                      style={{ flexDirection: "column", alignItems: "stretch" }}
                      onClick={() => setSelectedVarId(v.id)}
                    >
                      <div className="row" style={{ justifyContent: "space-between" }}>
                        <strong>
                          {v.number ? `${v.number} · ` : ""}
                          {v.name}
                        </strong>
                        {project.lockedVariationId === v.id && (
                          <span className="status-text ok">Locked</span>
                        )}
                      </div>
                      {v.tagline && <div className="muted" style={{ whiteSpace: "normal" }}>{v.tagline}</div>}
                      {v.palette && <div className="muted" style={{ whiteSpace: "normal" }}>{v.palette}</div>}
                      {(previewRel || true) && (
                        <div className="row" style={{ marginTop: 4 }}>
                          {previewRel && (
                            <button
                              className="btn btn-sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                onWatchPreview(previewRel);
                              }}
                            >
                              <Play size={12} /> Watch preview
                            </button>
                          )}
                          <button
                            className="btn btn-sm btn-tonal"
                            onClick={async (e) => {
                              e.stopPropagation();
                              setSelectedVarId(v.id);
                              if (previewRel) setSelectedFootagePath(previewRel);
                              await onFinalizeStoryboard({
                                variationId: v.id,
                                footagePath: previewRel || selectedFootagePath || undefined,
                                openInWatch: false,
                              });
                              onNotice(`Finalized ${v.name}.`);
                            }}
                          >
                            <Check size={12} /> Finalize
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {activeVar?.beat_plans && (
                <section className="surface-block stack-md">
                  <div className="section-header" style={{ marginBottom: 0 }}>
                    <h3 className="section-heading">Beat diff &amp; comments · {activeVar.name}</h3>
                    <span className="num status-text accent">
                      {project.beatDiffs.filter((d) => d.variationId === activeVar.id).length} edited
                    </span>
                  </div>

                  <div>
                    {Object.entries(activeVar.beat_plans).map(([beatKey, origPlan]) => {
                      const existingDiff = project.beatDiffs.find(
                        (d) => d.variationId === activeVar.id && d.beatKey === beatKey,
                      );
                      const val =
                        editingBeats[`${activeVar.id}:${beatKey}`] ??
                        existingDiff?.updatedPlan ??
                        origPlan;
                      const dirty = val.trim() !== origPlan.trim();
                      const noteKey = `${activeVar.id}:${beatKey}`;
                      const beatComments = comments.filter(
                        (c) => c.variationId === activeVar.id && c.beatKey === beatKey,
                      );

                      return (
                        <div key={beatKey} className="hairline-row" style={{ alignItems: "flex-start" }}>
                          <div style={{ minWidth: 68, paddingTop: 6 }}>
                            <strong className="num">Beat {beatKey}</strong>
                            {dirty && <div className="status-text warn">Edited</div>}
                          </div>
                          <div className="stack-sm" style={{ flex: 1 }}>
                            <textarea
                              className="textarea"
                              rows={2}
                              value={val}
                              onChange={(e) =>
                                setEditingBeats((prev) => ({
                                  ...prev,
                                  [noteKey]: e.target.value,
                                }))
                              }
                            />
                            <div className="row" style={{ justifyContent: "space-between" }}>
                              <div className="row" style={{ flex: 1 }}>
                                <input
                                  className="input"
                                  style={{ flex: 1, minWidth: 180 }}
                                  placeholder={`Suggest tweak on Beat ${beatKey}...`}
                                  value={beatNotes[noteKey] || ""}
                                  onChange={(e) =>
                                    setBeatNotes((prev) => ({ ...prev, [noteKey]: e.target.value }))
                                  }
                                  onKeyDown={async (e) => {
                                    if (e.key === "Enter" && (beatNotes[noteKey] || "").trim()) {
                                      await onSaveStoryboardComment({
                                        storyboardPath: currentHtml,
                                        variationId: activeVar.id,
                                        beatKey,
                                        comment: beatNotes[noteKey],
                                      });
                                      setBeatNotes((p) => ({ ...p, [noteKey]: "" }));
                                    }
                                  }}
                                />
                                <button
                                  className="btn btn-sm"
                                  disabled={!(beatNotes[noteKey] || "").trim()}
                                  onClick={async () => {
                                    await onSaveStoryboardComment({
                                      storyboardPath: currentHtml,
                                      variationId: activeVar.id,
                                      beatKey,
                                      comment: beatNotes[noteKey],
                                    });
                                    setBeatNotes((p) => ({ ...p, [noteKey]: "" }));
                                  }}
                                >
                                  <MessageSquarePlus size={12} /> Comment
                                </button>
                              </div>

                              <div className="row">
                                <button
                                  className="btn btn-sm btn-ghost"
                                  onClick={async () => {
                                    setEditingBeats((prev) => ({
                                      ...prev,
                                      [noteKey]: origPlan,
                                    }));
                                    await onSaveBeatDiff(activeVar.id, beatKey, origPlan, origPlan);
                                  }}
                                >
                                  Reset
                                </button>
                                <button
                                  className="btn btn-sm btn-primary"
                                  onClick={() => onSaveBeatDiff(activeVar.id, beatKey, origPlan, val)}
                                >
                                  Save diff
                                </button>
                              </div>
                            </div>

                            {beatComments.length > 0 && (
                              <div className="stack-sm" style={{ paddingLeft: 8, borderLeft: "2px solid var(--vs-accent-fill)" }}>
                                {beatComments.map((bc) => (
                                  <div key={bc.id} className="row" style={{ justifyContent: "space-between" }}>
                                    <span style={{ opacity: bc.resolved ? 0.5 : 1 }}>{bc.comment}</span>
                                    <div className="row" style={{ gap: 4 }}>
                                      <button
                                        className="btn btn-sm btn-ghost"
                                        onClick={() => onToggleStoryboardComment(bc.id)}
                                      >
                                        <Check size={12} color={bc.resolved ? "var(--vs-ok)" : undefined} />
                                      </button>
                                      <button
                                        className="btn btn-sm btn-ghost"
                                        onClick={() => onDeleteStoryboardComment(bc.id)}
                                      >
                                        <Trash2 size={12} />
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* Direct Storyboard Comments Panel (Always available in Live HTML & Beat Diff views) */}
      <section className="surface-block stack-md">
        <div className="section-header" style={{ marginBottom: 0 }}>
          <h3 className="section-heading">
            Storyboard comments ({openComments.length} open
            {project.beatDiffs.length ? ` · ${project.beatDiffs.length} beat diffs` : ""})
          </h3>
          <div className="row">
            <button
              className="btn btn-sm"
              disabled={openComments.length === 0 && project.beatDiffs.length === 0}
              onClick={async () => {
                const summary = formatStoryboardFeedback();
                if (!summary) return;
                await attachStudioContextPill(
                  app,
                  `Storyboard: ${openComments.length} comment(s), ${project.beatDiffs.length} beat diff(s)`,
                  summary,
                  onNotice,
                );
              }}
            >
              <Paperclip size={13} /> Attach pill
            </button>
            <button
              className="btn btn-sm btn-primary"
              disabled={openComments.length === 0 && project.beatDiffs.length === 0}
              onClick={handleSendFeedback}
            >
              <Send size={13} /> Send storyboard feedback
            </button>
          </div>
        </div>

        <div className="row">
          {variations.length > 0 && (
            <select
              className="select select-compact"
              value={commentVarId}
              onChange={(e) => setCommentVarId(e.target.value)}
              aria-label="Target variation"
            >
              <option value="">All variations / General</option>
              {variations.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.number ? `${v.number} · ` : ""}{v.name}
                </option>
              ))}
            </select>
          )}
          <input
            className="input"
            style={{ width: 92 }}
            placeholder="Beat # (opt)"
            value={commentBeatKey}
            onChange={(e) => setCommentBeatKey(e.target.value)}
          />
          <input
            className="input"
            style={{ flex: 1, minWidth: 200 }}
            placeholder="Suggest storyboard edits, pacing shifts, diagram swaps, or foley notes..."
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key === "Enter" && commentText.trim()) {
                await onSaveStoryboardComment({
                  storyboardPath: currentHtml,
                  variationId: commentVarId || undefined,
                  beatKey: commentBeatKey.trim() || undefined,
                  comment: commentText.trim(),
                });
                setCommentText("");
                setCommentBeatKey("");
                onNotice("Saved storyboard comment.");
              }
            }}
          />
          <button
            className="btn btn-sm btn-tonal"
            disabled={!commentText.trim()}
            onClick={async () => {
              await onSaveStoryboardComment({
                storyboardPath: currentHtml,
                variationId: commentVarId || undefined,
                beatKey: commentBeatKey.trim() || undefined,
                comment: commentText.trim(),
              });
              setCommentText("");
              setCommentBeatKey("");
              onNotice("Saved storyboard comment.");
            }}
          >
            <MessageSquarePlus size={13} /> Add comment
          </button>
        </div>

        {comments.length > 0 && (
          <div>
            {comments.map((c) => (
              <div
                key={c.id}
                className="hairline-row"
                style={{ opacity: c.resolved ? 0.5 : 1 }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ gap: 6 }}>
                    <span className="status-text accent">
                      {c.variationId || "General"}
                      {c.beatKey ? ` · Beat ${c.beatKey}` : ""}
                    </span>
                  </div>
                  <div style={{ marginTop: 2 }}>{c.comment}</div>
                </div>
                <div className="row" style={{ gap: 4 }}>
                  <button
                    className="btn btn-sm btn-ghost"
                    onClick={() => onToggleStoryboardComment(c.id)}
                  >
                    <Check size={13} color={c.resolved ? "var(--vs-ok)" : undefined} />
                  </button>
                  <button
                    className="btn btn-sm btn-ghost"
                    onClick={() => onDeleteStoryboardComment(c.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
