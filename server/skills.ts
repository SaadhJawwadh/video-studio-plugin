import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SkillEntry, StudioHost } from "./types.js";

function parseFrontmatter(mdText: string): { name?: string; description?: string } {
  if (!mdText.startsWith("---")) return {};
  const endIdx = mdText.indexOf("\n---", 3);
  if (endIdx === -1) return {};
  const block = mdText.slice(3, endIdx).trim();
  const lines = block.split(/\r?\n/);
  const result: { name?: string; description?: string } = {};

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const nameMatch = line.match(/^name:\s*(.+)$/);
    if (nameMatch) {
      result.name = nameMatch[1].replace(/^["']|["']$/g, "").trim();
      continue;
    }
    const descMatch = line.match(/^description:\s*(.*)$/);
    if (descMatch) {
      let val = descMatch[1].trim();
      if (val === ">-" || val === ">" || val === "|") {
        const buf: string[] = [];
        while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) {
          i++;
          buf.push(lines[i].trim());
        }
        val = buf.join(" ");
      }
      result.description = val.replace(/^["']|["']$/g, "").trim();
    }
  }
  return result;
}

function extractReadmeSummary(readmeText: string): { name?: string; description?: string } {
  const lines = readmeText.split(/\r?\n/).map((l) => l.trim());
  let heading: string | undefined;
  let body: string | undefined;
  for (const line of lines) {
    if (!line || line.startsWith("!") || line.startsWith("[![")) continue;
    if (line.startsWith("#") && !heading) {
      heading = line.replace(/^#+\s*/, "").trim();
      continue;
    }
    if (!line.startsWith("#") && !line.startsWith("```") && line.length > 20) {
      body = line;
      break;
    }
  }
  return { name: heading, description: body };
}

function scanSkillRoot(
  rootDir: string,
  source: "workspace" | "global" | "plugin",
  pluginName?: string,
): SkillEntry[] {
  if (!fs.existsSync(rootDir)) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: SkillEntry[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const fullDir = path.join(rootDir, entry.name);
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;

    const skillMd = path.join(fullDir, "SKILL.md");
    const readmeMd = path.join(fullDir, "README.md");
    if (fs.existsSync(skillMd)) {
      try {
        const text = fs.readFileSync(skillMd, "utf-8");
        const fm = parseFrontmatter(text);
        out.push({
          id: entry.name,
          name: fm.name || entry.name,
          description: fm.description || `Skill at ${entry.name}`,
          source,
          pluginName,
          skillMdPath: skillMd,
        });
        continue;
      } catch {
        // Fallback below
      }
    }

    if (fs.existsSync(readmeMd)) {
      try {
        const text = fs.readFileSync(readmeMd, "utf-8");
        const meta = extractReadmeSummary(text);
        out.push({
          id: entry.name,
          name: entry.name,
          description: meta.description || meta.name || `Workspace skill pack (${entry.name})`,
          source,
          pluginName,
          skillMdPath: readmeMd,
        });
        continue;
      } catch {
        // Ignore unreadable README
      }
    }

    // Some skill packs (like opus-video-skills) nest skills inside a ./skills subdir
    const nestedSkillsDir = path.join(fullDir, "skills");
    if (source === "workspace" && fs.existsSync(nestedSkillsDir)) {
      out.push({
        id: entry.name,
        name: entry.name,
        description: `Skill bundle (${entry.name})`,
        source,
        skillMdPath: nestedSkillsDir,
      });
    }
  }
  return out;
}

export function discoverAllSkills(
  workspaceRoot: string,
  includePlugins = true,
  host: StudioHost = "antigravity",
): SkillEntry[] {
  const byId = new Map<string, SkillEntry>();

  const workspaceCandidates = [
    path.join(workspaceRoot, "skills"),
    path.join(workspaceRoot, ".agents", "skills"),
    path.join(workspaceRoot, "_agents", "skills"),
    ...(host === "claude" ? [path.join(workspaceRoot, ".claude", "skills")] : []),
  ];
  for (const dir of workspaceCandidates) {
    for (const s of scanSkillRoot(dir, "workspace")) {
      if (!byId.has(s.id)) byId.set(s.id, s);
    }
  }

  const globalSkillsDir =
    host === "claude"
      ? path.join(os.homedir(), ".claude", "skills")
      : path.join(os.homedir(), ".gemini", "config", "skills");
  for (const s of scanSkillRoot(globalSkillsDir, "global")) {
    if (!byId.has(s.id)) byId.set(s.id, s);
  }

  // Claude loads its own plugins' skills, so only Antigravity needs this scan.
  if (includePlugins && host === "antigravity") {
    const pluginsDir = path.join(os.homedir(), ".gemini", "config", "plugins");
    if (fs.existsSync(pluginsDir)) {
      try {
        for (const pEntry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
          if (pEntry.name.startsWith(".") || pEntry.name === "video-studio") continue;
          const pSkillsDir = path.join(pluginsDir, pEntry.name, "skills");
          for (const s of scanSkillRoot(pSkillsDir, "plugin", pEntry.name)) {
            const uniqueKey = byId.has(s.id) ? `${pEntry.name}:${s.id}` : s.id;
            if (!byId.has(uniqueKey)) {
              byId.set(uniqueKey, { ...s, id: uniqueKey });
            }
          }
        }
      } catch {
        // Ignore unreadable plugins directory
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const rank = { workspace: 0, global: 1, plugin: 2 };
    if (rank[a.source] !== rank[b.source]) return rank[a.source] - rank[b.source];
    return a.name.localeCompare(b.name);
  });
}
