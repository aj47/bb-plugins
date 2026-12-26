// bb-plugin-open-in-finder — frontend.
//
// 1. Makes Finder the default target of the workspace Open button.
// 2. An "Assets" button in the thread header and an Assets panel tab that
//    list every local file the thread shared, each with Open, Quick Look,
//    Reveal in Finder and Copy path, plus "Show all in Finder", which opens
//    one Finder folder linking every asset.
// 3. A clicked PDF opens in the Mac's default app instead of a side panel tab.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  definePluginApp,
  experimental_useAppPanel,
  useRpc,
  type ExperimentalPanelController,
  type ExperimentalThreadTabProps,
  type PluginAppBuilder,
  type PluginFileOpenerProps,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { fileUrl, openedByGesture, showsFile, type Gesture } from "./gesture";
import type { Asset, rpcContract } from "./server";

// bb keeps the workspace Open button's default target in this client-local
// key (Settings → General → File preferences → Directory default).
const WORKSPACE_OPEN_TARGET_KEY = "bb.workspaceOpenTarget";
const FINDER_TARGET_ID = "finder";

function preferFinder(): void {
  const value = FINDER_TARGET_ID; // stored as a raw string, not JSON
  try {
    if (window.localStorage.getItem(WORKSPACE_OPEN_TARGET_KEY) === value) return;
    window.localStorage.setItem(WORKSPACE_OPEN_TARGET_KEY, value);
    // atomWithStorage only listens for `storage` events, which setItem does
    // not fire in the same window, so dispatch one for the live session.
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: WORKSPACE_OPEN_TARGET_KEY,
        newValue: value,
        storageArea: window.localStorage,
      }),
    );
  } catch {
    // Storage can be unavailable; bb then keeps its own default.
  }
}

const ASSETS_TAB = { id: "assets", context: { kind: "thread" }, availability: "action" } as const;
const POLL_MS = 3000;

type Action = "open" | "reveal" | "preview" | "quicklook" | "collect";
type Filter = "all" | "media" | "docs" | "other";

const KIND_ICON: Record<Asset["kind"], string> = {
  image: "Image",
  video: "Film",
  audio: "Music",
  pdf: "FileText",
  doc: "FileText",
  other: "File",
  folder: "Folder",
};

function matches(asset: Asset, filter: Filter): boolean {
  if (filter === "all") return true;
  if (filter === "media") return asset.kind === "image" || asset.kind === "video" || asset.kind === "audio";
  if (filter === "docs") return asset.kind === "pdf" || asset.kind === "doc";
  return asset.kind === "other" || asset.kind === "folder";
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function useAssets(threadId: string) {
  const rpc = useRpc<typeof rpcContract>();
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const result = await rpc.call("list", { threadId });
        if (cancelled) return;
        setAssets((prev) => (prev && JSON.stringify(prev) === JSON.stringify(result.assets) ? prev : result.assets));
        setError(null);
      } catch (cause) {
        if (!cancelled) setError(message(cause));
      }
      if (!cancelled) timer = setTimeout(tick, document.hidden ? POLL_MS * 5 : POLL_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [rpc, threadId]);
  return { assets, error };
}

function useThumbs(threadId: string, assets: Asset[]) {
  const rpc = useRpc<typeof rpcContract>();
  const [urls, setUrls] = useState<Record<string, string>>({});
  const requested = useRef(new Set<string>());
  useEffect(() => {
    const missing = assets
      .filter((a) => a.kind !== "folder" && !requested.current.has(`${a.path}\0${a.mtimeMs}`))
      .slice(0, 40);
    if (missing.length === 0) return;
    for (const a of missing) requested.current.add(`${a.path}\0${a.mtimeMs}`);
    rpc.call("thumbs", { threadId, paths: missing.map((a) => a.path) }).then(
      (result) => setUrls((prev) => ({ ...prev, ...result.urls })),
      () => {},
    );
  }, [rpc, threadId, assets]);
  return urls;
}

function IconButton({
  icon,
  label,
  onClick,
}: {
  icon: string;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <Icon name={icon} fallback="File" className="size-3.5" />
    </button>
  );
}

function ToolbarButton({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
    >
      <Icon name={icon} fallback="File" className="size-3.5" />
      {label}
    </button>
  );
}

function AssetRow({
  asset,
  thumb,
  onAct,
}: {
  asset: Asset;
  thumb: string | undefined;
  onAct: (action: Action, paths?: string[]) => void;
}) {
  const [broken, setBroken] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(asset.path).then(
      () => toast.success("Path copied"),
      () => toast.error("Couldn't copy the path"),
    );
  };
  const meta = [formatSize(asset.size), asset.sources.includes("you") ? "from you" : asset.sources.includes("chat") ? null : "written"]
    .filter(Boolean)
    .join(" · ");
  return (
    <li
      className="group flex cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent/60"
      onDoubleClick={() => onAct("open", [asset.path])}
      title={asset.path}
    >
      <button
        type="button"
        aria-label={`Quick Look ${asset.name}`}
        onClick={() => onAct(asset.kind === "folder" ? "open" : "quicklook", [asset.path])}
        className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded border bg-muted/40"
      >
        {thumb && !broken ? (
          <img src={thumb} alt="" className="size-full object-cover" onError={() => setBroken(true)} />
        ) : (
          <Icon name={KIND_ICON[asset.kind]} fallback="File" className="size-4 text-muted-foreground" />
        )}
      </button>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm">{asset.name}</div>
        <div className="truncate text-xs text-muted-foreground">
          {asset.dir}
          {meta ? <span> · {meta}</span> : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center opacity-60 group-hover:opacity-100">
        <IconButton icon="ExternalLink" label="Open in default app" onClick={() => onAct("open", [asset.path])} />
        {asset.kind !== "folder" && (
          <IconButton icon="Eye" label="Quick Look" onClick={() => onAct("quicklook", [asset.path])} />
        )}
        <IconButton icon="FolderOpen" label="Reveal in Finder" onClick={() => onAct("reveal", [asset.path])} />
        <IconButton icon="Copy" label="Copy path" onClick={copy} />
      </div>
    </li>
  );
}

function AssetsPanel({ threadId }: ExperimentalThreadTabProps) {
  const rpc = useRpc<typeof rpcContract>();
  const { assets, error } = useAssets(threadId);
  const [filter, setFilter] = useState<Filter>("all");
  const [showWritten, setShowWritten] = useState(false);

  const shared = useMemo(() => (assets ?? []).filter((a) => a.sources.includes("chat") || a.sources.includes("you")), [assets]);
  const written = useMemo(() => (assets ?? []).filter((a) => !a.sources.includes("chat") && !a.sources.includes("you")), [assets]);
  const visibleShared = shared.filter((a) => matches(a, filter));
  const visibleWritten = written.filter((a) => matches(a, filter));
  const listed = showWritten || shared.length === 0 ? [...visibleShared, ...visibleWritten] : visibleShared;
  const thumbs = useThumbs(threadId, listed);

  const act = useCallback(
    (action: Action, paths?: string[]) => {
      rpc.call("act", { threadId, action, ...(paths ? { paths } : {}) }).then(
        () => {},
        (cause) => toast.error(message(cause)),
      );
    },
    [rpc, threadId],
  );

  if (error && !assets) return <div className="p-4 text-sm text-muted-foreground">Couldn't read this thread: {error}</div>;
  if (!assets) return <div className="p-4 text-sm text-muted-foreground">Finding files…</div>;
  if (assets.length === 0) {
    return (
      <div className="p-4 text-sm text-muted-foreground">
        No local files in this thread yet. Paths the agent shares, files you attach and files it writes show up here.
      </div>
    );
  }

  const files = listed.filter((a) => a.kind !== "folder");
  const viewable = files.filter((a) => a.kind === "image" || a.kind === "pdf");
  const filters: Array<[Filter, string]> = [
    ["all", "All"],
    ["media", "Media"],
    ["docs", "Docs"],
    ["other", "Other"],
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b p-2">
        <ToolbarButton
          icon="FolderOpen"
          label="Show all in Finder"
          disabled={listed.length === 0}
          onClick={() => act("collect", listed.map((a) => a.path))}
        />
        <ToolbarButton
          icon="Eye"
          label="Quick Look all"
          disabled={files.length === 0}
          onClick={() => act("quicklook", files.map((a) => a.path))}
        />
        {viewable.length > 1 && (
          <ToolbarButton icon="Image" label="Open in Preview" onClick={() => act("preview", viewable.map((a) => a.path))} />
        )}
      </div>
      <div className="flex items-center gap-1 px-2 pt-2">
        {filters.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={cn(
              "h-6 rounded-full px-2.5 text-xs",
              filter === id ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {shared.length > 0 && (
          <ul className="flex flex-col">
            {visibleShared.map((a) => (
              <AssetRow key={a.path} asset={a} thumb={thumbs[a.path]} onAct={act} />
            ))}
            {visibleShared.length === 0 && <li className="px-2 py-3 text-xs text-muted-foreground">Nothing of this kind shared.</li>}
          </ul>
        )}
        {written.length > 0 && (
          <div className="mt-2">
            {shared.length > 0 && (
              <button
                type="button"
                onClick={() => setShowWritten((v) => !v)}
                className="flex w-full items-center gap-1 px-2 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                <Icon name={showWritten ? "ChevronDown" : "ChevronRight"} fallback="File" className="size-3.5" />
                Other files the agent wrote ({visibleWritten.length})
              </button>
            )}
            {(showWritten || shared.length === 0) && (
              <ul className="flex flex-col">
                {visibleWritten.map((a) => (
                  <AssetRow key={a.path} asset={a} thumb={thumbs[a.path]} onAct={act} />
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// Header button: "Assets 4" on threads that shared files.
function useAssetCounts({ threadIds }: { threadIds: readonly string[] }): ReadonlyMap<string, number> {
  const rpc = useRpc<typeof rpcContract>();
  const [counts, setCounts] = useState<ReadonlyMap<string, number>>(new Map());
  const key = threadIds.join(",");
  useEffect(() => {
    const ids = key ? key.split(",").slice(0, 50) : [];
    if (ids.length === 0) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const result = await rpc.call("counts", { threadIds: ids });
        if (cancelled) return;
        setCounts((prev) => {
          const next = new Map(prev);
          let changed = false;
          for (const [id, n] of Object.entries(result.counts)) {
            if (next.get(id) !== n) {
              next.set(id, n);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      } catch {
        // keep the last counts
      }
      if (!cancelled) timer = setTimeout(tick, document.hidden ? 30000 : 5000);
    };
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [rpc, key]);
  return counts;
}

// The focused surface's side panel, captured from the thread action below:
// content scripts have no panel of their own.
let focusedPanel: ExperimentalPanelController | null = null;
let gesture: Gesture | null = null;

function isMacDesktop(): boolean {
  return "bbDesktop" in window && navigator.userAgent.includes("Macintosh");
}

// bb's own PDF viewer is a plugin too, so while this opener is the pick,
// `Original` cannot show PDFs. Load the file into the browser's viewer the way
// the bundled one does.
function PdfViewer({ path, source, Original }: PluginFileOpenerProps) {
  const url = fileUrl(path, source);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    const abort = new AbortController();
    let created: string | null = null;
    setBlobUrl(null);
    setError(null);
    (async () => {
      const response = await fetch(url, { credentials: "same-origin", signal: abort.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      // Never frame another type, such as HTML, on bb's origin.
      if (response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/pdf") {
        throw new Error("the file is not a PDF");
      }
      const blob = await response.blob();
      if (abort.signal.aborted) return;
      created = URL.createObjectURL(blob);
      setBlobUrl(created);
    })().catch((cause) => {
      if (!abort.signal.aborted) setError(message(cause));
    });
    return () => {
      abort.abort();
      if (created) URL.revokeObjectURL(created);
    };
  }, [url]);
  if (!url) return <Original />;
  if (error) return <div className="p-4 text-sm text-muted-foreground">Couldn't load this PDF: {error}</div>;
  if (!blobUrl) return <div className="p-4 text-sm text-muted-foreground">Loading PDF…</div>;
  return <iframe src={blobUrl} title={path} className="block h-full w-full border-0" />;
}

// bb reuses one instance when switching between tabs of the same opener, so key
// it by file: each PDF decides for itself where to open.
function PdfOpener(props: PluginFileOpenerProps) {
  return <PdfTab key={`${props.source.kind}:${props.path}`} {...props} />;
}

function PdfTab(props: PluginFileOpenerProps) {
  const { path, source } = props;
  const rpc = useRpc<typeof rpcContract>();
  const panel = experimental_useAppPanel();
  // Decided once, on the mount that the click caused.
  const [before] = useState(() => (openedByGesture(gesture, path, Date.now()) ? gesture : null));
  const [inBb, setInBb] = useState(before === null);
  const started = useRef(false);

  useLayoutEffect(() => {
    if (!before || started.current) return;
    started.current = true;
    rpc
      .call("openPdf", {
        path,
        kind: source.kind,
        threadId: source.threadId,
        environmentId: source.environmentId,
        hostId: source.experimental_hostId ?? null,
      })
      .then(
        ({ opened }) => {
          if (!opened) return setInBb(true);
          const tab = panel.getTabs().tabs.find((t) => showsFile(t, path));
          if (!tab || !panel.closeTab(tab.key)) return setInBb(true);
          // Put the side panel back as it was before the click.
          if (before.panel && !before.panel.open) panel.close();
          else if (before.panel?.selectedKey) panel.selectTab(before.panel.selectedKey);
        },
        (cause) => {
          setInBb(true);
          toast.error(`Couldn't open the PDF in its app: ${message(cause)}`);
        },
      );
  }, [before, panel, path, rpc, source]);

  return inBb ? <PdfViewer {...props} /> : null;
}

function registerPdfOpener(app: PluginAppBuilder) {
  app.contentScripts.register({
    id: "panel-before-gesture",
    mount({ signal }) {
      const record = () => {
        gesture = { at: Date.now(), panel: focusedPanel?.getTabs() ?? null };
      };
      window.addEventListener("click", record, { capture: true, signal });
      window.addEventListener("keydown", record, { capture: true, signal });
    },
  });

  app.slots.fileOpener({
    id: "default-app",
    title: "default app",
    extensions: ["pdf"],
    component: PdfOpener,
  });
}

export default definePluginApp((app) => {
  // Phones and browsers cannot open this Mac's apps; they keep bb's PDF viewer.
  if (isMacDesktop()) registerPdfOpener(app);

  app.contentScripts.register({
    id: "prefer-finder",
    mount() {
      // Finder only exists on the Mac running the desktop app.
      if (!navigator.userAgent.includes("Macintosh")) return;
      preferFinder();
    },
  });

  app.slots.experimental_tab({
    ...ASSETS_TAB,
    title: "Assets",
    icon: "FolderOpen",
    tooltip: "Files shared in this thread",
    layout: "flush",
    component: AssetsPanel,
  });

  app.slots.experimental_threadAction({
    id: "assets",
    title: "Assets",
    icon: "FolderOpen",
    group: "z_assets",
    placement: "header",
    useData: useAssetCounts,
    item: ({ thread, data, experimental_panel }) => {
      focusedPanel = experimental_panel;
      const count = data.get(thread.id) ?? 0;
      if (count === 0) return null;
      return {
        label: `Assets ${count}`,
        icon: "FolderOpen",
        run: () => {
          experimental_panel.toggleTab({ tab: ASSETS_TAB });
        },
      };
    },
  });
});
