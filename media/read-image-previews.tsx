// Expandable previews under the timeline rows where an agent read an image.
//
// File reads are a core timeline kind, so a plugin cannot replace their
// renderer. The row header does carry the full path in its `title` attribute
// ("Read file /abs/room_front.png 2s"), so this overlay watches the timeline
// DOM, appends a small host element to each such row, and portals a
// "Show image" toggle into it. The expanded image opens bb's own lightbox.
// The timeline is windowed, so rows mount and unmount as you scroll; the
// expanded state is kept per row id so it survives that.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { experimental_ImageLightbox as ImageLightbox, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";

const ROW_SELECTOR = "[data-timeline-row-id]";
const TITLE_SELECTOR = `${ROW_SELECTOR} span[title]`;
const HOST_ATTR = "data-bb-media-read-preview";
// Labels bb and the provider bridges use for file reads and image views.
const READ_LABEL = /^(?:read|reading|viewed|viewing)\b/i;
// The absolute path of an image file; greedy so paths with spaces survive,
// and anchored on whitespace or the end so trailing durations are dropped.
const IMAGE_PATH = /(\/.*\.(?:png|jpe?g|gif|webp|avif|svg))(?=\s|$)/i;
const URL_TTL_MS = 50 * 60 * 1000;

type Target = { rowId: string; file: string; host: HTMLElement };

const expandedRows = new Set<string>();
const urlCache = new Map<string, { url: string; at: number }>();

function imagePathFromTitle(title: string): string | null {
  if (!READ_LABEL.test(title)) return null;
  return IMAGE_PATH.exec(title)?.[1] ?? null;
}

function scan(): Target[] {
  const targets: Target[] = [];
  const seen = new Set<string>();
  for (const span of document.querySelectorAll<HTMLElement>(TITLE_SELECTOR)) {
    const file = imagePathFromTitle(span.title);
    if (file === null) continue;
    const row = span.closest<HTMLElement>(ROW_SELECTOR);
    const rowId = row?.getAttribute("data-timeline-row-id");
    if (!row || !rowId || seen.has(rowId)) continue;
    seen.add(rowId);
    let host = row.querySelector<HTMLElement>(`:scope > [${HOST_ATTR}]`);
    if (host === null) {
      host = document.createElement("div");
      host.setAttribute(HOST_ATTR, "");
      row.appendChild(host);
    }
    targets.push({ rowId, file, host });
  }
  return targets;
}

function sameTargets(a: Target[], b: Target[]): boolean {
  return (
    a.length === b.length &&
    a.every((t, i) => t.rowId === b[i].rowId && t.file === b[i].file && t.host === b[i].host)
  );
}

function ReadImagePreview({ rowId, file }: { rowId: string; file: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const [expanded, setExpanded] = useState(() => expandedRows.has(rowId));
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const name = file.split("/").pop() ?? file;

  useEffect(() => {
    if (!expanded) return;
    const cached = urlCache.get(file);
    if (cached && Date.now() - cached.at < URL_TTL_MS) {
      setUrl(cached.url);
      return;
    }
    let cancelled = false;
    rpc.call("preview", { file }).then(
      (result) => {
        urlCache.set(file, { url: result.url, at: Date.now() });
        if (!cancelled) {
          setUrl(result.url);
          setError(null);
        }
      },
      (cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [rpc, file, expanded]);

  const toggle = () => {
    const next = !expanded;
    if (next) expandedRows.add(rowId);
    else expandedRows.delete(rowId);
    setExpanded(next);
  };

  return (
    <div className="mb-1 ml-6 flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={toggle}
        className="text-xs text-muted-foreground hover:text-foreground"
        aria-expanded={expanded}
      >
        {expanded ? "▾ Hide image" : "▸ Show image"}
      </button>
      {expanded && error && <div className="text-xs text-muted-foreground">Can't show {name}: {error}</div>}
      {expanded && !error && !url && <div className="text-xs text-muted-foreground">Loading {name}…</div>}
      {expanded && url && (
        <img
          src={url}
          alt={name}
          title={file}
          onClick={() => setLightboxOpen(true)}
          className="max-h-80 max-w-full cursor-zoom-in rounded-md border object-contain"
        />
      )}
      {lightboxOpen && (
        <ImageLightbox
          isOpen
          imageSrc={url}
          imageAlt={name}
          title={name}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </div>
  );
}

export function ReadImagePreviews() {
  const [targets, setTargets] = useState<Target[]>([]);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const next = scan();
      setTargets((prev) => (sameTargets(prev, next) ? prev : next));
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(update);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["title"],
    });
    update();
    return () => {
      observer.disconnect();
      if (frame !== 0) cancelAnimationFrame(frame);
      for (const host of document.querySelectorAll(`[${HOST_ATTR}]`)) host.remove();
    };
  }, []);

  return (
    <>
      {targets.map((t) =>
        createPortal(<ReadImagePreview rowId={t.rowId} file={t.file} />, t.host, t.rowId),
      )}
    </>
  );
}
