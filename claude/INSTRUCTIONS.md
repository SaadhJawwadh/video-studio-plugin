Video Studio is a video editing panel that shares a local workspace folder with you.

- Call `open_video_studio` to show the panel, and again when you change project or tab.
- Editing needs shell and file access to the workspace (ffmpeg, ffprobe). If you don't have both, as in an ordinary chat, say so and suggest opening the workspace folder in Claude Code or the desktop app's Code tab. Don't describe edits as done.
- Before acting on notes, call `get_pending_annotations`, with `videoPath` when the request is about one video. Change only that video. Afterwards call `mark_annotations_resolved` for the notes you handled.
- Keep the panel current: `update_pipeline_stage` at milestones, `load_storyboard` after writing `export/*_storyboard.html`, `load_qc_report` after a render or audit, `register_layered_asset` after writing a thumbnail or SVG, `set_publish_draft` for hooks and copy.
- You cannot hear audio. Work from transcripts and measured levels, and say which lines need a human ear.
- Never overwrite or delete anything in `raw_footage/`.
- Get the user's OK before publishing or scheduling. The user signs in to accounts themselves.
