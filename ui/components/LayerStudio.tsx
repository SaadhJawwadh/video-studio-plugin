import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Layers,
  Paintbrush,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { App } from "@modelcontextprotocol/ext-apps/react";
import type {
  ExecutionMode,
  ModelProfile,
  ProjectRecord,
  SkillEntry,
} from "../types";
import { forHost, isClaudeHost } from "../host";
import { buildAgentBrief, dispatchToAgent } from "../utils";
import { ContextMenu, type ContextMenuState } from "./ContextMenu";

interface ParsedLayer {
  idx: number;
  id: string;
  name: string;
  tag: string;
  visible: boolean;
  opacity: number;
  tx: number;
  ty: number;
  scale: number;
  hasText: boolean;
  textContent?: string;
  fontSize?: number;
  fill?: string;
}

interface LayerStudioProps {
  app: App | null;
  workspaceRoot: string;
  mediaBaseUrl: string;
  mediaToken: string;
  project: ProjectRecord;
  skills: SkillEntry[];
  executionMode: ExecutionMode;
  modelProfile: ModelProfile;
  runInSideChat?: boolean;
  sameThreadBusy?: boolean;
  onStartSameThreadTask?: (label: string) => Promise<void>;
  onCreateEditableSvg: (sourceRel?: string) => Promise<string | null>;
  onUpdateLayerMeta: (patch: { layeredSvgPath?: string; lastInteractionId?: string; maskPngPath?: string }) => Promise<void>;
  onRefreshBootstrap: () => Promise<void>;
  onNotice: (msg: string) => void;
}

type LayerToolMode = "select" | "mask";
type NanoLayerAction = "svg_layering" | "decompose" | "transparent_cutout" | "conversational_edit" | "mask_edit";

const IGNORED_TAGS = new Set(["defs", "style", "title", "desc", "metadata"]);

function parseTranslateScale(transform: string | null): { tx: number; ty: number; scale: number } {
  if (!transform) return { tx: 0, ty: 0, scale: 1 };
  const tMatch = transform.match(/translate\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/);
  const sMatch = transform.match(/scale\(\s*([-\d.]+)/);
  return {
    tx: tMatch ? Number(tMatch[1]) || 0 : 0,
    ty: tMatch && tMatch[2] !== undefined ? Number(tMatch[2]) || 0 : 0,
    scale: sMatch ? Number(sMatch[1]) || 1 : 1,
  };
}

function buildTransform(tx: number, ty: number, scale: number): string {
  const parts: string[] = [];
  if (tx !== 0 || ty !== 0) parts.push(`translate(${tx}, ${ty})`);
  if (Math.abs(scale - 1) > 0.005) parts.push(`scale(${scale.toFixed(2)})`);
  return parts.join(" ");
}

function sanitizeSvgDoc(doc: Document): void {
  doc.querySelectorAll("script, foreignObject").forEach((el) => el.remove());
  doc.querySelectorAll("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.toLowerCase().startsWith("on")) {
        el.removeAttribute(attr.name);
      }
    }
  });
}

function parseSvgLayers(svgText: string): { sanitizedSvg: string; layers: ParsedLayer[] } {
  if (!svgText.trim()) return { sanitizedSvg: "", layers: [] };
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const svgEl = doc.documentElement;
  if (!svgEl || svgEl.tagName.toLowerCase() !== "svg") {
    return { sanitizedSvg: "", layers: [] };
  }
  sanitizeSvgDoc(doc);

  const layers: ParsedLayer[] = [];
  const children = Array.from(svgEl.children);
  children.forEach((child, idx) => {
    const tag = child.tagName.toLowerCase();
    if (IGNORED_TAGS.has(tag)) return;
    const textTarget = tag === "text" ? child : child.querySelector("text");
    const tr = parseTranslateScale(child.getAttribute("transform"));
    const disp = child.getAttribute("display");
    const opAttr = child.getAttribute("opacity");
    layers.push({
      idx,
      id: child.getAttribute("id") || `layer-${idx}`,
      name: child.getAttribute("data-layer-name") || child.getAttribute("id") || `${tag} #${layers.length + 1}`,
      tag,
      visible: disp !== "none",
      opacity: opAttr !== null ? Number(opAttr) : 1,
      tx: tr.tx,
      ty: tr.ty,
      scale: tr.scale,
      hasText: Boolean(textTarget),
      textContent: textTarget?.textContent ?? undefined,
      fontSize: textTarget?.getAttribute("font-size") ? Number(textTarget.getAttribute("font-size")) : undefined,
      fill: textTarget?.getAttribute("fill") || child.getAttribute("fill") || "#ffffff",
    });
  });

  const serialized = new XMLSerializer().serializeToString(svgEl);
  return { sanitizedSvg: serialized, layers };
}

function mutateSvgXml(
  svgText: string,
  fn: (svgEl: SVGSVGElement | HTMLElement, children: Element[]) => void,
): string {
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const svgEl = doc.documentElement;
  if (!svgEl || svgEl.tagName.toLowerCase() !== "svg") return svgText;
  sanitizeSvgDoc(doc);
  fn(svgEl, Array.from(svgEl.children));
  return new XMLSerializer().serializeToString(svgEl);
}

export const LayerStudio: React.FC<LayerStudioProps> = ({
  app,
  workspaceRoot,
  mediaBaseUrl,
  mediaToken,
  project,
  skills,
  executionMode,
  modelProfile,
  runInSideChat = false,
  sameThreadBusy = false,
  onStartSameThreadTask,
  onCreateEditableSvg,
  onUpdateLayerMeta,
  onRefreshBootstrap,
  onNotice,
}) => {
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  const [activeSvgPath, setActiveSvgPath] = useState(
    project.publishMeta.layeredSvgPath || project.svgAssets[0] || "",
  );
  const [svgText, setSvgText] = useState("");
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [toolMode, setToolMode] = useState<LayerToolMode>("select");
  const [coverMask, setCoverMask] = useState<"none" | "ig34" | "ig45">("none");
  const [brushSize, setBrushSize] = useState(28);

  const [nanoAction, setNanoAction] = useState<NanoLayerAction>("svg_layering");
  const [interactionId, setInteractionId] = useState(project.publishMeta.lastInteractionId || "");
  const [nanoPrompt, setNanoPrompt] = useState("");
  const [saving, setSaving] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [canvasDrag, setCanvasDrag] = useState<{
    startX: number;
    startY: number;
    origTx: number;
    origTy: number;
    idx: number;
    scale: number;
  } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    if (!activeSvgPath && (project.publishMeta.layeredSvgPath || project.svgAssets[0])) {
      setActiveSvgPath(project.publishMeta.layeredSvgPath || project.svgAssets[0]);
    }
  }, [project.publishMeta.layeredSvgPath, project.svgAssets, activeSvgPath]);

  useEffect(() => {
    if (!mediaBaseUrl || !activeSvgPath) {
      setSvgText("");
      return;
    }
    let cancelled = false;
    fetch(
      `${mediaBaseUrl}/api/svg-content?path=${encodeURIComponent(activeSvgPath)}&token=${encodeURIComponent(mediaToken)}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { svgText?: string } | null) => {
        if (!cancelled && d?.svgText) {
          setSvgText(d.svgText);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mediaBaseUrl, mediaToken, activeSvgPath]);

  const { sanitizedSvg, layers } = useMemo(() => parseSvgLayers(svgText), [svgText]);

  useEffect(() => {
    if (layers.length > 0 && (selectedIdx === null || !layers.some((l) => l.idx === selectedIdx))) {
      const textFirst = layers.find((l) => l.hasText);
      setSelectedIdx((textFirst || layers[0]).idx);
    }
  }, [layers, selectedIdx]);

  const selectedLayer = layers.find((l) => l.idx === selectedIdx) || null;

  const updateLayerElement = (childIdx: number, updater: (el: Element) => void) => {
    setSvgText((prev) =>
      mutateSvgXml(prev, (_svg, children) => {
        const el = children[childIdx];
        if (el) updater(el);
      }),
    );
  };

  const moveLayer = (childIdx: number, dir: -1 | 1) => {
    const pos = layers.findIndex((l) => l.idx === childIdx);
    const swapPos = pos + dir;
    if (pos < 0 || swapPos < 0 || swapPos >= layers.length) return;
    const otherIdx = layers[swapPos].idx;

    setSvgText((prev) =>
      mutateSvgXml(prev, (svgEl, children) => {
        const a = children[childIdx];
        const b = children[otherIdx];
        if (!a || !b) return;
        if (dir < 0) svgEl.insertBefore(a, b);
        else svgEl.insertBefore(b, a);
      }),
    );
    setSelectedIdx(otherIdx);
  };

  const deleteLayer = (childIdx: number) => {
    setSvgText((prev) =>
      mutateSvgXml(prev, (_svg, children) => {
        children[childIdx]?.remove();
      }),
    );
    setSelectedIdx(null);
  };

  const reorderLayer = (fromChildIdx: number, toChildIdx: number) => {
    if (fromChildIdx === toChildIdx) return;
    setSvgText((prev) =>
      mutateSvgXml(prev, (svgEl, children) => {
        const fromEl = children[fromChildIdx];
        const toEl = children[toChildIdx];
        if (!fromEl || !toEl) return;
        if (fromChildIdx < toChildIdx) {
          svgEl.insertBefore(fromEl, toEl.nextSibling);
        } else {
          svgEl.insertBefore(fromEl, toEl);
        }
      }),
    );
    setSelectedIdx(toChildIdx);
  };

  const handleSaveSvg = async () => {
    if (!mediaBaseUrl || !activeSvgPath || !sanitizedSvg) return;
    setSaving(true);
    try {
      const resp = await fetch(`${mediaBaseUrl}/api/save-svg?token=${encodeURIComponent(mediaToken)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Studio-Token": mediaToken },
        body: JSON.stringify({
          projectId: project.id,
          relPath: activeSvgPath,
          svgText: sanitizedSvg,
        }),
      });
      if (resp.ok) {
        onNotice(`Saved layered SVG: ${activeSvgPath}`);
        await onRefreshBootstrap();
      } else {
        onNotice("Failed to save SVG.");
      }
    } finally {
      setSaving(false);
    }
  };

  const exportRasterFromSvg = async (format: "jpeg" | "png") => {
    if (!sanitizedSvg || !mediaBaseUrl) return;
    setSaving(true);
    try {
      const blob = new Blob([sanitizedSvg], { type: "image/svg+xml;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("SVG rasterization failed"));
        img.src = blobUrl;
      });
      const canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext("2d")!;
      if (format === "jpeg") {
        ctx.fillStyle = "#0B0E13";
        ctx.fillRect(0, 0, 1080, 1920);
      }
      ctx.drawImage(img, 0, 0, 1080, 1920);
      URL.revokeObjectURL(blobUrl);

      const dataUrl =
        format === "jpeg" ? canvas.toDataURL("image/jpeg", 0.92) : canvas.toDataURL("image/png");
      const relOut =
        format === "jpeg"
          ? `export/thumbnails/${project.id}_9x16_edited.jpg`
          : `scratch/${project.id}_build/layers/${project.id}_overlay.png`;

      const resp = await fetch(
        `${mediaBaseUrl}/api/save-raster-export?token=${encodeURIComponent(mediaToken)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Studio-Token": mediaToken },
          body: JSON.stringify({
            projectId: project.id,
            relPath: relOut,
            dataUrl,
            kind: format === "jpeg" ? "thumbnail" : "overlay",
          }),
        },
      );
      if (resp.ok) {
        onNotice(`Exported ${relOut}`);
        await onRefreshBootstrap();
      } else {
        onNotice("Failed to save exported image.");
      }
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Export failed");
    } finally {
      setSaving(false);
    }
  };

  const paintOnMask = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = maskCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((ev.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((ev.clientY - rect.top) / rect.height) * canvas.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "rgba(249, 115, 22, 0.72)";
    ctx.beginPath();
    ctx.arc(x, y, brushSize * 0.5, 0, Math.PI * 2);
    ctx.fill();
  };

  const saveMaskPng = async () => {
    const src = maskCanvasRef.current;
    if (!src || !mediaBaseUrl) return;
    const out = document.createElement("canvas");
    out.width = 1080;
    out.height = 1920;
    const octx = out.getContext("2d")!;
    octx.fillStyle = "#000000";
    octx.fillRect(0, 0, 1080, 1920);
    octx.drawImage(src, 0, 0, 1080, 1920);
    // Convert any painted alpha/orange pixels to pure white mask pixels
    const imgData = octx.getImageData(0, 0, 1080, 1920);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const lit = d[i] > 20 || d[i + 1] > 20 ? 255 : 0;
      d[i] = lit;
      d[i + 1] = lit;
      d[i + 2] = lit;
      d[i + 3] = 255;
    }
    octx.putImageData(imgData, 0, 0);

    const relPath = `scratch/${project.id}_build/layers/edit_mask.png`;
    const resp = await fetch(
      `${mediaBaseUrl}/api/save-raster-export?token=${encodeURIComponent(mediaToken)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Studio-Token": mediaToken },
        body: JSON.stringify({
          projectId: project.id,
          relPath,
          dataUrl: out.toDataURL("image/png"),
          kind: "mask",
        }),
      },
    );
    if (resp.ok) {
      onNotice(`Saved edit mask: ${relPath}`);
      await onRefreshBootstrap();
    }
  };

  const handleRunNanoBanana = async () => {
    if (interactionId && interactionId !== project.publishMeta.lastInteractionId) {
      await onUpdateLayerMeta({ lastInteractionId: interactionId });
    }
    const baseImg =
      project.publishMeta.selectedThumbnailPath ||
      project.publishMeta.speakerRefPath ||
      project.thumbnails[0] ||
      "";
    const maskPath = project.publishMeta.maskPngPath || "";
    const userPrompt = nanoPrompt.trim() || `Create layered 9:16 thumbnail SVG for "${project.title}"`;

    const actionDetails: Record<NanoLayerAction, string> = {
      svg_layering: `Generate a 9:16 layered SVG via Nano Banana 3 (-m gemini-nano-banana-3 --task svg_layering) with separate background, foreground elements, and live editable vector <text>. Save to export/thumbnails/${project.id}_layered.svg.`,
      decompose: `Decompose ${baseImg || "the current thumbnail"} into separate background, foreground subject/diagram, and text layers (using Nano Banana 3 layer splitting or Canva separate-image-layers), assembling a 1080x1920 layered SVG at export/thumbnails/${project.id}_layered.svg.`,
      transparent_cutout: `Generate a transparent-background cutout asset (--background transparent --output-mime-type image/png) saved under scratch/${project.id}_build/layers/${project.id}_cutout.png (and register via register_layered_asset).`,
      conversational_edit: `Refine the previous generation conversationally using --previous-interaction-id "${interactionId || project.publishMeta.lastInteractionId || "<check latest interaction>"}" and prompt: "${userPrompt}".`,
      mask_edit: `Apply mask-targeted layer edit on ${baseImg || activeSvgPath} using edit mask "${maskPath || `scratch/${project.id}_build/layers/edit_mask.png`}" (--mask) and prompt: "${userPrompt}".`,
    };

    const claudeActionDetails: Record<NanoLayerAction, string> = {
      svg_layering: `Build a 1080x1920 layered SVG with separate background, foreground and live editable <text> groups. Use ${baseImg || "a real frame from the video"} as the image. Save to export/thumbnails/${project.id}_layered.svg.`,
      decompose: `Rebuild ${baseImg || "the current thumbnail"} as a 1080x1920 layered SVG at export/thumbnails/${project.id}_layered.svg: image background, vector shapes, and live <text> retyped from the picture.`,
      transparent_cutout: `Cut the subject out of ${baseImg || "the current thumbnail"} onto a transparent background, saved as scratch/${project.id}_build/layers/${project.id}_cutout.png. Use a background-removal tool that is already installed. If there is none, tell me the options (including Canva, which uploads the image) before doing anything.`,
      conversational_edit: `Edit ${activeSvgPath || "the current layered SVG"} in place, keeping its layer groups, following the prompt below.`,
      mask_edit: `Edit only the part of ${activeSvgPath || "the current layered SVG"} under the painted area of "${maskPath || `scratch/${project.id}_build/layers/edit_mask.png`}" (view the mask first), following the prompt below. Leave everything else unchanged.`,
    };

    const brief = buildAgentBrief(
      workspaceRoot,
      project,
      skills,
      executionMode,
      modelProfile,
      [
        `Task: ${isClaudeHost() ? "" : "Nano Banana 3 "}Layer & SVG Studio action (${nanoAction}) for project "${project.id}".`,
        (isClaudeHost() ? claudeActionDetails : actionDetails)[nanoAction],
        `Prompt: ${userPrompt}`,
        ...forHost({
          claude: [
            `Follow the video-thumbnail-designer steps, then call register_layered_asset(projectId="${project.id}", assetPath=...) so it loads live in Video Studio.`,
          ],
          antigravity: [
            `Note: If local gemini-api CLI lacks --task/--mask/--background flags, pass raw JSON via --body, call Gemini API directly, or use Canva separate-image-layers / SVG synthesis as fallback.`,
            `Call register_layered_asset(projectId="${project.id}", assetPath=..., interactionId=...) once finished so it loads live in Video Studio.`,
          ],
        }),
      ].join("\n"),
    );
    if (!runInSideChat && sameThreadBusy) {
      onNotice(`Wait for the current chat task to finish${isClaudeHost() ? "." : ", or switch to New side chat."}`);
      return;
    }
    const res = await dispatchToAgent(app, brief, { newConversation: runInSideChat, onNotice });
    if (res.sent && !runInSideChat) {
      await onStartSameThreadTask?.(isClaudeHost() ? "Layer action" : "Nano Banana 3 layer action");
    }
  };

  return (
    <div className="stack-lg">
      {/* Studio Toolbar */}
      <div className="surface-block row" style={{ justifyContent: "space-between", padding: "10px 14px" }}>
        <div className="row">
          <Layers size={15} color="var(--vs-accent-text)" />
          <select
            className="select select-compact"
            value={activeSvgPath}
            onChange={(e) => {
              setActiveSvgPath(e.target.value);
              onUpdateLayerMeta({ layeredSvgPath: e.target.value });
            }}
            aria-label="Layered SVG file"
          >
            {project.svgAssets.length === 0 ? (
              <option value="">No layered SVGs yet</option>
            ) : (
              project.svgAssets.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))
            )}
          </select>

          <button
            className="btn btn-sm btn-primary"
            onClick={async () => {
              const created = await onCreateEditableSvg();
              if (created) setActiveSvgPath(created);
            }}
          >
            New editable SVG
          </button>
        </div>

        <div className="row">
          <div className="segmented">
            <button
              className={`seg-btn ${toolMode === "select" ? "active" : ""}`}
              onClick={() => setToolMode("select")}
            >
              Edit layers
            </button>
            <button
              className={`seg-btn ${toolMode === "mask" ? "active" : ""}`}
              onClick={() => setToolMode("mask")}
            >
              <Paintbrush size={12} /> Paint mask
            </button>
          </div>

          <div className="segmented">
            <button className={`seg-btn ${coverMask === "none" ? "active" : ""}`} onClick={() => setCoverMask("none")}>
              9:16
            </button>
            <button className={`seg-btn ${coverMask === "ig34" ? "active" : ""}`} onClick={() => setCoverMask("ig34")}>
              3:4
            </button>
            <button className={`seg-btn ${coverMask === "ig45" ? "active" : ""}`} onClick={() => setCoverMask("ig45")}>
              4:5
            </button>
          </div>
        </div>
      </div>

      <div className="watch-workbench">
        {/* Left: Live 9:16 SVG Canvas + Mask Painter */}
        <div className="surface-block stack-md">
          <div
            className="layer-canvas-wrap"
            style={{
              cursor: toolMode === "select" && selectedLayer ? "grab" : undefined,
            }}
            onMouseDown={(e) => {
              if (e.button !== 0 || toolMode !== "select" || !selectedLayer) return;
              setCanvasDrag({
                startX: e.clientX,
                startY: e.clientY,
                origTx: selectedLayer.tx,
                origTy: selectedLayer.ty,
                idx: selectedLayer.idx,
                scale: selectedLayer.scale,
              });
            }}
            onMouseMove={(e) => {
              if (!canvasDrag || toolMode !== "select") return;
              const rect = e.currentTarget.getBoundingClientRect();
              const dx = Math.round(((e.clientX - canvasDrag.startX) * 1080) / rect.width);
              const dy = Math.round(((e.clientY - canvasDrag.startY) * 1920) / rect.height);
              updateLayerElement(canvasDrag.idx, (el) => {
                el.setAttribute(
                  "transform",
                  buildTransform(canvasDrag.origTx + dx, canvasDrag.origTy + dy, canvasDrag.scale),
                );
              });
            }}
            onMouseUp={() => setCanvasDrag(null)}
            onMouseLeave={() => setCanvasDrag(null)}
          >
            {sanitizedSvg ? (
              <div
                className="layer-svg-stage"
                dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
              />
            ) : (
              <div className="body-muted" style={{ padding: 28, textAlign: "center", marginTop: 140 }}>
                Click <strong>New editable SVG</strong> above to create a multi-layer 1080×1920 SVG from your thumbnail or generate one with {forHost({ claude: "Claude", antigravity: "Nano Banana 3" })}.
              </div>
            )}

            {coverMask !== "none" && (
              <svg className="overlay-svg" viewBox="0 0 1080 1920" preserveAspectRatio="none">
                <rect
                  x="0"
                  y={coverMask === "ig34" ? 240 : 285}
                  width="1080"
                  height={coverMask === "ig34" ? 1440 : 1350}
                  fill="none"
                  stroke="var(--vs-accent-fill)"
                  strokeWidth="6"
                  strokeDasharray="16 10"
                />
              </svg>
            )}

            {toolMode === "mask" && (
              <canvas
                ref={maskCanvasRef}
                width={540}
                height={960}
                className="mask-paint-canvas"
                onMouseDown={(e) => {
                  drawingRef.current = true;
                  paintOnMask(e);
                }}
                onMouseMove={(e) => {
                  if (drawingRef.current) paintOnMask(e);
                }}
                onMouseUp={() => {
                  drawingRef.current = false;
                }}
                onMouseLeave={() => {
                  drawingRef.current = false;
                }}
              />
            )}
          </div>

          {toolMode === "mask" && (
            <div className="row" style={{ justifyContent: "space-between" }}>
              <label className="row">
                <span className="muted">Brush:</span>
                <input
                  type="range"
                  min={10}
                  max={80}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                />
                <span className="num muted">{brushSize}px</span>
              </label>
              <div className="row">
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    const c = maskCanvasRef.current;
                    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
                  }}
                >
                  <Eraser size={12} /> Clear
                </button>
                <button className="btn btn-sm btn-primary" onClick={saveMaskPng}>
                  Save mask PNG
                </button>
              </div>
            </div>
          )}

          <div className="row" style={{ justifyContent: "space-between" }}>
            <button className="btn btn-sm" disabled={saving || !sanitizedSvg} onClick={handleSaveSvg}>
              <Save size={12} /> Save SVG
            </button>
            <div className="row">
              <button
                className="btn btn-sm"
                disabled={saving || !sanitizedSvg}
                onClick={() => exportRasterFromSvg("png")}
              >
                <Download size={12} /> Export PNG overlay
              </button>
              <button
                className="btn btn-sm btn-primary"
                disabled={saving || !sanitizedSvg}
                onClick={() => exportRasterFromSvg("jpeg")}
              >
                <Download size={12} /> Export 1080×1920 JPEG
              </button>
            </div>
          </div>
        </div>

        {/* Right: Nano Banana 3 AI Actions + Live Layer Tree & Vector Inspector */}
        <div className="stack-md">
          <section className="surface-block stack-md">
            <div className="section-header" style={{ marginBottom: 0 }}>
              <h3 className="section-heading">
                <Sparkles size={14} color="var(--vs-accent-text)" />{" "}
                {forHost({ claude: "Edit layers with Claude", antigravity: "Nano Banana 3 layer engine" })}
              </h3>
            </div>

            <select
              className="select"
              value={nanoAction}
              onChange={(e) => setNanoAction(e.target.value as NanoLayerAction)}
            >
              <option value="svg_layering">Generate layered SVG{isClaudeHost() ? "" : " (--task svg_layering)"}</option>
              <option value="decompose">Decompose thumbnail into editable layers</option>
              <option value="transparent_cutout">Transparent subject cutout{isClaudeHost() ? "" : " (--background transparent)"}</option>
              <option value="conversational_edit">{forHost({ claude: "Edit the current SVG", antigravity: "Conversational edit (--previous-interaction-id)" })}</option>
              <option value="mask_edit">Mask-targeted region edit{isClaudeHost() ? "" : " (--mask)"}</option>
            </select>

            {!isClaudeHost() && (nanoAction === "conversational_edit" || interactionId) && (
              <input
                className="input path-text"
                placeholder="Previous interaction ID (v1_...)"
                value={interactionId}
                onChange={(e) => setInteractionId(e.target.value)}
              />
            )}

            <textarea
              className="textarea"
              rows={2}
              placeholder="Describe layer split, text change, or masked region edit..."
              value={nanoPrompt}
              onChange={(e) => setNanoPrompt(e.target.value)}
            />

            <div className="row" style={{ justifyContent: "space-between" }}>
              {project.publishMeta.maskPngPath ? (
                <span className="status-text ok">Mask ready: {project.publishMeta.maskPngPath.split("/").pop()}</span>
              ) : (
                <span className="muted">Switch to Paint mask to target regions</span>
              )}
              <button
                className="btn btn-sm btn-primary"
                disabled={!runInSideChat && sameThreadBusy}
                onClick={handleRunNanoBanana}
              >
                {forHost({ claude: "Send to Claude", antigravity: "Run Nano Banana 3" })}
              </button>
            </div>
          </section>

          <section className="surface-block stack-md">
            <div className="section-header" style={{ marginBottom: 0 }}>
              <h3 className="section-heading">SVG layers ({layers.length})</h3>
            </div>

            {layers.length === 0 ? (
              <div className="body-muted">Load or create an editable SVG to inspect and edit layers.</div>
            ) : (
              <div>
                {layers.map((lyr) => {
                  const active = selectedLayer?.idx === lyr.idx;
                  return (
                    <div
                      key={lyr.id + lyr.idx}
                      className={`hairline-row layer-row ${dragOverIdx === lyr.idx ? "drag-over" : ""}`}
                      draggable
                      style={{
                        cursor: "grab",
                        background: active ? "var(--vs-accent-soft)" : "transparent",
                        padding: "7px 8px",
                        borderRadius: 6,
                      }}
                      onClick={() => setSelectedIdx(lyr.idx)}
                      onDragStart={() => setDragIdx(lyr.idx)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragIdx !== null && dragIdx !== lyr.idx) setDragOverIdx(lyr.idx);
                      }}
                      onDragLeave={() => {
                        if (dragOverIdx === lyr.idx) setDragOverIdx(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragIdx !== null) reorderLayer(dragIdx, lyr.idx);
                        setDragIdx(null);
                        setDragOverIdx(null);
                      }}
                      onDragEnd={() => {
                        setDragIdx(null);
                        setDragOverIdx(null);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setSelectedIdx(lyr.idx);
                        setCtxMenu({
                          x: e.clientX,
                          y: e.clientY,
                          header: lyr.name,
                          items: [
                            {
                              label: lyr.visible ? "Hide layer" : "Show layer",
                              onClick: () =>
                                updateLayerElement(lyr.idx, (el) => {
                                  if (lyr.visible) el.setAttribute("display", "none");
                                  else el.removeAttribute("display");
                                }),
                            },
                            { label: "Move up", onClick: () => moveLayer(lyr.idx, -1) },
                            { label: "Move down", onClick: () => moveLayer(lyr.idx, 1) },
                            {
                              label: "Reset position & scale",
                              onClick: () =>
                                updateLayerElement(lyr.idx, (el) => {
                                  el.removeAttribute("transform");
                                }),
                            },
                            {
                              label: "Delete layer",
                              danger: true,
                              separatorBefore: true,
                              onClick: () => deleteLayer(lyr.idx),
                            },
                          ],
                        });
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 600 }}>{lyr.name}</div>
                        <div className="muted">
                          {lyr.hasText ? `"${lyr.textContent?.slice(0, 32) || ""}"` : `<${lyr.tag}>`}
                        </div>
                      </div>
                      <div className="row" style={{ gap: 3 }}>
                        <button
                          className="btn btn-sm btn-ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            updateLayerElement(lyr.idx, (el) => {
                              if (lyr.visible) el.setAttribute("display", "none");
                              else el.removeAttribute("display");
                            });
                          }}
                          title="Toggle visibility"
                        >
                          {lyr.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                        </button>
                        <button
                          className="btn btn-sm btn-ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            moveLayer(lyr.idx, -1);
                          }}
                          title="Move back"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          className="btn btn-sm btn-ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            moveLayer(lyr.idx, 1);
                          }}
                          title="Move forward"
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          className="btn btn-sm btn-ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteLayer(lyr.idx);
                          }}
                          title="Delete layer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {selectedLayer && (
              <div className="stack-sm" style={{ borderTop: "1px solid var(--vs-border)", paddingTop: 10 }}>
                <strong>Edit · {selectedLayer.name}</strong>

                {selectedLayer.hasText && (
                  <div className="row">
                    <input
                      className="input"
                      style={{ flex: 2 }}
                      value={selectedLayer.textContent ?? ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateLayerElement(selectedLayer.idx, (el) => {
                          const target = el.tagName.toLowerCase() === "text" ? el : el.querySelector("text");
                          if (target) target.textContent = val;
                        });
                      }}
                      placeholder="Vector text"
                    />
                    <input
                      type="number"
                      className="input num"
                      style={{ width: 72 }}
                      min={16}
                      max={180}
                      value={selectedLayer.fontSize ?? 64}
                      onChange={(e) => {
                        const sz = Number(e.target.value) || 64;
                        updateLayerElement(selectedLayer.idx, (el) => {
                          const target = el.tagName.toLowerCase() === "text" ? el : el.querySelector("text");
                          target?.setAttribute("font-size", String(sz));
                        });
                      }}
                    />
                    <input
                      type="color"
                      value={selectedLayer.fill?.startsWith("#") ? selectedLayer.fill : "#ffffff"}
                      onChange={(e) => {
                        const col = e.target.value;
                        updateLayerElement(selectedLayer.idx, (el) => {
                          const target = el.tagName.toLowerCase() === "text" ? el : el.querySelector("text");
                          target?.setAttribute("fill", col);
                        });
                      }}
                      aria-label="Layer color"
                    />
                  </div>
                )}

                <div className="grid-2" style={{ gap: 8 }}>
                  <label className="row">
                    <span className="muted" style={{ width: 28 }}>X</span>
                    <input
                      type="range"
                      min={-540}
                      max={540}
                      value={selectedLayer.tx}
                      onChange={(e) => {
                        const tx = Number(e.target.value);
                        updateLayerElement(selectedLayer.idx, (el) => {
                          const tr = buildTransform(tx, selectedLayer.ty, selectedLayer.scale);
                          if (tr) el.setAttribute("transform", tr);
                          else el.removeAttribute("transform");
                        });
                      }}
                      style={{ flex: 1 }}
                    />
                    <span className="num muted">{selectedLayer.tx}</span>
                  </label>
                  <label className="row">
                    <span className="muted" style={{ width: 28 }}>Y</span>
                    <input
                      type="range"
                      min={-960}
                      max={960}
                      value={selectedLayer.ty}
                      onChange={(e) => {
                        const ty = Number(e.target.value);
                        updateLayerElement(selectedLayer.idx, (el) => {
                          const tr = buildTransform(selectedLayer.tx, ty, selectedLayer.scale);
                          if (tr) el.setAttribute("transform", tr);
                          else el.removeAttribute("transform");
                        });
                      }}
                      style={{ flex: 1 }}
                    />
                    <span className="num muted">{selectedLayer.ty}</span>
                  </label>
                  <label className="row">
                    <span className="muted" style={{ width: 42 }}>Scale</span>
                    <input
                      type="range"
                      min={0.4}
                      max={2.0}
                      step={0.05}
                      value={selectedLayer.scale}
                      onChange={(e) => {
                        const sc = Number(e.target.value);
                        updateLayerElement(selectedLayer.idx, (el) => {
                          const tr = buildTransform(selectedLayer.tx, selectedLayer.ty, sc);
                          if (tr) el.setAttribute("transform", tr);
                          else el.removeAttribute("transform");
                        });
                      }}
                      style={{ flex: 1 }}
                    />
                    <span className="num muted">{selectedLayer.scale.toFixed(2)}x</span>
                  </label>
                  <label className="row">
                    <span className="muted" style={{ width: 42 }}>Alpha</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={selectedLayer.opacity}
                      onChange={(e) => {
                        const op = Number(e.target.value);
                        updateLayerElement(selectedLayer.idx, (el) => {
                          el.setAttribute("opacity", op.toFixed(2));
                        });
                      }}
                      style={{ flex: 1 }}
                    />
                    <span className="num muted">{Math.round(selectedLayer.opacity * 100)}%</span>
                  </label>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
      <ContextMenu menu={ctxMenu} onClose={() => setCtxMenu(null)} />
    </div>
  );
};
