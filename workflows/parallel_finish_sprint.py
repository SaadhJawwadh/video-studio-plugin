"""3-way Parallel Finish Sprint (QC + Thumbnail Prep + Social Copy) for Video Studio.

Args:
  project_id: str
  video_path: str
  hook_headline: str
  worker_model: "flash" (HydraGen/Flash fast workers) or "inherit"
  planner_model: "inherit" (Neon verifier)
"""

project_id = args.get("project_id", "project")
video_path = args.get("video_path", "")
hook_headline = args.get("hook_headline", "")
worker_model = args.get("worker_model", "flash")
planner_model = args.get("planner_model", "inherit")

phase("3-Way Finish Sprint")
tasks = [
    {
        "kind": "qc",
        "type_name": "video-qc-auditor",
        "role": "QC Auditor",
        "prompt": f"Run full cadence, B-frame, bitrate, A-roll freeze, contact-sheet, and 3-slice audio QC on {video_path} for project {project_id}. Return structured JSON summary ready for load_qc_report.",
    },
    {
        "kind": "copy",
        "type_name": "video-publishing-packager",
        "role": "Publishing Packager",
        "prompt": f"Draft YouTube Shorts/Reels title, chapters, sanitized description (no < or >), and Facebook Reels caption for project {project_id} ({video_path}).",
    },
    {
        "kind": "thumb",
        "type_name": "self",
        "role": "Thumbnail Prep",
        "prompt": f"Stage speaker/diagram reference frames if missing and generate 9:16 Nano Banana thumbnail at export/thumbnails/{project_id}_thumb_9x16.jpg with hook '{hook_headline}'.",
    },
]

outputs = await parallel(
    tasks,
    lambda t: agent(
        t["prompt"],
        schema={"type": "string"},
        type_name=t["type_name"],
        role=t["role"],
        model=worker_model,
    ),
)

phase("Final Neon Verification Sign-Off")
final_check = await agent(
    f"Verify all 3 finish deliverables (QC pass, thumbnail visual quality, YouTube/FB copy compliance) and call load_qc_report:\n{outputs}",
    schema={"type": "string"},
    role="Final Verifier",
    model=planner_model,
)
log(final_check)
final_check
