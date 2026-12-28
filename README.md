<p align="center">
  <img src="assets/logo.png" alt="Antigravity Video Studio" width="112" />
</p>

# Antigravity Video Studio (`video-studio`)

Universal native Antigravity MCP App plugin (`video-studio`) providing an end-to-end editing studio inside Antigravity's side pane (`aux_pane`) and full-page sidebar (`global`), working on macOS, Linux, and Windows.

---

## Quick Install (Auto-Creates Workspace Folders)

```bash
git clone https://github.com/SaadhJawwadh/video-studio-plugin.git
cd video-studio-plugin
npm install
npm run install:plugin -- --workspace ~/VideoStudioWorkspace
```

What `npm run install:plugin` does automatically (without overwriting any existing files):
1. Creates your full video workspace folder structure at `~/VideoStudioWorkspace` (or any custom path you pass to `--workspace`).
2. Links the plugin into `~/.gemini/config/plugins/video-studio`.
3. Checks that built bundles (`dist/`) and `ffmpeg` / `ffprobe` are ready.

Then open Antigravity -> **Customizations / Plugins** and enable **Video Studio**.

---

## Don't Have a Folder Structure Yet?

You **do not** need to create any folders by hand:
- **On installation:** `npm run install:plugin` (or `npm run init-workspace -- --workspace /path/to/MyVideos`) scaffolds all folders safely.
- **On plugin startup:** Opening **Video Studio** for the first time automatically creates `~/VideoStudioWorkspace/` with every required directory if no existing workspace is active.
- **On workspace switch:** Open **Studio -> Switch workspace** inside the plugin header and enter any new or empty folder path — Video Studio creates all subfolders automatically and keeps existing files untouched.

If no projects exist yet, the **Workspace is fresh and ready** screen lets you type a project name, choose an editing mode, click **Start new project**, and drop footage straight into the Ingest tab.

---

## Prerequisites

- **Node.js 20+**
- **FFmpeg & FFprobe** (used for codec probing, waveform peaks, silent-gap analysis, frame capture, and automated QC):
  - **macOS:** `brew install ffmpeg`
  - **Ubuntu / Debian:** `sudo apt install ffmpeg`
  - **Windows:** `winget install Gyan.FFmpeg`

---

## First Project Walkthrough

1. **Open Video Studio**: Click **Video Studio** in the Antigravity sidebar (or click `+` -> **Video Studio** in the side pane).
2. **Start & Upload**: Click **Start new project**, pick a style mode (Opt 1–6), and drag camera clips into **Ingest** (or copy/move from any local path with `~/...` support).
3. **Watch & Annotate**: Play/scrub frames (`J`/`K`/`L`), click or drag directly on the canvas to pin edit comments with frame/raw timestamps, and inspect captions + audio waveforms.
4. **Storyboard, QC & Layer Studio**: Preview HTML storyboards, run automated cadence/LUFS QC, edit layered 9:16 SVGs or thumbnails in **Publish -> Layer & SVG Studio**, and use **Reset workspace** anytime to clear temporary renders for your next project.

---

## Auto-Created Folder Structure Reference

```text
workspace/
├── raw_footage/          # Primary camera recordings (A-roll)
├── assets/
│   ├── broll_clips/      # Pro clips, screen recordings, stock B-roll
│   ├── audio/            # Music beds, standalone voiceovers, SFX
│   ├── graphics/         # Logos, overlays, reusable SVG diagrams
│   └── fonts/            # Custom fonts for HTML / Canvas renderers
├── reference/
│   ├── style/            # Color, lighting & visual moodboards
│   ├── thumbnails/       # Thumbnail & composition references
│   └── scripts/          # Outlines & production notes
├── prompts/              # Reusable prompt templates
├── styles/               # JSON look & style sheets
├── templates/            # Reusable HTML overlays
├── export/
│   └── thumbnails/       # Final videos, storyboards, posters & 9:16 thumbnails
├── scratch/              # Per-project intermediates, frames, masks & build caches
└── tmp/                  # Ephemeral temporary files
```

---

## Using with Claude

```bash
git clone https://github.com/SaadhJawwadh/video-studio-plugin.git
cd video-studio-plugin
npm install
npm run install:claude -- --workspace ~/VideoStudioWorkspace
```

This creates the workspace, adds Claude's instructions and subagents to it (`CLAUDE.md`, `.claude/agents/`), and registers the server in the Claude desktop app's settings after backing them up. Existing files are kept. Then quit and reopen Claude, start a **Code** session in the workspace folder, and ask it to "Open Video Studio".

Use the Code tab rather than an ordinary chat: editing needs file and shell access.

What differs from Antigravity:

- **Prompts and model options** use Claude's subagents and models. Skills come from `~/.claude/skills` and `<workspace>/.claude/skills`.
- **Speech timing** uses a local transcription tool plus measured silence, because Claude cannot hear audio. Install one, such as `whisper`, to use it.
- **Thumbnails** are layered SVGs built from real video frames, not generated images.
- **Side chats** are not available, so those switches are hidden.
- **Storyboard previews** have their files embedded, up to 60 MB, because Claude does not allow framed local addresses. Larger ones open in the browser.

The server picks Claude mode from `VIDEO_STUDIO_HOST=claude`, or from the client's name if that is not set. Everything else keeps the Antigravity behaviour.

---

## Using with Other MCP Clients

Because Video Studio runs over standard MCP (`stdio`) + MCP Apps (`ui://video-studio/app.html`), any MCP-compatible host can point directly to the built server:

```json
{
  "mcpServers": {
    "video-studio": {
      "command": "node",
      "args": ["/path/to/video-studio-plugin/dist/server.mjs", "--data-dir=/path/to/video-studio-data"],
      "env": {
        "VIDEO_STUDIO_DEFAULT_WORKSPACE": "/path/to/VideoStudioWorkspace",
        "VIDEO_STUDIO_MEDIA_PORT": "47821"
      }
    }
  }
}
```

To initialize a standalone workspace folder without linking Antigravity's plugin directory:

```bash
npm run init-workspace -- --workspace /path/to/VideoStudioWorkspace
```

---

## Features

- **5-Tab Studio Pipeline**:
  - **Ingest**: Streaming multi-file uploads via local companion HTTP server (`127.0.0.1:47821`), local file copy/move import, Mode 1–6 selector, asset manager with **Reveal** and safe file deletion, scratch cleanup, and on-demand **Reset workspace**.
  - **Watch**: Frame-accurate playback (`J/K/L`, step frame, speed), direct canvas pin/box/arrow spatial annotation with floating inline comments, **overall video notes** (pacing, tone, color, audio mix) alongside precise timestamp marks, A/B wipe compare, safe-zone overlays, 4-lane visual timeline (50ms RMS waveform, cutaways, clickable captions, foley cues), and inline caption editing.
  - **Storyboard**: Live HTML storyboard preview paired with beat diff editor and inline comments.
  - **QC**: Stage progress bar, automated `ffprobe` cadence (`badDt`, B-frames, `PTS != DTS`), 1s peak bitrate & `ebur128` LUFS scorecard, anomaly timestamps, and 3-slice audio QC player.
  - **Publish & Layer Studio**: Reference frame capture, 9:16 thumbnail inspector with IG 3:4 / 4:5 crop masks, YouTube `>`/`<` linter, and live **Layer & SVG Studio**.
- **Dynamic Skill Selector & Orchestration**: Scans workspace (`skills/`, `.agents/skills/`) and global (`~/.gemini/config/skills/`) skills with saveable presets and Single/Turbo orchestration modes.
- **Adaptive Antigravity Design System**: Google Sans typography (`tabular-nums`), automatic host light/dark sync (`auto | dark | light`), and 7 selectable accent themes.

---

## Development

```bash
npm install
npm run typecheck
npm run build
```
