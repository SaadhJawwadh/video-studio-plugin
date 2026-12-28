# Video Studio workspace

This folder is a Video Studio workspace. The `video-studio` MCP server supplies the panel and the basic rules; this file adds the editing detail.

## Editing

- Keep source footage in `raw_footage/` untouched. Put intermediates in `scratch/<project>_build/` and finished files in `export/`.
- Edit only the video a note belongs to, unless told otherwise.
- Convert 10-bit HLG phone footage with macOS `/usr/bin/avconvert -p Preset3840x2160` before cutting.
- Cut at 1.00x with native frames, hide cuts inside B-roll, and encode closed-GOP H.264 without B-frames.
- Run ColorSync conversion, base cuts, full renders and caption sync one at a time. Audio slices, storyboard variants, and the QC + thumbnail + copy finish are safe to run in parallel subagents.

## Subagents

| Agent | Use it for |
| --- | --- |
| `video-audio-grounder` | Speech timestamps and captions |
| `video-qc-auditor` | Checking a rendered video |
| `video-thumbnail-designer` | 9:16 thumbnails and layered SVGs |
| `video-publishing-packager` | Titles, descriptions, chapters, captions |

They return results to you; you push those to the panel with the `video-studio` tools.
