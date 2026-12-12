import React, { useEffect, useMemo, useState } from "react";
import { RotateCcw, ShieldCheck } from "lucide-react";
import type { WorkspaceBucketUsage, WorkspaceCleanupBucketId } from "../types";
import { formatBytesClient } from "../utils";

interface WorkspaceResetPanelProps {
  usage: WorkspaceBucketUsage[];
  onCleanWorkspace: (targets: WorkspaceCleanupBucketId[]) => Promise<void>;
  onClose?: () => void;
}

export const WorkspaceResetPanel: React.FC<WorkspaceResetPanelProps> = ({
  usage,
  onCleanWorkspace,
  onClose,
}) => {
  const [selected, setSelected] = useState<Set<WorkspaceCleanupBucketId>>(
    () => new Set(usage.filter((u) => u.defaultSelected).map((u) => u.id)),
  );
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSelected((prev) => {
      if (prev.size > 0) return prev;
      return new Set(usage.filter((u) => u.defaultSelected).map((u) => u.id));
    });
  }, [usage]);

  const { selectedBytes, selectedFiles, chosenTargets } = useMemo(() => {
    let bytes = 0;
    let files = 0;
    const targets: WorkspaceCleanupBucketId[] = [];
    for (const u of usage) {
      if (selected.has(u.id)) {
        bytes += u.bytes;
        files += u.fileCount;
        targets.push(u.id);
      }
    }
    return { selectedBytes: bytes, selectedFiles: files, chosenTargets: targets };
  }, [usage, selected]);

  const toggleBucket = (id: WorkspaceCleanupBucketId) => {
    setConfirming(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="cleanup-panel stack-md">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div className="row" style={{ gap: 6 }}>
          <RotateCcw size={14} color="var(--vs-accent-text)" />
          <strong>Reset workspace storage</strong>
        </div>
        {onClose && (
          <button className="btn btn-sm btn-ghost" onClick={onClose}>
            Close
          </button>
        )}
      </div>

      <div className="stack-sm">
        {usage.map((bucket) => {
          const checked = selected.has(bucket.id);
          return (
            <label
              key={bucket.id}
              className={`cleanup-item ${checked ? "active" : ""}`}
            >
              <div className="row" style={{ alignItems: "flex-start", flexWrap: "nowrap", flex: 1, minWidth: 0 }}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={busy}
                  onChange={() => toggleBucket(bucket.id)}
                  style={{ marginTop: 3 }}
                />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{bucket.label}</div>
                  <div className="muted path-text">{bucket.pathHint}</div>
                </div>
              </div>
              <span className="num muted" style={{ flexShrink: 0, fontWeight: 600 }}>
                {bucket.fileCount} files · {formatBytesClient(bucket.bytes)}
              </span>
            </label>
          );
        })}
      </div>

      <div className="row muted" style={{ gap: 6, alignItems: "flex-start", flexWrap: "nowrap" }}>
        <ShieldCheck size={14} color="var(--vs-ok)" style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          Preserves <span className="path-text">video-studio-plugin/</span>,{" "}
          <span className="path-text">skills/</span>,{" "}
          <span className="path-text">scripts/</span>,{" "}
          <span className="path-text">assets/fonts/</span>,{" "}
          <span className="path-text">assets/audio/</span>,{" "}
          <span className="path-text">styles/</span>,{" "}
          <span className="path-text">templates/</span>, and{" "}
          <span className="path-text">workflows/</span>.
        </span>
      </div>

      <div className="row" style={{ justifyContent: "space-between" }}>
        <span className="num muted">
          Selected: <strong>{selectedFiles}</strong> file(s) · <strong>{formatBytesClient(selectedBytes)}</strong>
        </span>

        {confirming ? (
          <div className="row">
            <button
              className="btn btn-sm btn-danger-soft"
              disabled={busy || chosenTargets.length === 0}
              onClick={async () => {
                setBusy(true);
                try {
                  await onCleanWorkspace(chosenTargets);
                  setConfirming(false);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Cleaning..." : "Confirm permanent reset"}
            </button>
            <button
              className="btn btn-sm btn-ghost"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            className="btn btn-sm btn-danger-soft"
            disabled={busy || chosenTargets.length === 0 || (selectedBytes === 0 && selectedFiles === 0)}
            onClick={() => setConfirming(true)}
          >
            Clean selected ({formatBytesClient(selectedBytes)})
          </button>
        )}
      </div>
    </div>
  );
};
