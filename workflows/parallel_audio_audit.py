"""Parallel 20s MP3 audio slice grounding workflow for Video Studio.

Args:
  slices: list of {"path": "...", "start_sec": 0.0, "end_sec": 20.0}
  rms_table_summary: str (optional 50ms RMS silence summary)
  worker_model: "flash" (default fast worker tier) or "inherit"
  planner_model: "inherit" (Neon / orchestrator tier)
"""

slices = args.get("slices", [])
rms_summary = args.get("rms_table_summary", "")
worker_model = args.get("worker_model", "flash")
planner_model = args.get("planner_model", "inherit")

phase("Ground Audio Slices in Parallel")
slice_schema = {
    "type": "object",
    "properties": {
        "slice_path": {"type": "string"},
        "utterances": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "raw_start": {"type": "number"},
                    "raw_end": {"type": "number"},
                    "english_caption": {"type": "string"},
                    "highlight": {"type": "string"},
                    "stumble_or_pause": {"type": "boolean"},
                },
                "required": ["raw_start", "raw_end", "english_caption"],
            },
        },
    },
    "required": ["slice_path", "utterances"],
}

results = await parallel(
    slices,
    lambda s: agent(
        (
            f"Listen directly via read_file to audio slice {s['path']} "
            f"(raw offset {s['start_sec']}s to {s['end_sec']}s). "
            f"RMS silences context: {rms_summary}\n"
            f"Return exact raw_start/raw_end timestamps, Pure English caption lines, "
            f"highlight phrases, and flag any verbal stumbles."
        ),
        schema=slice_schema,
        type_name="video-audio-grounder",
        role=f"Audio Slice {s['start_sec']:.0f}-{s['end_sec']:.0f}s",
        model=worker_model,
    ),
)

phase("Synthesize Continuous Timeline (Orchestrator)")
merged = await agent(
    f"Merge and verify continuity across these grounded audio slices (check zero overlaps and zero clipped words):\n{results}",
    schema={"type": "string"},
    role="Timeline Verifier",
    model=planner_model,
)
log(merged)
merged
