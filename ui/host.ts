import type { StudioHost } from "./types";

// Set once from app_get_bootstrap, before the first studio render.
let currentHost: StudioHost = "antigravity";

export function setStudioHost(host?: StudioHost): void {
  if (host) currentHost = host;
}

export function isClaudeHost(): boolean {
  return currentHost === "claude";
}

/** Pick host-specific wording. */
export function forHost<T>(text: { claude: T; antigravity: T }): T {
  return text[currentHost];
}
