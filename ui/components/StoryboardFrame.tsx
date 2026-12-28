import React, { useEffect, useState } from "react";
import { isClaudeHost } from "../host";
import { mediaUrl } from "../utils";

interface StoryboardFrameProps {
  mediaBaseUrl: string;
  mediaToken: string;
  htmlPath: string;
}

type LoadFile = (relPath: string) => Promise<Blob | null>;

const EXTERNAL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
const CSS_URL_RE = /url\(\s*(["']?)([^"')]+)\1\s*\)/gi;
/** Embedded files are held in memory as base64, so stop adding them past this total. */
const MAX_EMBED_BYTES = 60 * 1024 * 1024;

/** Resolve a link found in `fromPath` to a workspace path, or null if it is not a local file. */
function resolveLocal(ref: string, fromPath: string): string | null {
  const raw = ref.trim();
  if (!raw || EXTERNAL_RE.test(raw)) return null;
  const pathPart = raw.split(/[?#]/)[0];
  if (!pathPart) return null;
  const parts = pathPart.startsWith("/") ? [] : fromPath.split("/").slice(0, -1);
  for (const seg of pathPart.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      parts.pop();
      continue;
    }
    try {
      parts.push(decodeURIComponent(seg));
    } catch {
      parts.push(seg);
    }
  }
  return parts.join("/");
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Return the storyboard as one self-contained page, with its local files embedded. */
export async function embedStoryboard(html: string, htmlPath: string, loadFile: LoadFile): Promise<string> {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const cache = new Map<string, Promise<string | null>>();

  const embed = async (ref: string, fromPath: string): Promise<string> => {
    const rel = resolveLocal(ref, fromPath);
    if (!rel) return ref;
    if (!cache.has(rel)) cache.set(rel, loadFile(rel).then((b) => (b ? toDataUrl(b) : null)));
    return (await cache.get(rel)) ?? ref;
  };

  const embedCss = async (text: string, fromPath: string): Promise<string> => {
    const refs = Array.from(new Set(Array.from(text.matchAll(CSS_URL_RE), (m) => m[2])));
    const urls = new Map(await Promise.all(refs.map(async (r) => [r, await embed(r, fromPath)] as const)));
    return text.replace(CSS_URL_RE, (_m, _q, ref: string) => `url("${urls.get(ref) ?? ref}")`);
  };

  const embedAttr = (selector: string, attr: string) =>
    Array.from(doc.querySelectorAll(selector), async (el) =>
      el.setAttribute(attr, await embed(el.getAttribute(attr) ?? "", htmlPath)),
    );

  await Promise.all([
    ...Array.from(doc.querySelectorAll("style"), async (el) => {
      el.textContent = await embedCss(el.textContent ?? "", htmlPath);
    }),
    ...Array.from(doc.querySelectorAll("[style]"), async (el) =>
      el.setAttribute("style", await embedCss(el.getAttribute("style") ?? "", htmlPath)),
    ),
    ...Array.from(doc.querySelectorAll('link[rel~="stylesheet"][href]'), async (el) => {
      const rel = resolveLocal(el.getAttribute("href") ?? "", htmlPath);
      const file = rel ? await loadFile(rel) : null;
      if (!rel || !file) return;
      const style = doc.createElement("style");
      style.textContent = await embedCss(await file.text(), rel);
      el.replaceWith(style);
    }),
    ...Array.from(doc.querySelectorAll<HTMLScriptElement>("script[src]"), async (el) => {
      const rel = resolveLocal(el.getAttribute("src") ?? "", htmlPath);
      const file = rel ? await loadFile(rel) : null;
      if (!file) return;
      el.textContent = (await file.text()).replace(/<\/script/gi, "<\\/script");
      el.removeAttribute("src");
    }),
    ...embedAttr("img[src], video[src], audio[src], source[src]", "src"),
    ...embedAttr("video[poster]", "poster"),
    ...embedAttr("image[href]", "href"),
  ]);

  // "defer" has no effect on inline scripts, so keep their order by moving them to the end.
  doc.querySelectorAll("script[defer]:not([src])").forEach((el) => doc.body.append(el));
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

/**
 * Antigravity can frame the local media server directly. Claude refuses framed IP addresses, so
 * there the storyboard is embedded with srcdoc. The sandbox leaves out allow-same-origin to keep
 * storyboard scripts away from the panel and its file tools. A sandboxed page cannot load from
 * 127.0.0.1 itself, which is why its files are embedded.
 */
export const StoryboardFrame: React.FC<StoryboardFrameProps> = ({ mediaBaseUrl, mediaToken, htmlPath }) => {
  const claude = isClaudeHost();
  const url = mediaUrl(mediaBaseUrl, mediaToken, htmlPath);
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [skipped, setSkipped] = useState(0);

  useEffect(() => {
    if (!claude || !url) return;
    const abort = new AbortController();
    let embeddedBytes = 0;
    let skippedFiles = 0;

    const loadFile: LoadFile = async (rel) => {
      try {
        const res = await fetch(mediaUrl(mediaBaseUrl, mediaToken, rel), { signal: abort.signal });
        const size = Number(res.headers.get("content-length") ?? 0);
        if (!res.ok || embeddedBytes + size > MAX_EMBED_BYTES) {
          await res.body?.cancel();
          skippedFiles++;
          return null;
        }
        embeddedBytes += size;
        return await res.blob();
      } catch {
        skippedFiles++;
        return null;
      }
    };

    setFailed(false);
    (async () => {
      const res = await fetch(url, { signal: abort.signal });
      if (!res.ok) throw new Error(`Storyboard request failed: ${res.status}`);
      const page = await embedStoryboard(await res.text(), htmlPath, loadFile);
      if (abort.signal.aborted) return;
      setSkipped(skippedFiles);
      setSrcDoc(page);
    })().catch(() => {
      if (!abort.signal.aborted) setFailed(true);
    });
    return () => abort.abort();
  }, [claude, url, htmlPath, mediaBaseUrl, mediaToken]);

  if (!claude) {
    return <iframe className="storyboard-iframe" src={url} title="HTML Storyboard Preview" />;
  }
  if (failed) {
    return (
      <div className="surface-block body-muted" role="status">
        The preview couldn't load here. Use <strong>Open in browser</strong> below.
      </div>
    );
  }
  if (srcDoc === null) return <div className="surface-block body-muted">Loading storyboard…</div>;
  return (
    <>
      <iframe
        className="storyboard-iframe"
        srcDoc={srcDoc}
        sandbox="allow-scripts"
        title="HTML Storyboard Preview"
      />
      {skipped > 0 && (
        <div className="muted" role="status">
          {skipped} file(s) were missing or too large to show here. Use <strong>Open in browser</strong> for the full
          storyboard.
        </div>
      )}
    </>
  );
};
