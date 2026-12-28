#!/usr/bin/env node
/**
 * Connects Video Studio to the Claude desktop app.
 *
 * Usage:
 *   node scripts/install-claude.mjs [--workspace ~/VideoStudioWorkspace] [--config <path>]
 *
 * Creates the workspace, adds Claude's instructions to it, and registers the MCP server in
 * claude_desktop_config.json. Existing files and other settings are kept.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const home = os.homedir();

function option(name, fallback) {
  const args = process.argv.slice(2);
  const i = args.indexOf(name);
  const value = i >= 0 ? args[i + 1] : args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
  if (i >= 0 && !value) throw new Error(`${name} needs a value`);
  return path.resolve((value ?? fallback).replace(/^~(?=$|[\\/])/, home));
}

function appSupportDir() {
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support");
  if (process.platform === "win32") return process.env.APPDATA ?? path.join(home, "AppData", "Roaming");
  return process.env.XDG_CONFIG_HOME ?? path.join(home, ".config");
}

/** Copy Claude's instructions into the workspace without replacing the user's own files. */
function copyClaudeFiles(workspace) {
  const files = [
    ["CLAUDE.md", "CLAUDE.md"],
    ...fs.readdirSync(path.join(PLUGIN_ROOT, "claude", "agents")).map((f) => [`agents/${f}`, `.claude/agents/${f}`]),
  ];
  for (const [from, to] of files) {
    const dest = path.join(workspace, to);
    if (fs.existsSync(dest)) {
      console.log(`  Kept your existing ${to}`);
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(PLUGIN_ROOT, "claude", from), dest);
    console.log(`  Added ${to}`);
  }
}

/** Desktop apps start with a short PATH, so record where ffmpeg was found. */
function serverPath() {
  if (process.platform === "win32") return undefined;
  const dirs = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  try {
    dirs.unshift(path.dirname(execFileSync("/usr/bin/which", ["ffmpeg"], { encoding: "utf-8" }).trim()));
  } catch {
    console.log("  ffmpeg was not found. Install it, then run this again.");
  }
  return Array.from(new Set(dirs)).join(path.delimiter);
}

function registerServer(configPath, workspace) {
  let config = {};
  if (fs.existsSync(configPath)) {
    const text = fs.readFileSync(configPath, "utf-8");
    config = text.trim() ? JSON.parse(text) : {};
    const backup = `${configPath}.backup-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    fs.copyFileSync(configPath, backup);
    console.log(`  Backed up your settings to ${backup}`);
  }
  const pathEnv = serverPath();
  config.mcpServers = {
    ...config.mcpServers,
    "video-studio": {
      command: process.execPath,
      args: [
        path.join(PLUGIN_ROOT, "dist", "server.mjs"),
        `--data-dir=${path.join(appSupportDir(), "VideoStudio")}`,
      ],
      env: {
        VIDEO_STUDIO_HOST: "claude",
        VIDEO_STUDIO_DEFAULT_WORKSPACE: workspace,
        VIDEO_STUDIO_MEDIA_PORT: "47821",
        ...(pathEnv ? { PATH: pathEnv } : {}),
      },
    },
  };
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const tmp = `${configPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, configPath);
  console.log(`  Registered video-studio in ${configPath}`);
}

const workspace = option("--workspace", "~/VideoStudioWorkspace");
const configPath = option("--config", path.join(appSupportDir(), "Claude", "claude_desktop_config.json"));

execFileSync(
  process.execPath,
  [path.join(PLUGIN_ROOT, "scripts", "install.mjs"), "--workspace-only", "--workspace", workspace],
  { stdio: "ignore" },
);
console.log(`Workspace: ${workspace}`);
copyClaudeFiles(workspace);
console.log("Claude desktop app:");
registerServer(configPath, workspace);
console.log(`
Next:
  1. Quit and reopen Claude.
  2. In the Code tab, start a session in ${workspace}
  3. Ask: Open Video Studio`);
