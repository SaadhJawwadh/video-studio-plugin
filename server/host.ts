import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { StudioHost } from "./types.js";

/** Explicit host from VIDEO_STUDIO_HOST, if any. Known before a client connects. */
export function configuredHost(): StudioHost | undefined {
  const raw = process.env.VIDEO_STUDIO_HOST?.trim().toLowerCase();
  return raw === "claude" || raw === "antigravity" ? raw : undefined;
}

/** VIDEO_STUDIO_HOST wins; otherwise go by the connected MCP client's name. */
export function detectHost(clientName?: string): StudioHost {
  return configuredHost() ?? (/claude/i.test(clientName ?? "") ? "claude" : "antigravity");
}

/** Working rules handed to Claude as MCP server instructions. */
export function claudeInstructions(): string | undefined {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    return fs.readFileSync(path.resolve(here, "..", "claude", "INSTRUCTIONS.md"), "utf-8").trim();
  } catch {
    return undefined;
  }
}
