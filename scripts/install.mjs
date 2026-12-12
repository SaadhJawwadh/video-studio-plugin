#!/usr/bin/env node
/**
 * Antigravity Video Studio Installer & Workspace Scaffolder
 *
 * Usage:
 *   node scripts/install.mjs [--workspace ~/VideoStudioWorkspace] [--workspace-only] [--skip-plugin-link] [--help]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, "..");

const WORKSPACE_SKELETON_DIRS = [
  "raw_footage",
  "assets/broll_clips",
  "assets/audio",
  "assets/graphics",
  "assets/fonts",
  "reference/style",
  "reference/thumbnails",
  "reference/scripts",
  "prompts",
  "styles",
  "templates",
  "export",
  "export/thumbnails",
  "scratch",
  "tmp",
];

function expandHome(rawPath) {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.resolve(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

function parseCliArgs(argv) {
  let workspaceArg = process.env.VIDEO_STUDIO_DEFAULT_WORKSPACE || "~/VideoStudioWorkspace";
  let workspaceOnly = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--workspace-only" || arg === "--skip-plugin-link") {
      workspaceOnly = true;
    } else if (arg === "--workspace" && argv[i + 1]) {
      workspaceArg = argv[++i];
    } else if (arg.startsWith("--workspace=")) {
      workspaceArg = arg.slice("--workspace=".length);
    }
  }
  return { workspaceRoot: expandHome(workspaceArg), workspaceOnly, help };
}

function scaffoldWorkspace(workspaceRoot) {
  const created = [];
  const existing = [];
  if (!fs.existsSync(workspaceRoot)) {
    fs.mkdirSync(workspaceRoot, { recursive: true });
    created.push(".");
  } else {
    existing.push(".");
  }
  for (const rel of WORKSPACE_SKELETON_DIRS) {
    const abs = path.join(workspaceRoot, rel);
    if (!fs.existsSync(abs)) {
      fs.mkdirSync(abs, { recursive: true });
      created.push(rel);
    } else {
      existing.push(rel);
    }
  }
  return { created, existing };
}

function hasBinary(cmd) {
  try {
    execFileSync(cmd, ["-version"], { stdio: "ignore", timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

function linkAntigravityPlugin() {
  const pluginsDir = path.join(os.homedir(), ".gemini", "config", "plugins");
  const targetLink = path.join(pluginsDir, "video-studio");
  fs.mkdirSync(pluginsDir, { recursive: true });

  if (fs.existsSync(targetLink)) {
    const st = fs.lstatSync(targetLink);
    if (st.isSymbolicLink() && path.resolve(fs.realpathSync(targetLink)) === PLUGIN_ROOT) {
      return { status: "already_linked", targetLink };
    }
    if (st.isSymbolicLink()) {
      fs.unlinkSync(targetLink);
    } else {
      return { status: "skipped_existing_dir", targetLink };
    }
  }

  const linkType = process.platform === "win32" ? "junction" : "dir";
  fs.symlinkSync(PLUGIN_ROOT, targetLink, linkType);
  return { status: "linked", targetLink };
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        "Antigravity Video Studio Installer & Workspace Scaffolder",
        "",
        "Usage:",
        "  node scripts/install.mjs [options]",
        "",
        "Options:",
        "  --workspace <path>    Target workspace directory (default: ~/VideoStudioWorkspace)",
        "  --workspace-only      Create only the workspace folder skeleton without linking plugin",
        "  --skip-plugin-link    Same as --workspace-only",
        "  -h, --help            Show this help message",
      ].join("\n"),
    );
    return;
  }

  console.log(`\n[1/3] Scaffolding workspace at: ${opts.workspaceRoot}`);
  const { created, existing } = scaffoldWorkspace(opts.workspaceRoot);
  if (created.length > 0) {
    console.log(`  Created ${created.length} folder(s):`);
    for (const rel of created) console.log(`    + ${rel === "." ? opts.workspaceRoot : `${rel}/`}`);
  }
  if (existing.length > 0) {
    console.log(`  Verified ${existing.length} existing folder(s) (preserved safely).`);
  }

  if (!opts.workspaceOnly) {
    console.log("\n[2/3] Linking Video Studio plugin into Antigravity...");
    const linkRes = linkAntigravityPlugin();
    if (linkRes.status === "linked") {
      console.log(`  Linked: ${linkRes.targetLink} -> ${PLUGIN_ROOT}`);
    } else if (linkRes.status === "already_linked") {
      console.log(`  Already linked: ${linkRes.targetLink}`);
    } else {
      console.log(
        `  Note: ${linkRes.targetLink} already exists as a real folder; update or remove it manually if you want to link this clone.`,
      );
    }
  } else {
    console.log("\n[2/3] Skipped global plugin link (--workspace-only).");
  }

  console.log("\n[3/3] Checking build artifacts & system media tools...");
  const serverBuilt = fs.existsSync(path.join(PLUGIN_ROOT, "dist", "server.mjs"));
  const uiBuilt = fs.existsSync(path.join(PLUGIN_ROOT, "dist", "ui", "index.html"));
  if (!serverBuilt || !uiBuilt) {
    console.log("  Build missing: run `npm install && npm run build` inside the plugin directory.");
  } else {
    console.log("  Built plugin bundle verified (dist/server.mjs & dist/ui/index.html).");
  }

  const hasFfmpeg = hasBinary("ffmpeg");
  const hasFfprobe = hasBinary("ffprobe");
  if (!hasFfmpeg || !hasFfprobe) {
    console.log("  Optional but recommended: ffmpeg/ffprobe not found on PATH.");
    console.log("    macOS:   brew install ffmpeg");
    console.log("    Ubuntu:  sudo apt install ffmpeg");
    console.log("    Windows: winget install Gyan.FFmpeg");
  } else {
    console.log("  ffmpeg & ffprobe detected.");
  }

  console.log("\nDone! Next steps:");
  console.log("  1. Enable 'Video Studio' in Antigravity -> Customizations / Plugins.");
  console.log(`  2. In Video Studio -> Studio -> Switch workspace, select: ${opts.workspaceRoot}`);
  console.log(`  3. Drop your camera clips into ${path.join(opts.workspaceRoot, "raw_footage")} (or via the Ingest tab).\n`);
}

main();
