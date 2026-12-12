"""Parallel storyboard variation preview builder for Video Studio.

Args:
  project_id: str
  variants: list of {"id": "v1", "name": "...", "script_or_brief": "..."}
  worker_model: "flash" (default worker) or "inherit"
  planner_model: "inherit" (Neon planner/verifier)
"""

project_id = args.get("project_id", "project")
variants = args.get("variants", [])
worker_model = args.get("worker_model", "flash")
planner_model = args.get("planner_model", "inherit")

phase("Build Preview Variations in Parallel")
variant_schema = {
    "type": "object",
    "properties": {
        "id": {"type": "string"},
        "preview_mp4": {"type": "string"},
        "poster_jpg": {"type": "string"},
        "notes": {"type": "string"},
    },
    "required": ["id", "preview_mp4"],
}

built = await parallel(
    variants,
    lambda v: agent(
        f"Build sample preview for project '{project_id}' variation '{v['id']}' ({v['name']}):\n{v['script_or_brief']}",
        schema=variant_schema,
        role=f"Variant {v['id']}",
        model=worker_model,
    ),
)

phase("Assemble Interactive Storyboard & Verify")
summary = await agent(
    f"Stitch all built previews into export/{project_id}_storyboard.html + json and call load_storyboard:\n{built}",
    schema={"type": "string"},
    role="Storyboard Assembler",
    model=planner_model,
)
log(summary)
summary
