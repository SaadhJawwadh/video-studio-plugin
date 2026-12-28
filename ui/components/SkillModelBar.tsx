import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Cpu,
  FolderOpen,
  Layers,
  Palette,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import type {
  ExecutionMode,
  ModelProfile,
  ProjectRecord,
  SkillEntry,
  SkillPreset,
  StudioState,
  ThemeAccent,
  ThemeSurface,
} from "../types";
import {
  THEME_ACCENTS,
  THEME_SURFACES,
  VIDEO_MODES,
  modelProfileLabel,
} from "../utils";
import { forHost, isClaudeHost } from "../host";

interface SkillModelBarProps {
  state: StudioState;
  project?: ProjectRecord;
  skills: SkillEntry[];
  sseConnected: boolean;
  onSelectProject: (id: string) => void;
  onCreateProject: (id: string, title: string, mode: number) => Promise<void>;
  onChangeWorkspace: (path: string) => Promise<void>;
  onToggleSkill: (skillId: string) => Promise<void>;
  onApplyPreset: (preset: SkillPreset) => Promise<void>;
  onSavePreset: (name: string) => Promise<void>;
  onDeletePreset: (id: string) => Promise<void>;
  onRefreshSkills: () => Promise<void>;
  onSetOrchestration: (executionMode: ExecutionMode, modelProfile: ModelProfile) => Promise<void>;
  onSetTheme: (themeSurface?: ThemeSurface, themeAccent?: ThemeAccent) => Promise<void>;
}

export const SkillModelBar: React.FC<SkillModelBarProps> = ({
  state,
  project,
  skills,
  sseConnected,
  onSelectProject,
  onCreateProject,
  onChangeWorkspace,
  onToggleSkill,
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
  onRefreshSkills,
  onSetOrchestration,
  onSetTheme,
}) => {
  const [configOpen, setConfigOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [wsInput, setWsInput] = useState(state.activeWorkspace);
  const [newId, setNewId] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newMode, setNewMode] = useState(1);
  const [search, setSearch] = useState("");
  const [showPluginSkills, setShowPluginSkills] = useState(false);
  const [presetName, setPresetName] = useState("");
  const themePopRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setWsInput(state.activeWorkspace);
  }, [state.activeWorkspace]);

  useEffect(() => {
    if (!themeOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (themePopRef.current && !themePopRef.current.contains(e.target as Node)) {
        setThemeOpen(false);
      }
    };
    window.addEventListener("mousedown", onDocClick);
    return () => window.removeEventListener("mousedown", onDocClick);
  }, [themeOpen]);

  const projectsList = useMemo(
    () => Object.values(state.projects).sort((a, b) => a.title.localeCompare(b.title)),
    [state.projects],
  );

  const selectedSet = useMemo(() => new Set(project?.selectedSkills ?? []), [project?.selectedSkills]);

  const filteredSkills = useMemo(() => {
    const q = search.trim().toLowerCase();
    return skills.filter((s) => {
      if (!showPluginSkills && s.source === "plugin") return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
      );
    });
  }, [skills, search, showPluginSkills]);

  const grouped = useMemo(
    () => ({
      workspace: filteredSkills.filter((s) => s.source === "workspace"),
      global: filteredSkills.filter((s) => s.source === "global"),
      plugin: filteredSkills.filter((s) => s.source === "plugin"),
    }),
    [filteredSkills],
  );

  const currentAccent = THEME_ACCENTS.find((a) => a.id === state.themeAccent) ?? THEME_ACCENTS[0];

  return (
    <>
      <header className="studio-topbar">
        <div className="topbar-left">
          <span
            className="brand-mark"
            title={sseConnected ? "Live workspace sync active" : "Reconnecting workspace sync"}
          >
            <svg
              className="brand-logo-svg"
              viewBox="0 0 256 256"
              fill="none"
              aria-hidden="true"
            >
              <rect x="16" y="16" width="224" height="224" rx="48" fill="#141B26" stroke="#475569" strokeWidth="6" />
              <path d="M90 74L174 128L90 182V74Z" stroke="#F97316" strokeWidth="22" strokeLinejoin="round" />
              <rect x="52" y="121" width="152" height="14" rx="7" fill="#FEF3C7" stroke="#EA580C" strokeWidth="3" />
              <path d="M170 60L175 73L188 78L175 83L170 96L165 83L152 78L165 73L170 60Z" fill="#F8FAFC" />
            </svg>
            Video Studio
          </span>

          <select
            className="select select-compact project-select"
            value={state.activeProjectId}
            onChange={(e) => onSelectProject(e.target.value)}
            aria-label="Active project"
          >
            {projectsList.length === 0 ? (
              <option value="">No project yet</option>
            ) : (
              projectsList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))
            )}
          </select>

          <button
            className="btn btn-sm btn-ghost"
            onClick={() => setNewOpen((v) => !v)}
            title="New project"
            aria-label="Create project"
          >
            <Plus size={14} />
          </button>
        </div>

        <div className="topbar-right">
          <div className="popover-anchor" ref={themePopRef}>
            <button
              className="btn btn-sm"
              onClick={() => setThemeOpen((v) => !v)}
              title="Customize theme & accent color"
            >
              <span
                className="swatch-dot"
                style={{
                  background:
                    state.themeAccent === "antigravity"
                      ? "var(--vs-accent-fill)"
                      : currentAccent.swatch,
                }}
              />
              <Palette size={13} />
              Theme
            </button>

            {themeOpen && (
              <div className="popover-menu stack-md">
                {(state.themeSurface !== "auto" || state.themeAccent !== "antigravity") && (
                  <button
                    className="btn btn-sm"
                    style={{ width: "100%", justifyContent: "center" }}
                    onClick={() => onSetTheme("auto", "antigravity")}
                  >
                    Reset to platform theme
                  </button>
                )}
                <div>
                  <div className="muted" style={{ fontWeight: 600, marginBottom: 6 }}>
                    Surface
                  </div>
                  <div className="segmented" style={{ width: "100%" }}>
                    {THEME_SURFACES.map((sf) => (
                      <button
                        key={sf.id}
                        className={`seg-btn ${state.themeSurface === sf.id ? "active" : ""}`}
                        style={{ flex: 1, justifyContent: "center" }}
                        onClick={() => onSetTheme(sf.id, undefined)}
                      >
                        {sf.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="muted" style={{ fontWeight: 600, marginBottom: 6 }}>
                    Accent color
                  </div>
                  <div className="swatch-grid">
                    {THEME_ACCENTS.map((ac) => (
                      <button
                        key={ac.id}
                        className={`swatch-item ${state.themeAccent === ac.id ? "active" : ""}`}
                        onClick={() => onSetTheme(undefined, ac.id)}
                      >
                        <span className="swatch-dot" style={{ background: ac.swatch }} />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {ac.label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            className="btn btn-sm"
            onClick={() => setConfigOpen(true)}
            title="Configure skills, workspace, and multi-agent engine"
          >
            {state.executionMode === "turbo" ? (
              <Zap size={13} color="var(--vs-accent-text)" />
            ) : (
              <SlidersHorizontal size={13} />
            )}
            Studio ({project?.selectedSkills.length ?? 0})
          </button>
        </div>
      </header>

      {newOpen && (
        <div
          style={{
            padding: "9px 14px",
            background: "var(--vs-surface)",
            borderBottom: "1px solid var(--vs-border)",
          }}
          className="row"
        >
          <input
            className="input"
            placeholder="Project ID (e.g. rag_agents)"
            value={newId}
            onChange={(e) => setNewId(e.target.value)}
          />
          <input
            className="input"
            placeholder="Project title"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
          />
          <select
            className="select"
            value={newMode}
            onChange={(e) => setNewMode(Number(e.target.value))}
          >
            {VIDEO_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.short} · {m.label}
              </option>
            ))}
          </select>
          <button
            className="btn btn-sm btn-primary"
            onClick={async () => {
              if (!newId.trim() && !newTitle.trim()) return;
              const derived = newId.trim() || newTitle.trim();
              await onCreateProject(derived, newTitle.trim() || derived, newMode);
              setNewId("");
              setNewTitle("");
              setNewOpen(false);
            }}
          >
            Create project
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => setNewOpen(false)}>
            Cancel
          </button>
        </div>
      )}

      {configOpen && (
        <div className="drawer-backdrop" onClick={() => setConfigOpen(false)}>
          <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div className="studio-topbar">
              <div className="topbar-left">
                <Layers size={15} color="var(--vs-accent-text)" />
                <strong style={{ fontSize: 15 }}>Skills, Engine &amp; Workspace</strong>
              </div>
              <div className="topbar-right">
                <button className="btn btn-sm" onClick={onRefreshSkills}>
                  <RefreshCw size={12} /> Rescan skills
                </button>
                <button className="btn btn-sm btn-ghost" onClick={() => setConfigOpen(false)}>
                  <X size={14} /> Close
                </button>
              </div>
            </div>

            <div style={{ padding: 14, overflowY: "auto" }} className="stack-lg">
              {/* Workspace & Orchestration Engine */}
              <div className="stack-md">
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span className="section-heading">
                    <Cpu size={14} color="var(--vs-accent-text)" /> Execution &amp; model routing
                  </span>
                  <div className="segmented">
                    <button
                      className={`seg-btn ${state.executionMode === "single" ? "active" : ""}`}
                      onClick={() => onSetOrchestration("single", state.modelProfile)}
                    >
                      Single agent
                    </button>
                    <button
                      className={`seg-btn ${state.executionMode === "turbo" ? "active" : ""}`}
                      onClick={() => onSetOrchestration("turbo", state.modelProfile)}
                    >
                      Turbo parallel
                    </button>
                  </div>
                </div>

                <select
                  className="select"
                  value={state.modelProfile}
                  onChange={(e) =>
                    onSetOrchestration(state.executionMode, e.target.value as ModelProfile)
                  }
                >
                  <option value="auto_orchestrator">
                    {forHost({
                      claude: "Auto (current Claude model)",
                      antigravity: "Auto (Follow active Orchestrator; fallback Neon plan/verify + HydraGen workers)",
                    })}
                  </option>
                  <option value="smart">
                    {forHost({
                      claude: "Smart (current model plans, Sonnet does parallel work)",
                      antigravity: "Smart explicit (Neon plan/verify + HydraGen/Flash parallel workers)",
                    })}
                  </option>
                  <option value="inherit">
                    {forHost({ claude: "Current Claude model for everything", antigravity: "All active model (Neon / Inherit)" })}
                  </option>
                  <option value="fast">
                    {forHost({ claude: "Fast draft (Haiku)", antigravity: "Fast draft (Flash / HydraGen)" })}
                  </option>
                </select>
                <div className="muted" title={modelProfileLabel(state.modelProfile)}>
                  {state.modelProfile === "auto_orchestrator"
                    ? forHost({
                        claude: "Uses the Claude model you picked for this chat, including for any parallel work.",
                        antigravity:
                          "Automatically respects Antigravity's Orchestrator mode when selected; otherwise uses Neon for planning/QC verification and HydraGen/Flash for parallel workers.",
                      })
                    : state.executionMode === "turbo"
                      ? "Parallelizes audio slice grounding, storyboard variants, and QC+Thumbnail+Copy sprint; keeps ColorSync, 1.00x base cuts, and full renders single-threaded."
                      : "Runs editing steps sequentially in the current conversation."}
                </div>

                <div className="row">
                  <FolderOpen size={14} color="var(--vs-text-2)" />
                  <input
                    className="input path-text"
                    style={{ flex: 1 }}
                    value={wsInput}
                    onChange={(e) => setWsInput(e.target.value)}
                    aria-label="Workspace path"
                  />
                  <button
                    className="btn btn-sm"
                    onClick={() => onChangeWorkspace(wsInput)}
                  >
                    Switch workspace
                  </button>
                </div>
              </div>

              <div style={{ borderTop: "1px solid var(--vs-border)", paddingTop: 12 }} className="stack-md">
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span className="section-heading">
                    Dynamic skill selector ({selectedSet.size} active)
                  </span>
                </div>

                <div className="row">
                  {state.skillPresets.map((preset) => (
                    <span key={preset.id} className="row" style={{ gap: 2 }}>
                      <button
                        className="btn btn-sm"
                        onClick={() => onApplyPreset(preset)}
                        title={preset.skills.join(", ")}
                      >
                        {preset.name}
                      </button>
                      {!preset.builtIn && (
                        <button
                          className="btn btn-sm btn-danger-soft"
                          onClick={() => onDeletePreset(preset.id)}
                          title="Delete preset"
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </span>
                  ))}
                </div>

                <div className="row">
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    placeholder="Save active skills as preset..."
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                  />
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={!presetName.trim()}
                    onClick={async () => {
                      await onSavePreset(presetName.trim());
                      setPresetName("");
                    }}
                  >
                    <Save size={12} /> Save preset
                  </button>
                </div>

                <div className="row">
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    placeholder="Filter skills (lemo-opuscar, visual-explainer, reanimate)..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  {!isClaudeHost() && (
                    <label className="row muted" style={{ cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={showPluginSkills}
                        onChange={(e) => setShowPluginSkills(e.target.checked)}
                      />
                      Include plugin skills
                    </label>
                  )}
                </div>

                {(
                  [
                    ["Workspace video skills", grouped.workspace],
                    [
                      forHost({
                        claude: "Your Claude skills (~/.claude/skills)",
                        antigravity: "Global skills (~/.gemini/config/skills)",
                      }),
                      grouped.global,
                    ],
                    ...(showPluginSkills ? ([["Plugin skills", grouped.plugin]] as const) : []),
                  ] as Array<[string, SkillEntry[]]>
                ).map(([groupTitle, list]) => (
                  <div key={groupTitle} className="stack-sm">
                    <div className="muted" style={{ fontWeight: 700 }}>
                      {groupTitle} ({list.length})
                    </div>
                    {list.length === 0 ? (
                      <div className="muted">No matching skills.</div>
                    ) : (
                      <div className="grid-2">
                        {list.map((sk) => {
                          const checked = selectedSet.has(sk.id);
                          return (
                            <label
                              key={sk.id}
                              className={`mode-option ${checked ? "active" : ""}`}
                              style={{ alignItems: "center" }}
                            >
                              <div className="row" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => onToggleSkill(sk.id)}
                                  style={{ marginTop: 3 }}
                                />
                                <div>
                                  <div style={{ fontWeight: 600 }}>{sk.name}</div>
                                  <div
                                    className="muted"
                                    style={{
                                      display: "-webkit-box",
                                      WebkitLineClamp: 2,
                                      WebkitBoxOrient: "vertical",
                                      overflow: "hidden",
                                    }}
                                  >
                                    {sk.description}
                                  </div>
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
