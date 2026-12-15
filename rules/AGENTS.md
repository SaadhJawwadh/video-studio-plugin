# Video Studio Plugin Rules

When working on any video editing, storyboard, QC, thumbnail, or publishing task while the **Video Studio** plugin (`video-studio`) is active:

1. **Keep Video Studio Synced:**
   - Call `open_video_studio` when starting or focusing a video project so the side pane reflects the active workspace and project.
   - Push milestone updates with `update_pipeline_stage` (`audit`, `colorsync`, `storyboard`, `base_cut`, `render`, `mix`, `encode`, `qc`).
   - Whenever an HTML storyboard (`export/*_storyboard.html`) is created or updated, call `load_storyboard` immediately so it auto-reloads inside the Storyboard Gate tab.
   - After rendering or auditing a video, call `load_qc_report` with full cadence/freeze/bitrate/LUFS metrics and any flagged anomaly timestamps.
   - When generating thumbnail hook headlines or YouTube Shorts / Facebook Reels copy options (especially when triggered via **HydraGen: Suggest & fill** or **HydraGen hooks**), run `video-publishing-packager` on the HydraGen fast worker tier (`Model: "flash"`) when requested and call `set_publish_draft` so all options and auto-filled fields appear live in the Publish tab.
   - Thumbnail generation (`Generate thumbnail`, Layer & SVG actions) and caption/copy/hook generation (`HydraGen hooks`, `HydraGen: Suggest & fill`) share the active chat thread by default (running sequentially one at a time in the same thread, or optionally in a new side chat) and may delegate to `video-publishing-packager` / `image-generator` subagents, pushing outputs live via `register_layered_asset` / `set_publish_draft`.
   - When YouTube Shorts or Facebook Reels scheduling is requested (`ytPublishMode === "schedule"` or `fbPublishMode === "schedule"`), set the exact local date/time in YouTube Studio / Facebook Reels (`ytScheduledAt` / `fbScheduledAt`) and verify the scheduled time before confirming.

2. **Resolve Annotations, Storyboard Comments & Inline Diffs Precisely:**
   - Whenever the user references Video Studio marks, overall video notes, storyboard feedback, or context pills, call `get_pending_annotations` first to retrieve overall video notes (`overallNotes`), exact Edit + Raw timestamps, `1080x1920` spatial `(x, y, w, h)` pin/box/arrow coordinates (`preciseAnnotations`), inline caption edits, storyboard beat diffs, and open storyboard comments.
   - **Single-Video Edit Scope:** Whenever the user marks, annotates, or dispatches edits for a specific video (`videoPath`), ALWAYS pass `videoPath` to `get_pending_annotations(projectId, videoPath)` and edit/re-render **ONLY** that single video — never modify, overwrite, or apply those edits to other videos in the project unless explicitly instructed.
   - After implementing edits and verifying them, call `mark_annotations_resolved` with the handled annotation and storyboard comment IDs.

3. **Honor the Dynamic Skill Selector:**
   - Read and follow every skill listed in `selectedSkills` from Video Studio (or the attached brief) — keeping any standalone user video workflow skills under `~/.gemini/config/skills/` unmodified.

4. **Honor Execution Mode & Orchestrator / Neon / Worker Tiering:**
   - **Auto Orchestrator Default:** If Antigravity's built-in **Orchestrator mode** is active, run with it directly without overriding the user's selected Orchestrator.
   - **When Orchestrator mode is NOT selected (or when dispatching parallel `workflows/*.py` workers):**
     - **Planner / Orchestrator / Verifier = Neon (`inherit` / `pro`):** Use Neon for creative planning, `rawToEdit()` timeline architecture, and final visual/audio verification sign-off.
     - **Parallel Workers = Fast Worker Tier (`flash`, matching HydraGen/Flash worker routing):**
   - **Parallelize ONLY when `executionMode == "turbo"`:**
     - `workflows/parallel_audio_audit.py` for 20s Tamil/English MP3 slice grounding.
     - `workflows/parallel_storyboard_variants.py` for 3-5 independent preview variations.
     - `workflows/parallel_finish_sprint.py` for concurrent QC audit + Nano Banana thumbnail prep + YouTube/FB copy after `master.mp4` lands.
   - **NEVER multi-agent parallelize:** macOS `/usr/bin/avconvert` ColorSync conversion, `1.00x` base segment FFmpeg cuts, Playwright 4-worker full-reel Metal renders (`render_*.mjs`), or single-source `rawToEdit()` caption/B-roll/foley synchronization.

5. **Nano Banana 3 Layered SVG & Mask Editing:**
   - When generating or editing thumbnails and vector overlays with Nano Banana 3 (`-m gemini-nano-banana-3`), prefer layered SVG output (`--task svg_layering`) or transparent foreground layers (`--background transparent`) so the user can edit text, colors, and positions directly in Video Studio's Layer & SVG Studio.
   - For region/layer refinements, pass `--previous-interaction-id` (and `--mask` PNG if a paint mask exists at `scratch/<proj>_build/layers/edit_mask.png`). Note: if the local `gemini-api` binary lacks `--task` / `--mask` / `--background` flags, either upgrade `gemini-api`, pass raw JSON via `--body`, or use `canva` (`separate-image-layers`) / clean SVG layer synthesis as fallback.
   - Always call `register_layered_asset(projectId, assetPath, interactionId)` once a layered SVG or edited asset is written so Video Studio loads it live.
