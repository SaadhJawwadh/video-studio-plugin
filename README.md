<p align="center">
  <img src="assets/logo.png" alt="Antigravity Video Studio" width="112" />
</p>

# Antigravity Video Studio (`video-studio`)

Native Antigravity MCP App plugin (`video-studio`) providing an end-to-end editing studio inside Antigravity's side pane (`aux_pane`) and full-page sidebar (`global`), tailored for 9:16 and multi-format video production workflows.

## Features

- **5-Tab Studio Pipeline**:
  - **Ingest**: Drag-and-drop streaming upload via a local loopback companion media server (`127.0.0.1:47821`), Finder copy/move import, Mode 1–6 workflow selection, workspace asset manager with **Reveal in Finder** and safe file deletion, temp scratch cache cleanup, and an on-demand **Reset workspace** panel to clear raw clips, exports, scratch builds, and temp caches while preserving plugin files, skills, scripts, fonts, and SFX.
  - **Watch**: Frame-accurate playback (`J/K/L`, step frame, speed), always-ready direct on-canvas pin/box/arrow spatial annotation with immediate floating inline comments, A/B wipe compare, safe-zone overlays, 4-lane visual timeline (50ms RMS waveform + `< -33 dB` silences, A/B cutaways, clickable captions, foley cues), and inline caption editing.
  - **Storyboard**: Live sandboxed HTML storyboard preview (`export/*_storyboard.html`) paired with companion JSON beat plans, beat diff editor, and inline storyboard commenting.
  - **QC**: Pipeline stage progress bar, automated `ffprobe` cadence (`badDt`, B-frames, `PTS != DTS`), 1s peak bitrate & `ebur128` LUFS scorecard, click-to-seek anomaly jumps, 3-slice rendered audio QC player, and contact sheet zoom viewer.
  - **Publish & Layer Studio**: 1-click speaker/B-roll reference frame capture, 9:16 thumbnail inspector with IG 3:4 / 4:5 crop masks, YouTube `>`/`<` linter, and **Layer & SVG Studio** for Nano Banana 3 layered SVG edits, live vector text/transform inspection, mask PNG painting (`edit_mask.png`), and 1080×1920 PNG/JPEG export.
- **Dynamic Skill Selector & Orchestration**: Scans workspace (`skills/`, `.agents/skills/`) and global (`~/.gemini/config/skills/`) skills with saveable presets, Single-Agent or Turbo Parallel dispatch, and automatic adherence to Antigravity Orchestrator mode (`auto_orchestrator`).
- **Adaptive Antigravity Design System**: Google Sans typography (`tabular-nums`), automatic light/dark host surface sync (`auto | dark | light`), and 7 selectable accent themes defaulting to Studio Orange.

## Supported Workspace Layout

```text
workspace/
├── raw_footage/          # Primary camera recordings (A-roll)
├── assets/
│   ├── broll_clips/      # Pro clips, screen recordings, B-roll
│   ├── audio/            # Music beds, voiceovers, SFX
│   └── graphics/         # Logos, overlays, SVGs
├── reference/
│   ├── style/            # Color, lighting & visual moodboards
│   ├── thumbnails/       # Thumbnail & composition references
│   └── scripts/          # Outlines & production notes
├── prompts/              # Reusable prompt templates
├── styles/               # JSON look & style sheets
├── templates/            # Reusable HTML overlays
├── export/               # Storyboards, masters, thumbnails
└── scratch/              # Per-project ColorSync, frames, masks & build caches
```

## Installation in Antigravity

Symlink or clone the built plugin directory into `~/.gemini/config/plugins/video-studio`:

```bash
ln -sfn /path/to/video-studio-plugin ~/.gemini/config/plugins/video-studio
```

Then enable **Video Studio** inside Antigravity **Customizations / Plugins**.

## Development

```bash
npm install
npm run typecheck
npm run build
```
