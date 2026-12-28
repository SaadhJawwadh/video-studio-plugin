import type { App } from "@modelcontextprotocol/ext-apps/react";
import type {
  ExecutionMode,
  ModelProfile,
  ProjectRecord,
  SkillEntry,
  ThemeAccent,
  ThemeSurface,
  TimelineSegment,
  VideoModeId,
} from "./types";
import { isClaudeHost } from "./host";

export const VIDEO_MODES: Array<{ id: VideoModeId; short: string; label: string; desc: string }> = [
  {
    id: 1,
    short: "Opt 1",
    label: "Editorial Light Cutaway",
    desc: "Alternating full-screen speaker and gallery B-roll diagrams",
  },
  {
    id: 2,
    short: "Opt 2",
    label: "Split-Stage Screen Tutorial",
    desc: "Top demo stage + waist-up camera feed for live software walkthroughs",
  },
  {
    id: 3,
    short: "Opt 3",
    label: "Sculptural 3D & Hybrid",
    desc: "Three.js lemo-opuscar 3D scenes or 5-style hybrid infographics",
  },
  {
    id: 4,
    short: "Opt 4",
    label: "Wall Sketch / Cobalt CAD",
    desc: "Multiply wall drawings with occlusion or SVG architectural blueprints",
  },
  {
    id: 5,
    short: "Opt 5",
    label: "Music & Lyric Story",
    desc: "Beat-synced cinema cuts, CoreText Tamil/English lyrics, floating player",
  },
  {
    id: 6,
    short: "Opt 6",
    label: "Documentary & Interview",
    desc: "Natural emotional pacing, 35mm grain, -16 LUFS warm mix",
  },
];

export const ANNOTATION_TAGS: Array<{ id: string; label: string; color: string }> = [
  { id: "general", label: "Overall / General", color: "#64748b" },
  { id: "cut", label: "Cut / Trim", color: "#ef4444" },
  { id: "hide_broll", label: "Hide in B-Roll", color: "#f97316" },
  { id: "diagram", label: "Diagram / Visual", color: "#10b981" },
  { id: "caption", label: "Caption Fix", color: "#38bdf8" },
  { id: "audio", label: "Audio / Foley", color: "#a855f7" },
  { id: "zoom", label: "Zoom / Reframe", color: "#eab308" },
  { id: "glitch", label: "Glitch / Stutter", color: "#f43f5e" },
];

export const THEME_ACCENTS: Array<{ id: ThemeAccent; label: string; swatch: string }> = [
  { id: "antigravity", label: "Platform (Auto)", swatch: "var(--vs-accent-fill)" },
  { id: "orange", label: "Studio Orange", swatch: "#EA580C" },
  { id: "amber", label: "Cinema Amber", swatch: "#D97706" },
  { id: "cobalt", label: "Cobalt CAD", swatch: "#2563EB" },
  { id: "emerald", label: "Editorial Emerald", swatch: "#0D7C66" },
  { id: "crimson", label: "Cinema Rose", swatch: "#E11D48" },
  { id: "mono", label: "Graphite Mono", swatch: "#64748B" },
];

export const THEME_SURFACES: Array<{ id: ThemeSurface; label: string }> = [
  { id: "auto", label: "Platform (Auto)" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
];

export function formatBytesClient(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : val >= 100 ? 0 : 1)} ${units[idx]}`;
}

export function fmtTimecode(sec?: number): string {
  if (sec === undefined || !Number.isFinite(sec) || sec < 0) return "00:00.000";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.round((sec - Math.floor(sec)) * 1000);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

export function fmtShortTime(sec?: number): string {
  if (sec === undefined || !Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function mediaUrl(baseUrl: string, token: string, relPath?: string): string {
  if (!baseUrl || !relPath) return "";
  const encoded = relPath
    .split("/")
    .map((p) => encodeURIComponent(p))
    .join("/");
  return `${baseUrl}/ws/${encoded}?token=${encodeURIComponent(token)}`;
}

export function mapEditToRawClient(editSec: number, segments: TimelineSegment[]): number | undefined {
  for (const s of segments) {
    if (editSec >= s.edit_start && editSec <= s.edit_end) {
      return s.raw_start + (editSec - s.edit_start) * (s.speed || 1);
    }
  }
  return undefined;
}

const CLAUDE_ROUTING: Record<ModelProfile, string> = {
  auto_orchestrator: "Use the current model, including for subagents.",
  smart: "Plan and check with the current model; run parallel subagents on Sonnet.",
  inherit: "Use the current model for everything.",
  fast: "Run subagents on Haiku for quick drafts.",
};

/** Claude rejects ui/message text over 8,000 characters. */
const CLAUDE_MESSAGE_LIMIT = 8000;

export function fitClaudeMessage(brief: string): string {
  if (brief.length <= CLAUDE_MESSAGE_LIMIT) return brief;
  const tail =
    "\n\n[Shortened to fit. Call get_pending_annotations for this project to read every note in full before editing.]";
  return brief.slice(0, CLAUDE_MESSAGE_LIMIT - tail.length) + tail;
}

export function modelProfileLabel(profile: ModelProfile): string {
  if (isClaudeHost()) {
    if (profile === "auto_orchestrator") return "Auto (current Claude model; subagents when useful)";
    if (profile === "smart") return "Smart (current model plans and checks; Sonnet subagents do parallel work)";
    if (profile === "inherit") return "Current Claude model for everything";
    return "Fast draft (Haiku subagents)";
  }
  if (profile === "auto_orchestrator") {
    return "Auto (Follow Active Orchestrator; fallback Neon plan/verify + HydraGen workers)";
  }
  if (profile === "smart") return "Smart (Neon Plan/Verify + HydraGen/Flash Workers)";
  if (profile === "inherit") return "All Neon (Active Inherit)";
  return "Fast Draft (Flash / HydraGen)";
}

export function buildAgentBrief(
  workspaceRoot: string,
  project: ProjectRecord,
  allSkills: SkillEntry[],
  executionMode: ExecutionMode,
  modelProfile: ModelProfile,
  actionInstruction: string,
): string {
  const modeInfo = VIDEO_MODES.find((m) => m.id === project.mode);
  const skillLines = project.selectedSkills.flatMap((id) => {
    const found = allSkills.find((s) => s.id === id);
    if (found) return [`- ${found.name} (${found.skillMdPath})`];
    // Mode defaults name Antigravity skills that may not exist here; don't send Claude looking for them.
    return isClaudeHost() ? [] : [`- ${id}`];
  });

  if (isClaudeHost()) {
    return [
      `[Video Studio Action · Project: ${project.id}]`,
      `Workspace: ${workspaceRoot}`,
      `Mode: Option ${project.mode} (${modeInfo?.label ?? ""}) | Subtitles: ${project.subtitleLang}`,
      `Execution: ${
        executionMode === "turbo"
          ? "Run independent work (audio slices, storyboard variants, QC + thumbnail + copy) in parallel subagents if you have them, otherwise in order. Never parallelize ColorSync conversion, base cuts, full renders or caption sync."
          : "Work through the steps in order, without subagents."
      }`,
      `Models: ${CLAUDE_ROUTING[modelProfile]}`,
      ...(skillLines.length ? ["Selected skills (read and apply):", ...skillLines] : []),
      "",
      actionInstruction,
    ].join("\n");
  }

  const routingRule =
    modelProfile === "auto_orchestrator"
      ? "Follow Antigravity's active Orchestrator mode automatically if selected; otherwise use Neon (inherit/pro) for planning & verification and HydraGen/Flash (model='flash') for parallel workers."
      : modelProfile === "smart"
        ? "Orchestrator/Planner/Verifier = Neon (inherit/pro); Parallel Workers = HydraGen/Flash (model='flash')."
        : modelProfile === "inherit"
          ? "Use active inherited model across planning, verification, and any subagents."
          : "Use fast worker tier (flash) where supported.";

  return [
    `[Video Studio Action · Project: ${project.id}]`,
    `Workspace: ${workspaceRoot}`,
    `Mode: Option ${project.mode} (${modeInfo?.label ?? ""}) | Subtitles: ${project.subtitleLang}`,
    `Execution: ${executionMode === "turbo" ? "Turbo Parallel (parallelize audio grounding, storyboard variants, and QC+Thumbnail+Copy sprint; keep avconvert/1.00x base/full-render/sync single-threaded)" : "Single-Agent Sequential"}`,
    `Model Routing: ${routingRule}`,
    `Selected Skills (read & apply):`,
    ...(skillLines.length ? skillLines : ["- (configure workspace or global video skills in Studio settings)"]),
    "",
    actionInstruction,
  ].join("\n");
}

export async function dispatchToAgent(
  app: App | null,
  brief: string,
  options?: { newConversation?: boolean; onNotice?: (msg: string) => void },
): Promise<{ sent: boolean; backgroundId?: string }> {
  const claude = isClaudeHost();
  const caps = app?.getHostCapabilities();
  if (app && caps?.message) {
    try {
      const payload: Record<string, unknown> = {
        role: "user",
        content: [{ type: "text", text: claude ? fitClaudeMessage(brief) : brief }],
      };
      if (options?.newConversation && !claude) {
        payload._meta = { "com.google.antigravity/message": { target: "new" } };
      }
      const res = await app.sendMessage(payload as Parameters<App["sendMessage"]>[0]);
      if (!res?.isError) {
        const meta = (res as { _meta?: { "com.google.antigravity/message"?: { conversationId?: string } } })._meta;
        const cid = meta?.["com.google.antigravity/message"]?.conversationId;
        options?.onNotice?.(
          claude
            ? "Passed to Claude. If it is waiting in the message box, press Enter to send it."
            : cid
            ? `Started side chat (${cid.slice(0, 8)}…) — results will sync live into Video Studio.`
            : options?.newConversation
              ? "Dispatched to side chat — results will sync live into Video Studio."
              : "Dispatched brief to active Antigravity conversation.",
        );
        return { sent: true, backgroundId: cid };
      }
    } catch {
      // Fallback to clipboard below
    }
  }

  try {
    await navigator.clipboard.writeText(brief);
    options?.onNotice?.(
      claude
        ? "Couldn't send this to the chat, so it was copied. Paste it into the message box."
        : "Host view cannot send chat messages directly — brief copied to clipboard! Paste into chat or open Video Studio in the Side Pane.",
    );
  } catch {
    options?.onNotice?.(
      claude
        ? "Couldn't send or copy this. Ask Claude in the chat to check your Video Studio notes."
        : "Copy failed — open Video Studio in the Side Pane to message the agent directly.",
    );
  }
  return { sent: false };
}

export async function attachStudioContextPill(
  app: App | null,
  label: string,
  text: string,
  onNotice?: (msg: string) => void,
): Promise<boolean> {
  const caps = app?.getHostCapabilities();
  if (!app || !caps?.updateModelContext) {
    try {
      await navigator.clipboard.writeText(text);
      onNotice?.(
        isClaudeHost()
          ? "Notes copied. Paste them into your next message."
          : "Context pills require Side Pane — notes copied to clipboard instead.",
      );
    } catch {
      onNotice?.(
        isClaudeHost()
          ? "Couldn't attach or copy these notes. Ask Claude to check your Video Studio notes."
          : "Context pills require opening Video Studio in the Side Pane.",
      );
    }
    return false;
  }
  await app.updateModelContext({
    content: [
      {
        type: "text",
        text,
        _meta: { "com.google.antigravity/ui": { label } },
      } as unknown as { type: "text"; text: string },
    ],
  });
  onNotice?.(`Attached pill: "${label}" — speak or type your next message to apply.`);
  return true;
}

export interface PublishTimeSlot {
  id: string;
  value: string;
  label: string;
  reason: string;
}

export function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Local";
  } catch {
    return "Local";
  }
}

export function formatLocalDateTimeInput(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

export function offsetLocalDateTime(isoLocal: string, addHours: number): string {
  const m = isoLocal.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return isoLocal;
  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    0,
    0,
  );
  d.setMinutes(d.getMinutes() + Math.round(addHours * 60));
  return formatLocalDateTimeInput(d);
}

export function getRecommendedPublishSlots(
  platform: "youtube" | "facebook",
  now = new Date(),
): PublishTimeSlot[] {
  const windows =
    platform === "youtube"
      ? [
          { h: 19, m: 0, reason: "Evening peak" },
          { h: 12, m: 30, reason: "Lunch break" },
          { h: 21, m: 0, reason: "Late prime" },
          { h: 9, m: 0, reason: "Morning feed" },
        ]
      : [
          { h: 20, m: 0, reason: "Evening prime" },
          { h: 15, m: 0, reason: "Afternoon boost" },
          { h: 12, m: 0, reason: "Lunch scroll" },
          { h: 10, m: 0, reason: "Next morning" },
        ];

  const minLeadMs = 30 * 60 * 1000;
  const slots = windows.map((w, idx) => {
    const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), w.h, w.m, 0, 0);
    let dayLabel = "Today";
    if (candidate.getTime() - now.getTime() < minLeadMs) {
      candidate.setDate(candidate.getDate() + 1);
      dayLabel = "Tomorrow";
    }
    const hour12 = candidate.getHours() % 12 || 12;
    const ampm = candidate.getHours() >= 12 ? "PM" : "AM";
    const mins = String(candidate.getMinutes()).padStart(2, "0");
    return {
      id: `${platform}-${idx}`,
      value: formatLocalDateTimeInput(candidate),
      label: `${dayLabel} · ${hour12}:${mins} ${ampm}`,
      reason: w.reason,
      ts: candidate.getTime(),
    };
  });

  slots.sort((a, b) => a.ts - b.ts);
  return slots.map(({ ts: _ts, ...rest }) => rest);
}
