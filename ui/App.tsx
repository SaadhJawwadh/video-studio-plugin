import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Film,
  FolderOpen,
  Layout,
  Plus,
  Share2,
  Upload,
} from "lucide-react";
import { useApp, useDocumentTheme, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import type {
  AnnotationScope,
  AnnotationTag,
  ExecutionMode,
  ModelProfile,
  ProjectRecord,
  PublishMeta,
  SkillEntry,
  SkillPreset,
  SpatialOverlay,
  StudioHost,
  StudioState,
  StudioTabId,
  ThemeAccent,
  ThemeSurface,
  TimelineCaption,
  VideoModeId,
  WorkspaceBucketUsage,
  WorkspaceCleanupBucketId,
} from "./types";
import { VIDEO_MODES, formatBytesClient } from "./utils";
import { setStudioHost } from "./host";
import { SkillModelBar } from "./components/SkillModelBar";
import { IngestTab } from "./components/IngestTab";
import { WatchTab } from "./components/WatchTab";
import { StoryboardTab } from "./components/StoryboardTab";
import { QcTab } from "./components/QcTab";
import { PublishTab } from "./components/PublishTab";
import { WorkspaceResetPanel } from "./components/WorkspaceResetPanel";

interface BootstrapPayload {
  state: StudioState;
  skills: SkillEntry[];
  host?: StudioHost;
  workspaceUsage?: WorkspaceBucketUsage[];
  mediaBaseUrl: string;
  mediaToken: string;
}

export default function App() {
  const [studioState, setStudioState] = useState<StudioState | null>(null);
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [workspaceUsage, setWorkspaceUsage] = useState<WorkspaceBucketUsage[]>([]);
  const [mediaBaseUrl, setMediaBaseUrl] = useState("");
  const [mediaToken, setMediaToken] = useState("");
  const [sseConnected, setSseConnected] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [watchTimeSec, setWatchTimeSec] = useState(0);
  const [qcInitialRange, setQcInitialRange] = useState<{
    videoPath: string;
    startSec: number;
    endSec: number;
  } | null>(null);
  const [emptyProjName, setEmptyProjName] = useState("");
  const [emptyProjMode, setEmptyProjMode] = useState<VideoModeId>(1);
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 6500);
  }, []);

  const appRef = useRef<ReturnType<typeof useApp>["app"]>(null);

  const fetchBootstrap = useCallback(async (targetApp?: ReturnType<typeof useApp>["app"]) => {
    const a = targetApp || appRef.current;
    if (!a) return;
    try {
      const res = await a.callServerTool({
        name: "app_get_bootstrap",
        arguments: { includePluginSkills: true },
      });
      if (res.isError) return;
      const sc = res.structuredContent as unknown as BootstrapPayload | undefined;
      if (sc?.state) {
        setStudioHost(sc.host);
        setStudioState(sc.state);
        if (sc.skills) setSkills(sc.skills);
        if (sc.workspaceUsage) setWorkspaceUsage(sc.workspaceUsage);
        if (sc.mediaBaseUrl) setMediaBaseUrl(sc.mediaBaseUrl);
        if (sc.mediaToken) setMediaToken(sc.mediaToken);
      }
    } catch {
      // Ignore transient reconnect errors
    }
  }, []);

  const { app, isConnected, error } = useApp({
    appInfo: { name: "Video Studio", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (created) => {
      created.ontoolresult = (result) => {
        const sc = result.structuredContent as
          | { mediaBaseUrl?: string; mediaToken?: string }
          | undefined;
        if (sc?.mediaBaseUrl) setMediaBaseUrl(sc.mediaBaseUrl);
        if (sc?.mediaToken) setMediaToken(sc.mediaToken);
        fetchBootstrap(created);
      };
    },
  });

  appRef.current = app;
  useHostStyles(app, app?.getHostContext());
  const rawDocTheme = useDocumentTheme();
  const hasExplicitDocTheme =
    typeof document !== "undefined" &&
    (document.documentElement.hasAttribute("data-theme") ||
      document.documentElement.classList.contains("dark"));
  const prefersDark =
    typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const hostTheme: "dark" | "light" = hasExplicitDocTheme
    ? rawDocTheme
    : prefersDark
      ? "dark"
      : "light";

  useEffect(() => {
    if (isConnected && app) {
      fetchBootstrap(app);
    }
  }, [isConnected, app, fetchBootstrap]);

  useEffect(() => {
    if (!mediaBaseUrl || !mediaToken) return;
    const es = new EventSource(
      `${mediaBaseUrl}/api/events?token=${encodeURIComponent(mediaToken)}`,
    );
    es.addEventListener("ready", () => setSseConnected(true));
    es.addEventListener("state_changed", () => fetchBootstrap());
    es.addEventListener("workspace_changed", () => fetchBootstrap());
    es.addEventListener("pipeline_progress", () => fetchBootstrap());
    es.onerror = () => setSseConnected(false);
    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [mediaBaseUrl, mediaToken, fetchBootstrap]);

  const callToolAndSync = async (name: string, args: Record<string, unknown>) => {
    if (!app) return null;
    try {
      const res = await app.callServerTool({ name, arguments: args });
      if (res.isError) {
        const txt = res.content?.map((c) => ("text" in c ? c.text : "")).join(" ");
        showNotice(txt || `Tool ${name} failed`);
        return null;
      }
      const sc = res.structuredContent as
        | { state?: StudioState; skills?: SkillEntry[]; workspaceUsage?: WorkspaceBucketUsage[] }
        | undefined;
      if (sc?.state) setStudioState(sc.state);
      if (sc?.skills) setSkills(sc.skills);
      if (sc?.workspaceUsage) setWorkspaceUsage(sc.workspaceUsage);
      return sc ?? {};
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/not found|unknown tool|-32602|-32601/i.test(msg)) {
        showNotice(
          `Video Studio server needs a reload to run ${name}. Click Refresh on video-studio in MCP Servers settings.`,
        );
      } else {
        showNotice(`Action failed (${name}): ${msg}`);
      }
      return null;
    }
  };

  if (error) {
    return (
      <div className="studio-shell" data-surface="auto" data-host-theme={hostTheme} data-resolved-theme={hostTheme} data-accent="antigravity">
        <div className="studio-main">
          <div className="surface-block">Connection error: {error.message}</div>
        </div>
      </div>
    );
  }

  if (!isConnected || !studioState) {
    return (
      <div className="studio-shell" data-surface="auto" data-host-theme={hostTheme} data-resolved-theme={hostTheme} data-accent="antigravity">
        <div className="studio-main">
          <div className="surface-block body-muted">Connecting to Video Studio…</div>
        </div>
      </div>
    );
  }

  const handleRevealFinder = async (relPath: string, isDir?: boolean) => {
    const res = await callToolAndSync("app_reveal_in_finder", {
      relPath,
      ...(isDir ? { isDir: true, createIfMissing: true } : {}),
    });
    if (res) showNotice(`Revealed ${relPath === "." ? studioState.activeWorkspace : relPath} in file manager`);
  };

  const handleCleanWorkspace = async (targets: WorkspaceCleanupBucketId[]) => {
    const res = (await callToolAndSync("app_clean_workspace", {
      targets,
      pruneEmptyProjects: true,
    })) as { freedBytes?: number; removedCount?: number } | null;
    if (res) {
      showNotice(
        `Reset workspace: removed ${res.removedCount ?? 0} item(s), freed ${formatBytesClient(res.freedBytes)}.`,
      );
    }
  };

  const project: ProjectRecord | undefined = studioState.projects[studioState.activeProjectId];
  const openNotesCount = project ? project.annotations.filter((a) => !a.resolved).length : 0;
  const sameThreadBusy = Boolean(studioState.activeChatTask);

  const handleStartChatTask = async (label: string) => {
    setStudioState((prev) =>
      prev ? { ...prev, activeChatTask: { label, startedAt: new Date().toISOString() } } : prev,
    );
    await callToolAndSync("app_set_chat_task", { label });
  };

  const handleClearChatTask = async () => {
    setStudioState((prev) => (prev ? { ...prev, activeChatTask: null } : prev));
    await callToolAndSync("app_set_chat_task", { label: null });
  };
  const resolvedTheme =
    studioState.themeSurface === "auto" ? hostTheme : studioState.themeSurface;

  const setTab = async (tab: StudioTabId) => {
    setStudioState((prev) => (prev ? { ...prev, activeTab: tab } : prev));
    if (project) {
      await callToolAndSync("app_select_project", { projectId: project.id, tab });
    }
  };

  const stepReady: Record<StudioTabId, boolean> = {
    ingest: Boolean(project && (project.rawFiles.length > 0 || project.colorSyncFiles.length > 0)),
    watch: Boolean(project && (project.masterVideos.length > 0 || project.colorSyncFiles.length > 0)),
    storyboard: Boolean(project && project.storyboards.length > 0),
    qc: Boolean(project?.qcReport?.passed),
    publish: Boolean(project && project.thumbnails.length > 0),
  };

  return (
    <div
      className="studio-shell"
      data-surface={studioState.themeSurface}
      data-host-theme={hostTheme}
      data-resolved-theme={resolvedTheme}
      data-accent={studioState.themeAccent}
    >
      <SkillModelBar
        state={studioState}
        project={project}
        skills={skills}
        sseConnected={sseConnected}
        onSelectProject={(projectId) => callToolAndSync("app_select_project", { projectId })}
        onCreateProject={async (id, title, mode) => {
          await callToolAndSync("app_create_project", { id, title, mode });
        }}
        onChangeWorkspace={async (workspacePath) => {
          const res = (await callToolAndSync("app_set_workspace", { workspacePath })) as {
            createdDirs?: string[];
          } | null;
          if (res) {
            const count = res.createdDirs?.length ?? 0;
            showNotice(
              count > 0
                ? `Workspace ready (created ${count} folder${count === 1 ? "" : "s"}).`
                : "Switched workspace and refreshed project list.",
            );
          }
        }}
        onToggleSkill={async (skillId) => {
          if (!project) return;
          const set = new Set(project.selectedSkills);
          if (set.has(skillId)) set.delete(skillId);
          else set.add(skillId);
          await callToolAndSync("app_update_project_config", {
            projectId: project.id,
            selectedSkills: Array.from(set),
          });
        }}
        onApplyPreset={async (preset: SkillPreset) => {
          if (!project) return;
          await callToolAndSync("app_update_project_config", {
            projectId: project.id,
            selectedSkills: preset.skills,
            ...(preset.mode ? { mode: preset.mode } : {}),
          });
          showNotice(`Applied skill preset: ${preset.name}`);
        }}
        onSavePreset={async (name) => {
          if (!project) return;
          await callToolAndSync("app_save_skill_preset", {
            name,
            skills: project.selectedSkills,
            mode: project.mode,
          });
          showNotice(`Saved custom preset "${name}"`);
        }}
        onDeletePreset={async (presetId) => {
          await callToolAndSync("app_delete_skill_preset", { presetId });
        }}
        onRefreshSkills={async () => {
          await callToolAndSync("app_refresh_skills", { includePluginSkills: true });
          showNotice("Rescanned workspace and global skills.");
        }}
        onSetOrchestration={async (executionMode: ExecutionMode, modelProfile: ModelProfile) => {
          if (!project) return;
          await callToolAndSync("app_update_project_config", {
            projectId: project.id,
            executionMode,
            modelProfile,
          });
        }}
        onSetTheme={async (themeSurface?: ThemeSurface, themeAccent?: ThemeAccent) => {
          setStudioState((prev) =>
            prev
              ? {
                  ...prev,
                  ...(themeSurface ? { themeSurface } : {}),
                  ...(themeAccent ? { themeAccent } : {}),
                }
              : prev,
          );
          await callToolAndSync("app_set_theme", {
            ...(themeSurface ? { themeSurface } : {}),
            ...(themeAccent ? { themeAccent } : {}),
          });
        }}
      />

      <nav className="tabs-row" aria-label="Editing workflow">
        {(
          [
            ["ingest", "Ingest", <Upload size={14} key="i" />],
            ["watch", "Watch", <Film size={14} key="w" />],
            ["storyboard", "Storyboard", <Layout size={14} key="s" />],
            ["qc", "QC", <Activity size={14} key="q" />],
            ["publish", "Publish", <Share2 size={14} key="p" />],
          ] as Array<[StudioTabId, string, React.ReactNode]>
        ).map(([id, label, icon]) => (
          <button
            key={id}
            className={`tab-btn ${studioState.activeTab === id ? "active" : ""}`}
            onClick={() => setTab(id)}
          >
            {icon}
            <span>{label}</span>
            {id === "watch" && openNotesCount > 0 ? (
              <span className="tab-count">{openNotesCount}</span>
            ) : (
              <span className={`ready-dot ${stepReady[id] ? "done" : ""}`} />
            )}
          </button>
        ))}
      </nav>

      {studioState.activeChatTask && (
        <div className="toast-bar" role="status">
          <span>
            Running in this chat: <strong>{studioState.activeChatTask.label}</strong> · Same-thread actions paused until complete
          </span>
          <button className="btn btn-sm" onClick={handleClearChatTask}>
            Mark done
          </button>
        </div>
      )}

      {notice && (
        <div className="toast-bar">
          <span>{notice}</span>
          <button className="btn btn-sm btn-ghost" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}

      <main className="studio-main">
        {!project ? (
          <div className="stack-lg">
            <section className="surface-block stack-md">
              <div className="section-header" style={{ marginBottom: 0 }}>
                <h2 className="section-heading">Workspace is fresh and ready</h2>
                <button
                  className="btn btn-sm"
                  onClick={() => handleRevealFinder(".", true)}
                  title="Open workspace folder in Finder"
                >
                  <FolderOpen size={13} /> Open folder
                </button>
              </div>
              <div className="body-muted">
                Active workspace: <span className="path-text">{studioState.activeWorkspace}</span>
              </div>
              <div className="row">
                <input
                  className="input"
                  style={{ flex: "1 1 180px" }}
                  placeholder="New project name (e.g. rag_agents)"
                  value={emptyProjName}
                  onChange={(e) => setEmptyProjName(e.target.value)}
                />
                <select
                  className="select select-compact"
                  value={emptyProjMode}
                  onChange={(e) => setEmptyProjMode(Number(e.target.value) as VideoModeId)}
                >
                  {VIDEO_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.short} · {m.label}
                    </option>
                  ))}
                </select>
                <button
                  className="btn btn-primary"
                  onClick={async () => {
                    const name = emptyProjName.trim() || `project_${Date.now().toString(36)}`;
                    await callToolAndSync("app_create_project", {
                      id: name,
                      title: name,
                      mode: emptyProjMode,
                    });
                    setEmptyProjName("");
                  }}
                >
                  <Plus size={14} /> Start new project
                </button>
              </div>
            </section>

            {workspaceUsage.some((u) => u.fileCount > 0 || u.bytes > 0) && (
              <section className="surface-block stack-md">
                <WorkspaceResetPanel
                  usage={workspaceUsage}
                  onCleanWorkspace={handleCleanWorkspace}
                />
              </section>
            )}
          </div>
        ) : studioState.activeTab === "ingest" ? (
          <IngestTab
            app={app}
            workspaceRoot={studioState.activeWorkspace}
            mediaBaseUrl={mediaBaseUrl}
            mediaToken={mediaToken}
            project={project}
            skills={skills}
            workspaceUsage={workspaceUsage}
            executionMode={studioState.executionMode}
            modelProfile={studioState.modelProfile}
            onRefreshBootstrap={() => fetchBootstrap()}
            onUpdateConfig={async (patch: {
              mode?: VideoModeId;
              applyModeDefaultSkills?: boolean;
              subtitleLang?: string;
            }) => {
              await callToolAndSync("app_update_project_config", {
                projectId: project.id,
                ...patch,
              });
            }}
            onImportLocal={async (sourceAbsPath, targetDir, operation) => {
              const res = await callToolAndSync("app_import_local_file", {
                sourceAbsPath,
                targetDir,
                operation,
                projectId: project.id,
              });
              if (res) showNotice(`Imported file into ${targetDir}/ and probed specs.`);
            }}
            onProbeFiles={async (paths) => {
              await callToolAndSync("app_probe_media", { projectId: project.id, paths });
            }}
            onDeleteAsset={async (relPath) => {
              const res = await callToolAndSync("app_delete_asset", {
                projectId: project.id,
                relPath,
              });
              if (res) showNotice(`Deleted ${relPath}`);
            }}
            onRevealFinder={handleRevealFinder}
            onCleanScratch={async (mode) => {
              const res = (await callToolAndSync("app_clean_scratch", {
                projectId: project.id,
                mode,
              })) as { freedBytes?: number; removedCount?: number } | null;
              if (res) {
                const mb = ((res.freedBytes ?? 0) / (1024 * 1024)).toFixed(1);
                showNotice(`Cleaned ${res.removedCount ?? 0} scratch item(s), freed ${mb} MB.`);
              }
            }}
            onCleanWorkspace={handleCleanWorkspace}
            onWatchFile={(relPath) => {
              callToolAndSync("app_select_project", {
                projectId: project.id,
                tab: "watch",
                videoPath: relPath,
              });
            }}
            onNotice={showNotice}
          />
        ) : studioState.activeTab === "watch" ? (
          <WatchTab
            app={app}
            workspaceRoot={studioState.activeWorkspace}
            mediaBaseUrl={mediaBaseUrl}
            mediaToken={mediaToken}
            project={project}
            activeVideoPath={studioState.activeVideoPath}
            compareVideoPath={studioState.compareVideoPath}
            requestedSeekSec={studioState.requestedSeekSec}
            skills={skills}
            executionMode={studioState.executionMode}
            modelProfile={studioState.modelProfile}
            onSelectVideo={(videoPath, compareVideoPath) => {
              callToolAndSync("app_select_project", {
                projectId: project.id,
                videoPath,
                compareVideoPath,
              });
            }}
            onSaveAnnotation={async (payload: {
              videoPath: string;
              scope?: AnnotationScope;
              timeSec?: number;
              endSec?: number;
              tag: AnnotationTag;
              note: string;
              spatial?: SpatialOverlay;
            }) => {
              await callToolAndSync("app_save_annotation", {
                projectId: project.id,
                ...payload,
              });
            }}
            onToggleResolved={async (annotationId) => {
              await callToolAndSync("app_toggle_annotation_resolved", {
                projectId: project.id,
                annotationId,
              });
            }}
            onDeleteAnnotation={async (annotationId) => {
              await callToolAndSync("app_delete_annotation", {
                projectId: project.id,
                annotationId,
              });
            }}
            onSaveCaptionEdit={async (cap: TimelineCaption, newText: string, newHl: string, videoPath?: string) => {
              await callToolAndSync("app_save_caption_edit", {
                projectId: project.id,
                ...(videoPath ? { videoPath } : {}),
                index: cap.index,
                editStart: cap.s,
                editEnd: cap.e,
                originalText: cap.text,
                newText,
                originalHl: cap.hl,
                newHl,
              });
            }}
            onGoToIngest={() => setTab("ingest")}
            onInspectRangeInQc={(videoPath, startSec, endSec) => {
              setQcInitialRange({ videoPath, startSec, endSec });
              callToolAndSync("app_select_project", {
                projectId: project.id,
                tab: "qc",
                videoPath,
              });
            }}
            onCaptureFrame={async (role, timeSec, videoPath) => {
              if (!mediaBaseUrl) return;
              const resp = await fetch(
                `${mediaBaseUrl}/api/capture-frame?token=${encodeURIComponent(mediaToken)}`,
                {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    "X-Studio-Token": mediaToken,
                  },
                  body: JSON.stringify({
                    projectId: project.id,
                    videoPath,
                    timeSec,
                    role,
                  }),
                },
              );
              if (resp.ok) {
                const j = (await resp.json()) as { relPath: string };
                showNotice(`Saved reference frame: ${j.relPath}`);
                await fetchBootstrap();
              } else {
                showNotice("Failed to capture reference frame.");
              }
            }}
            onCurrentTimeUpdate={setWatchTimeSec}
            onNotice={showNotice}
          />
        ) : studioState.activeTab === "storyboard" ? (
          <StoryboardTab
            app={app}
            workspaceRoot={studioState.activeWorkspace}
            mediaBaseUrl={mediaBaseUrl}
            mediaToken={mediaToken}
            project={project}
            activeStoryboardPath={studioState.activeStoryboardPath}
            skills={skills}
            executionMode={studioState.executionMode}
            modelProfile={studioState.modelProfile}
            onSelectStoryboard={(storyboardPath) => {
              callToolAndSync("app_select_project", {
                projectId: project.id,
                storyboardPath,
              });
            }}
            onLockVariation={async (lockedVariationId) => {
              await callToolAndSync("app_update_project_config", {
                projectId: project.id,
                lockedVariationId,
              });
            }}
            onFinalizeStoryboard={async ({ variationId, footagePath, openInWatch }) => {
              await callToolAndSync("app_update_project_config", {
                projectId: project.id,
                lockedVariationId: variationId,
                ...(footagePath ? { finalizedFootagePath: footagePath } : {}),
              });
              if (openInWatch) {
                await callToolAndSync("app_select_project", {
                  projectId: project.id,
                  tab: "watch",
                  ...(footagePath ? { videoPath: footagePath } : {}),
                  compareVideoPath: "",
                });
              }
            }}
            onSaveBeatDiff={async (variationId, beatKey, originalPlan, updatedPlan) => {
              await callToolAndSync("app_save_beat_diff", {
                projectId: project.id,
                variationId,
                beatKey,
                originalPlan,
                updatedPlan,
              });
              showNotice(`Updated Beat ${beatKey} diff.`);
            }}
            onSaveStoryboardComment={async (payload) => {
              await callToolAndSync("app_save_storyboard_comment", {
                projectId: project.id,
                ...payload,
              });
            }}
            onToggleStoryboardComment={async (commentId) => {
              await callToolAndSync("app_toggle_storyboard_comment_resolved", {
                projectId: project.id,
                commentId,
              });
            }}
            onDeleteStoryboardComment={async (commentId) => {
              await callToolAndSync("app_delete_storyboard_comment", {
                projectId: project.id,
                commentId,
              });
            }}
            onWatchPreview={(relPath) => {
              callToolAndSync("app_select_project", {
                projectId: project.id,
                tab: "watch",
                videoPath: relPath,
                compareVideoPath: "",
              });
            }}
            onNotice={showNotice}
          />
        ) : studioState.activeTab === "qc" ? (
          <QcTab
            app={app}
            workspaceRoot={studioState.activeWorkspace}
            mediaBaseUrl={mediaBaseUrl}
            mediaToken={mediaToken}
            project={project}
            activeVideoPath={studioState.activeVideoPath}
            initialRange={qcInitialRange}
            skills={skills}
            executionMode={studioState.executionMode}
            modelProfile={studioState.modelProfile}
            onSelectVideo={(videoPath) => {
              callToolAndSync("app_select_project", {
                projectId: project.id,
                videoPath,
              });
            }}
            onRunQuickQc={async (videoPath, range) => {
              await callToolAndSync("app_run_quick_qc", {
                projectId: project.id,
                videoPath,
                ...(range?.startSec !== undefined ? { startSec: range.startSec } : {}),
                ...(range?.endSec !== undefined ? { endSec: range.endSec } : {}),
              });
              showNotice(
                range?.startSec !== undefined && range?.endSec !== undefined
                  ? `Completed QC (${range.startSec.toFixed(1)}s–${range.endSec.toFixed(1)}s) on ${videoPath}.`
                  : `Completed automated QC on ${videoPath}.`,
              );
            }}
            onJumpToTimestamp={(videoPath, sec) => {
              callToolAndSync("app_select_project", {
                projectId: project.id,
                tab: "watch",
                videoPath,
                seekSec: sec,
              });
            }}
            onNotice={showNotice}
          />
        ) : (
          <PublishTab
            app={app}
            workspaceRoot={studioState.activeWorkspace}
            mediaBaseUrl={mediaBaseUrl}
            mediaToken={mediaToken}
            project={project}
            activeVideoPath={studioState.activeVideoPath}
            watchTimeSec={watchTimeSec}
            skills={skills}
            executionMode={studioState.executionMode}
            modelProfile={studioState.modelProfile}
            sameThreadBusy={sameThreadBusy}
            activeChatTaskLabel={studioState.activeChatTask?.label}
            onStartSameThreadTask={handleStartChatTask}
            onCaptureFrame={async (role, timeSec, videoPath) => {
              if (!mediaBaseUrl) return;
              const resp = await fetch(
                `${mediaBaseUrl}/api/capture-frame?token=${encodeURIComponent(mediaToken)}`,
                {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    "X-Studio-Token": mediaToken,
                  },
                  body: JSON.stringify({
                    projectId: project.id,
                    videoPath,
                    timeSec,
                    role,
                  }),
                },
              );
              if (resp.ok) {
                const j = (await resp.json()) as { relPath: string };
                showNotice(`Saved ${j.relPath}`);
                await fetchBootstrap();
              } else {
                showNotice("Failed to capture reference frame.");
              }
            }}
            onSavePublishMeta={async (publishMeta: Partial<PublishMeta>) => {
              await callToolAndSync("app_update_project_config", {
                projectId: project.id,
                publishMeta,
              });
              showNotice("Saved publishing draft metadata.");
            }}
            onCreateEditableSvg={async (sourceImageRelPath) => {
              const res = (await callToolAndSync("app_create_editable_svg_from_thumbnail", {
                projectId: project.id,
                ...(sourceImageRelPath ? { sourceImageRelPath } : {}),
              })) as { relPath?: string } | null;
              if (res?.relPath) showNotice(`Created layered SVG: ${res.relPath}`);
              return res?.relPath ?? null;
            }}
            onUpdateLayerMeta={async (patch) => {
              await callToolAndSync("app_update_layer_meta", {
                projectId: project.id,
                ...patch,
              });
            }}
            onRefreshBootstrap={() => fetchBootstrap()}
            onRevealFinder={async (relPath) => {
              await callToolAndSync("app_reveal_in_finder", { relPath });
            }}
            onNotice={showNotice}
          />
        )}
      </main>
    </div>
  );
}
