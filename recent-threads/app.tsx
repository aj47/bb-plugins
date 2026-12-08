// bb-plugin-recent-threads — a sidebar thread list sorted by recent activity.
//
// Replaces the sidebar's scroll area (`experimental_threadList`) with one flat
// list, newest activity first. bb's numbered jump shortcuts (thread.jump.1–9,
// Cmd+1…9 on macOS) target rows in DOM order, so Cmd+1 opens the most recent
// thread, Cmd+2 the next, and so on. Pinned threads can sit on top, mix into
// the list by recency, or be hidden so they never take a number.
import { toast } from "sonner";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import {
  definePluginApp,
  experimental_resolveThreadStatus as resolveThreadStatus,
  experimental_ThreadActionsContextMenu as ThreadActionsContextMenu,
  experimental_ThreadActionsMenu as ThreadActionsMenu,
  experimental_ProviderIcon as ProviderIcon,
  experimental_ThreadStatusGlyph as ThreadStatusGlyph,
  experimental_useProviders as useProviders,
  experimental_useSidebarThreads as useSidebarThreads,
  experimental_useSidebarThreadSplit as useSidebarThreadSplit,
  experimental_useThreadActions as useThreadActions,
  ThreadTitle,
  useSidebarThreadDraft,
  useSidebarThreadRowStatus,
  useSidebarThreadShortcut,
  useSdk,
  type PluginBrowserBbSdk,
  type PluginSidebarThread,
  type PluginThreadActionTarget,
  type PluginThreadListProps,
} from "@get-bb/plugin-sdk/app";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Preferences: per window, in localStorage, synced across windows by the
// `storage` event. Read synchronously so the first paint already has the
// final order and Cmd+N never lands on a row that is about to move.

type PinnedMode = "hidden" | "top" | "mixed";
/** Threads a schedule started: in their own section below, mixed in, or hidden. */
type AutomationsMode = "split" | "mixed" | "hidden";
/**
 * How much of each Today row shows: one line (title only), the default (two
 * lines of the latest message, one line per next step), or expanded (four
 * lines of the message, two per next step).
 */
type TodayDensity = "collapsed" | "default" | "expanded";
interface Prefs {
  pinned: PinnedMode;
  runningFirst: boolean;
  subThreads: boolean;
  automations: AutomationsMode;
  /** Open or closed per group; groups not listed use DEFAULT_GROUP_OPEN. */
  groupOpen: Partial<Record<GroupKey, boolean>>;
  preview: boolean;
  todayDensity: TodayDensity;
  /** Per-thread overrides of the group's mode, set from a row's menu. */
  rowDensity: Record<string, TodayDensity>;
}

/**
 * Time groups, newest first. The recent ones start open with previews; older
 * ones start collapsed, so they stay out of the way and out of Cmd+1…9.
 */
type GroupKey = "pinned" | "today" | "yesterday" | "week" | "earlier" | "automations";
const GROUP_LABEL: Record<GroupKey, string> = {
  pinned: "Pinned",
  today: "Today",
  yesterday: "Yesterday",
  week: "This week",
  earlier: "Earlier",
  automations: "Automations",
};
const DEFAULT_GROUP_OPEN: Record<GroupKey, boolean> = {
  pinned: true,
  today: true,
  yesterday: true,
  week: false,
  earlier: false,
  automations: false,
};
/** Groups whose rows get the second line with the latest message. */
const PREVIEW_GROUPS = new Set<GroupKey>(["pinned", "today"]);
const DEFAULT_PREFS: Prefs = {
  pinned: "hidden",
  runningFirst: true,
  subThreads: false,
  automations: "split",
  groupOpen: {},
  preview: true,
  todayDensity: "default",
  rowDensity: {},
};
/** Oldest row overrides are dropped past this, so the saved prefs stay small. */
const MAX_ROW_OVERRIDES = 200;
const TODAY_DENSITIES: readonly TodayDensity[] = ["collapsed", "default", "expanded"];
const TODAY_DENSITY_OPTIONS: readonly [TodayDensity, string, string][] = [
  ["collapsed", "Collapsed (one line)", "ChevronsDownUp"],
  ["default", "Default", "Rows"],
  ["expanded", "Expanded", "ChevronsUpDown"],
];
const AUTOMATIONS_MODES: readonly AutomationsMode[] = ["split", "mixed", "hidden"];
const PREFS_KEY = "bb-plugin-recent-threads:prefs";
const PINNED_MODES: readonly PinnedMode[] = ["hidden", "top", "mixed"];

function parseGroupOpen(value: unknown): Partial<Record<GroupKey, boolean>> {
  if (typeof value !== "object" || value === null) return {};
  const result: Partial<Record<GroupKey, boolean>> = {};
  for (const key of Object.keys(GROUP_LABEL) as GroupKey[]) {
    const open = (value as Record<string, unknown>)[key];
    if (typeof open === "boolean") result[key] = open;
  }
  return result;
}

function parseRowDensity(value: unknown): Record<string, TodayDensity> {
  if (typeof value !== "object" || value === null) return {};
  const result: Record<string, TodayDensity> = {};
  for (const [threadId, density] of Object.entries(value as Record<string, unknown>)) {
    if (TODAY_DENSITIES.includes(density as TodayDensity)) result[threadId] = density as TodayDensity;
  }
  return result;
}

function parsePrefs(raw: string | null): Prefs {
  if (raw === null) return DEFAULT_PREFS;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return DEFAULT_PREFS;
    const record = value as Record<string, unknown>;
    return {
      pinned: PINNED_MODES.includes(record.pinned as PinnedMode)
        ? (record.pinned as PinnedMode)
        : DEFAULT_PREFS.pinned,
      runningFirst:
        typeof record.runningFirst === "boolean" ? record.runningFirst : DEFAULT_PREFS.runningFirst,
      subThreads:
        typeof record.subThreads === "boolean" ? record.subThreads : DEFAULT_PREFS.subThreads,
      automations: AUTOMATIONS_MODES.includes(record.automations as AutomationsMode)
        ? (record.automations as AutomationsMode)
        : DEFAULT_PREFS.automations,
      groupOpen: parseGroupOpen(record.groupOpen),
      preview: typeof record.preview === "boolean" ? record.preview : DEFAULT_PREFS.preview,
      todayDensity: TODAY_DENSITIES.includes(record.todayDensity as TodayDensity)
        ? (record.todayDensity as TodayDensity)
        : DEFAULT_PREFS.todayDensity,
      rowDensity: parseRowDensity(record.rowDensity),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

const prefsListeners = new Set<() => void>();
let prefsRaw: string | null | undefined;
let prefsCache: Prefs = DEFAULT_PREFS;

function readPrefs(): Prefs {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(PREFS_KEY);
  } catch {
    // Storage blocked: fall back to defaults.
  }
  if (raw !== prefsRaw) {
    prefsRaw = raw;
    prefsCache = parsePrefs(raw);
  }
  return prefsCache;
}

function writePrefs(next: Prefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // Storage blocked: the change lasts until reload.
    prefsRaw = undefined;
    prefsCache = next;
  }
  for (const listener of prefsListeners) listener();
}

function subscribePrefs(listener: () => void): () => void {
  prefsListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === PREFS_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    prefsListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function usePrefs(): [Prefs, (patch: Partial<Prefs>) => void] {
  const prefs = useSyncExternalStore(subscribePrefs, readPrefs, () => DEFAULT_PREFS);
  const update = useCallback((patch: Partial<Prefs>) => {
    writePrefs({ ...readPrefs(), ...patch });
  }, []);
  return [prefs, update];
}

// ---------------------------------------------------------------------------
// Switching between this list and bb's own list
//
// The sidebar shows the list named by the `sidebar.threadListProvider` UI
// preference, shared by every window. "__automatic__" picks the first list
// from a plugin other than bb's bundled one, which is this one while it is
// the only such plugin.

const OUR_LIST = "recent-threads/recent";
const BB_LIST = "thread-list/thread-list";
const PROVIDER_KEY = "sidebar.threadListProvider";

// Commands run outside React, so an always-mounted overlay hands them the SDK.
let sdkForCommands: PluginBrowserBbSdk | null = null;

function SdkBridge() {
  const sdk = useSdk();
  useEffect(() => {
    sdkForCommands = sdk;
    return () => {
      if (sdkForCommands === sdk) sdkForCommands = null;
    };
  }, [sdk]);
  return null;
}

async function setListProvider(sdk: PluginBrowserBbSdk, provider: "ours" | "bb" | "toggle") {
  const { preferences } = await sdk.system.uiPreferences.list();
  const entry = preferences[PROVIDER_KEY];
  const oursActive = entry.value === OUR_LIST || entry.value === "__automatic__";
  const useOurs = provider === "toggle" ? !oursActive : provider === "ours";
  await sdk.system.uiPreferences.set({
    key: PROVIDER_KEY,
    value: useOurs ? OUR_LIST : BB_LIST,
    expectedRevision: entry.revision,
  });
}

// ---------------------------------------------------------------------------
// Ordering

const BUSY_STATUSES = new Set(["starting", "active", "stopping"]);
const isBusy = (thread: PluginSidebarThread) => BUSY_STATUSES.has(thread.status);

/**
 * When the thread last did something worth looking at. `latestAttentionAt`
 * moves when the agent finishes or needs input and, unlike `updatedAt`, does
 * not move when you merely open the thread, so jumping with Cmd+N does not
 * reshuffle the list under you.
 */
const recencyOf = (thread: PluginSidebarThread) =>
  Math.max(thread.latestAttentionAt || 0, thread.createdAt || 0);

interface Row {
  thread: PluginSidebarThread;
  recency: number;
  busy: boolean;
  /** Visible sub-threads folded into this row when sub-threads are off. */
  children: PluginSidebarThread[];
}

/** bb's Automations plugin stamps every thread a schedule starts. */
const AUTOMATIONS_PLUGIN_ID = "automations";
const isAutomation = (row: Row) =>
  row.thread.originPluginId === AUTOMATIONS_PLUGIN_ID && !row.thread.isPinned;

interface Partition {
  main: Row[];
  automations: Row[];
}

function partitionRows(threads: readonly PluginSidebarThread[], prefs: Prefs): Partition {
  const rows = buildRows(threads, prefs);
  if (prefs.automations === "mixed") return { main: rows, automations: [] };
  const main = rows.filter((row) => !isAutomation(row));
  const automations = prefs.automations === "split" ? rows.filter(isAutomation) : [];
  return { main, automations };
}

interface Group {
  key: GroupKey;
  rows: Row[];
}

const DAY_MS = 86_400_000;

/** Splits the sorted rows into time groups; empty groups are left out. */
function groupRows({ main, automations }: Partition, prefs: Prefs, now: number): Group[] {
  const today = new Date(now);
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const bucketOf = (row: Row): GroupKey => {
    if (prefs.pinned === "top" && row.thread.isPinned) return "pinned";
    if (row.busy || row.recency >= midnight) return "today";
    if (row.recency >= midnight - DAY_MS) return "yesterday";
    if (row.recency >= midnight - 6 * DAY_MS) return "week";
    return "earlier";
  };
  const byKey = new Map<GroupKey, Row[]>();
  for (const row of main) {
    const key = bucketOf(row);
    const rows = byKey.get(key) ?? [];
    rows.push(row);
    byKey.set(key, rows);
  }
  if (automations.length > 0) byKey.set("automations", automations);
  const order: GroupKey[] = ["pinned", "today", "yesterday", "week", "earlier", "automations"];
  return order.flatMap((key) => {
    const rows = byKey.get(key);
    return rows === undefined ? [] : [{ key, rows }];
  });
}

function buildRows(threads: readonly PluginSidebarThread[], prefs: Prefs): Row[] {
  const visible = threads.filter((thread) => !thread.isHidden && !thread.isArchived);
  const byId = new Map(visible.map((thread) => [thread.id, thread]));

  let rows: Row[];
  if (prefs.subThreads) {
    rows = visible.map((thread) => ({
      thread,
      recency: recencyOf(thread),
      busy: isBusy(thread),
      children: [],
    }));
  } else {
    // Fold each sub-thread into its top-most visible ancestor: the root row
    // takes the newest activity and any running work of its whole tree.
    const rootOf = (thread: PluginSidebarThread): PluginSidebarThread => {
      let current = thread;
      const seen = new Set<string>();
      while (current.parentThreadId !== null && !seen.has(current.id)) {
        seen.add(current.id);
        const parent = byId.get(current.parentThreadId);
        if (parent === undefined) break;
        current = parent;
      }
      return current;
    };
    const rowsById = new Map<string, Row>();
    for (const thread of visible) {
      const root = rootOf(thread);
      let row = rowsById.get(root.id);
      if (row === undefined) {
        row = { thread: root, recency: recencyOf(root), busy: isBusy(root), children: [] };
        rowsById.set(root.id, row);
      }
      if (thread !== root) {
        row.recency = Math.max(row.recency, recencyOf(thread));
        row.busy ||= isBusy(thread);
        row.children.push(thread);
      }
    }
    rows = [...rowsById.values()];
  }

  if (prefs.pinned === "hidden") rows = rows.filter((row) => !row.thread.isPinned);

  rows.sort((a, b) => {
    if (prefs.pinned === "top" && a.thread.isPinned !== b.thread.isPinned) {
      return a.thread.isPinned ? -1 : 1;
    }
    if (prefs.runningFirst && a.busy !== b.busy) return a.busy ? -1 : 1;
    if (a.recency !== b.recency) return b.recency - a.recency;
    return a.thread.id.localeCompare(b.thread.id);
  });
  return rows;
}

// ---------------------------------------------------------------------------
// Time labels

function useMinuteTick(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function formatAge(ms: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - ms) / 1000));
  if (seconds < 60) return "now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w`;
  return `${Math.floor(days / 30)}mo`;
}

// ---------------------------------------------------------------------------
// Previews: the agent's latest message, up to two lines under the title.
//
// `threads.output` returns the newest agent message (the live one while a turn
// runs). Rows fetch only once scrolled into view, a few at a time, and keep
// the text until the thread's activity changes. Running threads refresh on a
// timer so the line follows what the agent is doing.

const PREVIEW_MAX_CHARS = 600;
const PREVIEW_CONCURRENCY = 4;
const RUNNING_REFRESH_MS = 15_000;

interface PreviewEntry {
  key: string;
  text: string | null;
  /** The lines of the message's `next-steps` fence: suggested follow-ups. */
  steps: string[];
  fetchedAt: number;
}
const NO_STEPS: string[] = [];
const MAX_STEPS = 3;
/** How many of Today's most recent idle threads show next-step buttons. */
const STEP_ROWS = 3;

/** Lines of the last ```next-steps fence in a message. */
function parseNextSteps(raw: string | null): string[] {
  if (raw === null) return NO_STEPS;
  const blocks = [...raw.matchAll(/```next-steps[^\n]*\n([\s\S]*?)```/g)];
  const body = blocks.at(-1)?.[1];
  if (body === undefined) return NO_STEPS;
  const steps = body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .slice(0, MAX_STEPS);
  return steps.length === 0 ? NO_STEPS : steps;
}
const previewCache = new Map<string, PreviewEntry>();
const previewListeners = new Map<string, Set<() => void>>();
const previewQueue: { threadId: string; key: string; sdk: PluginBrowserBbSdk }[] = [];
const previewInFlight = new Set<string>();
let previewActive = 0;

/** Markdown and whitespace flattened to one plain line. */
function toPreviewText(raw: string | null): string | null {
  if (raw === null) return null;
  const text = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text === "") return null;
  return text.length > PREVIEW_MAX_CHARS ? `${text.slice(0, PREVIEW_MAX_CHARS)}…` : text;
}

function notifyPreview(threadId: string) {
  for (const listener of previewListeners.get(threadId) ?? []) listener();
}

function pumpPreviews() {
  while (previewActive < PREVIEW_CONCURRENCY && previewQueue.length > 0) {
    const job = previewQueue.shift()!;
    previewActive += 1;
    job.sdk.threads
      .output({ threadId: job.threadId })
      .then(
        (result) => ({ text: toPreviewText(result.output), steps: parseNextSteps(result.output) }),
        () => {
          const cached = previewCache.get(job.threadId);
          return { text: cached?.text ?? null, steps: cached?.steps ?? NO_STEPS };
        },
      )
      .then(({ text, steps }) => {
        previewCache.set(job.threadId, { key: job.key, text, steps, fetchedAt: Date.now() });
        notifyPreview(job.threadId);
      })
      .finally(() => {
        previewActive -= 1;
        previewInFlight.delete(job.threadId);
        pumpPreviews();
      });
  }
}

function requestPreview(sdk: PluginBrowserBbSdk, threadId: string, key: string, maxAgeMs: number | null) {
  const cached = previewCache.get(threadId);
  const fresh =
    cached !== undefined &&
    cached.key === key &&
    (maxAgeMs === null || Date.now() - cached.fetchedAt < maxAgeMs);
  if (fresh || previewInFlight.has(threadId)) return;
  previewInFlight.add(threadId);
  previewQueue.push({ threadId, key, sdk });
  pumpPreviews();
}

/** The preview line for a row; fetches only while `element` is on screen. */
function useThreadPreview(
  thread: PluginSidebarThread,
  busy: boolean,
  enabled: boolean,
  element: HTMLElement | null,
): { text: string | null; steps: string[] } {
  const sdk = useSdk();
  const [, rerender] = useState(0);
  const [visible, setVisible] = useState(false);
  const key = `${thread.latestAttentionAt}:${thread.status}:${thread.hasPendingInteraction}`;

  useEffect(() => {
    const listeners = previewListeners.get(thread.id) ?? new Set();
    previewListeners.set(thread.id, listeners);
    const listener = () => rerender((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [thread.id]);

  useEffect(() => {
    if (!enabled || element === null) return;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.some((entry) => entry.isIntersecting)),
      { rootMargin: "200px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [enabled, element]);

  useEffect(() => {
    if (!enabled || !visible) return;
    requestPreview(sdk, thread.id, key, null);
    if (!busy) return;
    const timer = window.setInterval(
      () => requestPreview(sdk, thread.id, key, RUNNING_REFRESH_MS),
      RUNNING_REFRESH_MS,
    );
    return () => window.clearInterval(timer);
  }, [enabled, visible, busy, sdk, thread.id, key]);

  const entry = enabled ? previewCache.get(thread.id) : undefined;
  return { text: entry?.text ?? null, steps: entry?.steps ?? NO_STEPS };
}

// ---------------------------------------------------------------------------
// Rows

function toActionTarget(thread: PluginSidebarThread): PluginThreadActionTarget {
  const environmentId = thread.environment?.id ?? null;
  return {
    id: thread.id,
    projectId: thread.projectId,
    parentThreadId: thread.parentThreadId,
    parentNotifications: thread.parentNotifications,
    archivedAt: thread.archivedAt,
    pinnedAt: thread.pinnedAt,
    sectionId: thread.sectionId,
    isUnread: thread.isUnread,
    status: thread.status,
    environment:
      environmentId === null
        ? null
        : { id: environmentId, path: thread.environment?.path ?? null },
  };
}

/** Buttons a row shows on hover, before its actions menu, as in bb's list. */
const QUICK_ACTION_KEYS = ["bb--core/archive"] as const;

function ThreadRow({
  row,
  isActive,
  showPin,
  showPreview,
  compact,
  allowSteps,
  expanded,
  groupDensity,
  rowDensity,
  onGroupDensityChange,
  onRowDensityChange,
  now,
  onNavigate,
}: {
  row: Row;
  isActive: boolean;
  showPin: boolean;
  showPreview: boolean;
  /** Older rows: one line and quieter text. */
  compact: boolean;
  /** Show the latest message's suggested next steps behind a dropdown. */
  allowSteps: boolean;
  /** Four lines of preview and two per next step instead of two and one. */
  expanded: boolean;
  /** Today's display mode, offered in the row's menus; null outside Today. */
  groupDensity: TodayDensity | null;
  /** This row's own mode, overriding its group's; undefined follows the group. */
  rowDensity: TodayDensity | undefined;
  onGroupDensityChange: (density: TodayDensity) => void;
  onRowDensityChange: (threadId: string, density: TodayDensity | null) => void;
  now: number;
  onNavigate: () => void;
}) {
  const { thread } = row;
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(false);
  editingRef.current = editing;
  const requestRename = useCallback(
    (threadId: string) => {
      if (threadId === thread.id) setEditing(true);
    },
    [thread.id],
  );
  // Keeps the closing menu from pulling focus back off the rename field.
  const keepFocusWhileEditing = useCallback((event: Event) => {
    if (editingRef.current) event.preventDefault();
  }, []);
  const inline = useMemo(() => {
    const labelOf = (mode: TodayDensity) => TODAY_DENSITY_OPTIONS.find(([entry]) => entry === mode)?.[1];
    const items = [
      {
        key: "row-density",
        group: "3_settings",
        action: {
          label: "This row",
          detail: rowDensity === undefined ? "Same as group" : labelOf(rowDensity),
          icon: "Rows",
          choices: {
            heading: "This row",
            items: [
              ...TODAY_DENSITY_OPTIONS.map(([mode, label, icon]) => ({
                id: mode,
                label,
                icon,
                selected: mode === rowDensity,
              })),
              { id: "inherit", label: "Same as group", icon: "Undo2", selected: rowDensity === undefined },
            ],
          },
          run: ({ value }: { value?: string }) => {
            if (value === "inherit") onRowDensityChange(thread.id, null);
            else if (TODAY_DENSITIES.includes(value as TodayDensity)) onRowDensityChange(thread.id, value as TodayDensity);
          },
        },
      },
    ];
    if (groupDensity !== null) {
      items.push({
        key: "today-density",
        group: "3_settings",
        action: {
          label: "All Today rows",
          detail: labelOf(groupDensity),
          icon: "Rows",
          choices: {
            heading: "All Today rows",
            items: TODAY_DENSITY_OPTIONS.map(([mode, label, icon]) => ({
              id: mode,
              label,
              icon,
              selected: mode === groupDensity,
            })),
          },
          run: ({ value }: { value?: string }) => {
            if (TODAY_DENSITIES.includes(value as TodayDensity)) onGroupDensityChange(value as TodayDensity);
          },
        },
      });
    }
    return items;
  }, [thread.id, groupDensity, rowDensity, onGroupDensityChange, onRowDensityChange]);
  const { providers } = useProviders();
  const provider = providers.find((entry) => entry.id === thread.providerId);
  const [rowElement, setRowElement] = useState<HTMLDivElement | null>(null);
  const { text: preview, steps } = useThreadPreview(thread, row.busy, showPreview, rowElement);
  const sdk = useSdk();
  // Hides the buttons from the click until the thread reports it is busy.
  const [sentKey, setSentKey] = useState<string | null>(null);
  const stepsKey = `${thread.latestAttentionAt}`;
  const showSteps =
    allowSteps && showPreview && steps.length > 0 && !row.busy && !thread.hasPendingInteraction && sentKey !== stepsKey;
  const sendStep = (step: string) => {
    setSentKey(stepsKey);
    sdk.threads
      .send({
        threadId: thread.id,
        mode: "queue-if-active",
        input: [{ type: "text", text: step, mentions: [] }],
      })
      .then(
        () => toast.success(`Sent to ${thread.displayTitle}`, { description: step }),
        (error: unknown) => {
          setSentKey(null);
          toast.error("Could not send the next step", {
            description: error instanceof Error ? error.message : String(error),
          });
        },
      );
  };
  const { hasUnsubmittedDraft } = useSidebarThreadDraft(thread.id);
  const rowStatus = useSidebarThreadRowStatus(thread.id);
  const shortcut = useSidebarThreadShortcut(thread.id);
  const { splitProps } = useSidebarThreadSplit(thread.id);
  const status = resolveThreadStatus({
    thread,
    hiddenThreads: row.children,
    hasUnsubmittedDraft,
    rowStatus,
  });
  const target = useMemo(() => toActionTarget(thread), [thread]);
  // bb's own Archive action, with its confirmation and Undo toast.
  const quickActions = useThreadActions(target, { keys: QUICK_ACTION_KEYS, requestRename });

  return (
    <ThreadActionsContextMenu
      thread={target}
      inline={inline}
      requestRename={requestRename}
      onCloseAutoFocus={keepFocusWhileEditing}
      disabled={editing}
    >
      <div
        ref={setRowElement}
        className={cn(
          "group/row relative rounded-lg",
          isActive ? "bg-state-active" : "hover:bg-state-hover",
        )}
      >
        <a
          href={thread.href}
          draggable={false}
          data-sidebar-thread-shortcut-target=""
          data-sidebar-thread-id={thread.id}
          aria-current={isActive ? "page" : undefined}
          aria-keyshortcuts={shortcut?.ariaKeyshortcuts}
          aria-label={
            status.label === null ? thread.displayTitle : `${thread.displayTitle}, ${status.label}`
          }
          {...splitProps}
          onClick={onNavigate}
          className={cn(
            "flex min-w-0 flex-col rounded-lg px-2 outline-none focus-visible:ring-1 focus-visible:ring-ring",
            compact ? "py-1" : "py-1.5",
          )}
        >
          <span className="flex h-5 min-w-0 items-center gap-1.5">
            <span
              role="img"
              aria-label={provider?.displayName ?? thread.providerId}
              title={provider?.displayName ?? thread.providerId}
              className={cn(
                "flex size-4 shrink-0 items-center justify-center text-muted-foreground",
                compact && "opacity-70 group-hover/row:opacity-100",
              )}
            >
              <ProviderIcon
                providerKind="agent"
                provider={provider ?? { id: thread.providerId }}
                className="size-3.5"
              />
            </span>
            {showPreview ? null : <DeviceChip hostId={thread.host?.id} className="-ml-0.5" />}
            <span
              // Double-click renames; the extra mousedown would select text.
              onMouseDown={(event) => {
                if (event.detail > 1) event.preventDefault();
              }}
              onDoubleClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setEditing(true);
              }}
              className={cn(
                "min-w-0 flex-1 truncate text-sm leading-5",
                compact
                  ? cn("text-foreground/70 group-hover/row:text-foreground", isActive && "text-foreground")
                  : "font-medium text-foreground/80",
                thread.isUnread && "font-semibold text-foreground",
                editing && "invisible",
              )}
            >
              <ThreadTitle threadId={thread.id} />
            </span>
            {showPin && thread.isPinned ? (
              <Icon name="Pin" fallback="Star" className="size-3 shrink-0 text-muted-foreground/70" aria-hidden />
            ) : null}
            {row.children.length > 0 ? (
              <span
                className="shrink-0 text-[11px] tabular-nums text-muted-foreground/70"
                title={`${row.children.length} sub-threads`}
              >
                +{row.children.length}
              </span>
            ) : null}
            {status.indicator !== "none" || status.rowStatus !== null ? (
              <span className="flex size-4 shrink-0 items-center justify-center group-hover/row:hidden group-focus-within/row:hidden">
                <ThreadStatusGlyph indicator={status.indicator} rowStatus={status.rowStatus} size="compact" />
              </span>
            ) : null}
            <span
              className={cn(
                "w-7 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground/60",
                shortcut === null &&
                  "group-hover/row:invisible group-hover/row:w-[46px] group-focus-within/row:invisible group-focus-within/row:w-[46px]",
              )}
            >
              {shortcut !== null ? (
                <kbd className="rounded border border-border px-1 font-sans text-[10px] text-foreground">
                  {shortcut.label}
                </kbd>
              ) : row.busy ? null : (
                formatAge(row.recency, now)
              )}
            </span>
          </span>
          {showPreview ? (
            <span className="mt-0.5 flex min-w-0 gap-1.5">
              <span className="flex w-4 shrink-0 justify-center pt-px">
                <DeviceChip hostId={thread.host?.id} />
              </span>
              <span
                className={cn(
                  "min-h-[15px] min-w-0 flex-1 whitespace-normal break-words pr-1 text-[11px] leading-[15px] text-muted-foreground/75",
                  expanded ? "line-clamp-4" : "line-clamp-2",
                )}
                title={preview ?? undefined}
              >
                {preview ?? "\u00a0"}
              </span>
            </span>
          ) : null}
        </a>
        {showSteps ? (
          // One quiet row that opens the suggestions, so the list stays short.
          <div className="-mt-0.5 flex pb-1.5 pl-[30px] pr-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  title="Suggested next steps for this thread"
                  className="-ml-1.5 flex h-[22px] min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left text-[11.5px] text-muted-foreground/80 hover:bg-state-hover hover:text-foreground data-[state=open]:bg-state-hover data-[state=open]:text-foreground"
                >
                  <Icon name="CornerDownRight" fallback="ChevronRight" className="size-3 shrink-0 opacity-50" aria-hidden />
                  <span>Next steps</span>
                  <span className="opacity-60">{steps.length}</span>
                  <Icon name="ChevronDown" className="size-3 shrink-0 opacity-50" aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-w-xs" mobileTitle={thread.displayTitle}>
                {steps.map((step) => (
                  <DropdownMenuItem key={step} className="whitespace-normal" title={`Send to this thread: ${step}`} onSelect={() => sendStep(step)}>
                    {step}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null}
        {editing ? (
          <RenameField
            thread={thread}
            className={compact ? "top-0.5" : "top-1"}
            onDone={() => setEditing(false)}
          />
        ) : null}
        <div
          className={cn(
            "absolute right-1 hidden items-center gap-0.5",
            compact ? "top-0.5" : "top-1",
            !editing && "group-hover/row:flex group-focus-within/row:flex has-[[data-state=open]]:flex",
          )}
        >
          {quickActions.map(({ key, action }) => (
            <button
              key={key}
              type="button"
              aria-label={action.label}
              title={action.label}
              disabled={action.disabled}
              onClick={() => void action.run()}
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-state-active hover:text-foreground disabled:opacity-40"
            >
              <Icon name={action.icon} className="size-3.5" aria-hidden />
            </button>
          ))}
          <ThreadActionsMenu
            thread={target}
            inline={inline}
            requestRename={requestRename}
            onCloseAutoFocus={keepFocusWhileEditing}
            side="right"
            align="start"
            trigger={(props) => (
              <button
                type="button"
                aria-label={`Actions for ${thread.displayTitle}`}
                {...props}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-state-active hover:text-foreground data-[state=open]:bg-state-active"
              >
                <Icon name="MoreHorizontal" className="size-4" aria-hidden />
              </button>
            )}
          />
        </div>
      </div>
    </ThreadActionsContextMenu>
  );
}

/**
 * Inline title editor over a row's title line. Enter or blur saves, Escape
 * cancels; an empty title clears the custom name so bb names it again.
 */
function RenameField({
  thread,
  className,
  onDone,
}: {
  thread: PluginSidebarThread;
  className?: string;
  onDone: () => void;
}) {
  const sdk = useSdk();
  const initial = thread.title ?? thread.displayTitle;
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const settled = useRef(false);

  useEffect(() => {
    // After a menu closes and settles its own focus.
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const finish = (save: boolean) => {
    if (settled.current) return;
    settled.current = true;
    onDone();
    const title = value.trim();
    if (!save || title === initial.trim()) return;
    sdk.threads.update({ threadId: thread.id, title: title === "" ? null : title }).catch((error: unknown) => {
      toast.error("Could not rename the thread", {
        description: error instanceof Error ? error.message : String(error),
      });
    });
  };

  return (
    <input
      ref={inputRef}
      value={value}
      aria-label="Thread title"
      spellCheck={false}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          finish(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(false);
        }
      }}
      className={cn(
        "absolute left-[26px] right-1 h-6 rounded-md border border-ring bg-background px-1.5 text-sm text-foreground outline-none",
        className,
      )}
    />
  );
}

// ---------------------------------------------------------------------------
// Header: a label and one options menu.

const PINNED_OPTIONS: readonly [PinnedMode, string][] = [
  ["hidden", "Hide"],
  ["top", "On top"],
  ["mixed", "Mixed in"],
];
const AUTOMATIONS_OPTIONS: readonly [AutomationsMode, string][] = [
  ["split", "Own section"],
  ["mixed", "Mixed in"],
  ["hidden", "Hide"],
];

/** Keeps the menu open so several options can be changed in one go. */
const keepOpen = (event: Event) => event.preventDefault();

function OptionsMenu({
  prefs,
  update,
  onTodayDensity,
}: {
  prefs: Prefs;
  update: (patch: Partial<Prefs>) => void;
  onTodayDensity: (density: TodayDensity) => void;
}) {
  const sdk = useSdk();
  return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="List options"
            title="List options"
            className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-state-hover hover:text-foreground data-[state=open]:bg-state-active data-[state=open]:text-foreground"
          >
            <Icon name="FilterHorizontal" fallback="MoreHorizontal" className="size-3.5" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuLabel>Pinned threads</DropdownMenuLabel>
          {PINNED_OPTIONS.map(([mode, label]) => (
            <DropdownMenuCheckboxItem
              key={mode}
              checked={prefs.pinned === mode}
              onSelect={keepOpen}
              onCheckedChange={() => update({ pinned: mode })}
            >
              {label}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Automation threads</DropdownMenuLabel>
          {AUTOMATIONS_OPTIONS.map(([mode, label]) => (
            <DropdownMenuCheckboxItem
              key={mode}
              checked={prefs.automations === mode}
              onSelect={keepOpen}
              onCheckedChange={() => update({ automations: mode })}
            >
              {label}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={prefs.preview}
            onSelect={keepOpen}
            onCheckedChange={(checked) => update({ preview: checked === true })}
          >
            Show latest message (today)
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Today rows</DropdownMenuLabel>
          {TODAY_DENSITY_OPTIONS.map(([mode, label]) => (
            <DropdownMenuCheckboxItem
              key={mode}
              checked={prefs.todayDensity === mode}
              onSelect={keepOpen}
              onCheckedChange={() => onTodayDensity(mode)}
            >
              {label}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={prefs.runningFirst}
            onSelect={keepOpen}
            onCheckedChange={(checked) => update({ runningFirst: checked === true })}
          >
            Running threads first
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={!prefs.subThreads}
            onSelect={keepOpen}
            onCheckedChange={(checked) => update({ subThreads: checked !== true })}
          >
            Fold sub-threads into parents
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void setListProvider(sdk, "bb")}>
            Switch to bb's list
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
  );
}

// ---------------------------------------------------------------------------
// Groups

function GroupSection({
  group,
  open,
  first,
  afterOpen,
  onToggle,
  trailing,
  activeThreadId,
  prefs,
  onGroupDensityChange,
  onRowDensityChange,
  now,
  onNavigate,
}: {
  onGroupDensityChange: (density: TodayDensity, threadIds: readonly string[]) => void;
  onRowDensityChange: (threadId: string, density: TodayDensity | null) => void;
  group: Group;
  open: boolean;
  first: boolean;
  /** Whether the group above is open; folded groups stack tightly. */
  afterOpen: boolean;
  onToggle: () => void;
  trailing?: ReactNode;
  activeThreadId: string | null;
  prefs: Prefs;
  now: number;
  onNavigate: () => void;
}) {
  // A collapsed header still shows the strongest status inside it (a
  // failure, a question, running work, an unread result).
  const rollup = resolveThreadStatus({
    thread: null,
    hiddenThreads: open ? [] : group.rows.flatMap((row) => [row.thread, ...row.children]),
    hasUnsubmittedDraft: false,
    rowStatus: null,
  });
  const groupDensity = group.key === "today" ? prefs.todayDensity : null;
  const detailed = PREVIEW_GROUPS.has(group.key);
  // Older groups are one line unless a row is opened on its own.
  const baseDensity: TodayDensity = groupDensity ?? (detailed ? "default" : "collapsed");
  const setGroupDensity = useCallback(
    (density: TodayDensity) => onGroupDensityChange(density, group.rows.map((row) => row.thread.id)),
    [onGroupDensityChange, group.rows],
  );
  // Next-step buttons only on the few most recent idle threads.
  const stepRowIds = new Set(
    group.key === "today"
      ? group.rows.filter((row) => !row.busy).slice(0, STEP_ROWS).map((row) => row.thread.id)
      : [],
  );
  const label = GROUP_LABEL[group.key];
  return (
    <section aria-label={label} className={cn("flex flex-col px-1.5", detailed ? "gap-0.5" : "gap-0", !first && (afterOpen ? "mt-4" : "mt-0.5"))}>
      <div className="mb-0.5 flex h-6 items-center gap-1 pr-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="group/head flex h-6 min-w-0 flex-1 items-center gap-1 rounded-md px-2 text-[11px] font-semibold tracking-wide text-muted-foreground/70 hover:text-foreground"
        >
          <span className="truncate">{label}</span>
          <Icon
            name="ChevronRight"
            className={cn(
              "size-3 shrink-0 transition-transform",
              open ? "rotate-90 opacity-0 group-hover/head:opacity-100" : "opacity-70",
            )}
            aria-hidden
          />
          {open ? null : (
            <span className="ml-auto flex items-center gap-1.5 font-normal tabular-nums text-muted-foreground/60">
              {rollup.indicator !== "none" ? (
                <span className="flex size-4 items-center justify-center" aria-label={rollup.label ?? undefined}>
                  <ThreadStatusGlyph indicator={rollup.indicator} size="compact" />
                </span>
              ) : null}
              {group.rows.length}
            </span>
          )}
        </button>
        {trailing}
      </div>
      {open
        ? group.rows.map((row) => {
            const override = prefs.rowDensity[row.thread.id];
            const density = override ?? baseDensity;
            // A row opened on its own shows its message even with previews off.
            const showPreview = density !== "collapsed" && (override !== undefined || prefs.preview);
            return (
              <ThreadRow
                key={row.thread.id}
                row={row}
                isActive={row.thread.id === activeThreadId}
                showPin={prefs.pinned === "mixed"}
                showPreview={showPreview}
                compact={!detailed && density === "collapsed"}
                allowSteps={stepRowIds.has(row.thread.id) || override === "expanded"}
                expanded={density === "expanded"}
                groupDensity={groupDensity}
                rowDensity={override}
                onGroupDensityChange={setGroupDensity}
                onRowDensityChange={onRowDensityChange}
                now={now}
                onNavigate={onNavigate}
              />
            );
          })
        : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Devices: a short chip under the harness icon names the machine a thread runs
// on. Names become two characters ("M4 MacBook Pro" -> M4, "Aj's MacBook Pro"
// -> AJ, "windows-desktop" -> WD) and each host gets its own color, assigned in
// id order so two hosts never share one.

const DEVICE_HUES = [210, 150, 30, 280, 340, 90, 185, 0];

interface DeviceBadge {
  label: string;
  name: string;
  hue: number;
}

function deviceLabel(name: string): string {
  const words = name.split(/[\s\-_.]+/).filter(Boolean);
  // A short model token with a digit (M4, M2) says the most.
  const model = words.find((word) => /\d/.test(word) && word.length <= 3);
  if (model) return model.toUpperCase();
  // "Aj's MacBook Pro": the owner's name.
  const owner = /^(.+?)['’]s$/i.exec(words[0] ?? "");
  if (owner && owner[1]!.length >= 2) return owner[1]!.slice(0, 2).toUpperCase();
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  return (words[0] ?? "?").slice(0, 2).toUpperCase();
}

const DeviceContext = createContext<ReadonlyMap<string, DeviceBadge>>(new Map());

function useDeviceBadges(threads: readonly PluginSidebarThread[]): ReadonlyMap<string, DeviceBadge> {
  // A string key, so the map (and every row) only changes when hosts do.
  const key = useMemo(() => {
    const hosts = new Map<string, string>();
    for (const thread of threads) if (thread.host) hosts.set(thread.host.id, thread.host.name);
    return JSON.stringify([...hosts].sort(([a], [b]) => a.localeCompare(b)));
  }, [threads]);
  return useMemo(() => {
    const hosts = JSON.parse(key) as [string, string][];
    return new Map(
      hosts.map(([id, name], index) => [
        id,
        { label: deviceLabel(name), name, hue: DEVICE_HUES[index % DEVICE_HUES.length]! },
      ]),
    );
  }, [key]);
}

function DeviceChip({ hostId, className }: { hostId: string | null | undefined; className?: string }) {
  const badges = useContext(DeviceContext);
  const badge = hostId ? badges.get(hostId) : undefined;
  if (!badge) return null;
  return (
    <span
      role="img"
      aria-label={`Runs on ${badge.name}`}
      title={`Runs on ${badge.name}`}
      className={cn(
        "flex h-3 min-w-3 shrink-0 items-center justify-center rounded-[3px] px-[2px] font-sans text-[8px] font-semibold leading-none tracking-tight",
        className,
      )}
      style={{
        color: `hsl(${badge.hue} 60% 55%)`,
        backgroundColor: `hsl(${badge.hue} 60% 55% / 0.14)`,
      }}
    >
      {badge.label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// The list

function RecentThreadList({ activeThreadId, onNavigate }: PluginThreadListProps) {
  const { status, threads } = useSidebarThreads();
  const devices = useDeviceBadges(threads);
  const [prefs, update] = usePrefs();
  const now = useMinuteTick();
  const partition = useMemo(() => partitionRows(threads, prefs), [threads, prefs]);
  const groups = useMemo(() => groupRows(partition, prefs, now), [partition, prefs, now]);
  const isOpen = (key: GroupKey) => prefs.groupOpen[key] ?? DEFAULT_GROUP_OPEN[key];
  // Setting all Today rows also drops the overrides of the rows in Today.
  const onGroupDensityChange = useCallback(
    (todayDensity: TodayDensity, threadIds: readonly string[]) => {
      const rowDensity = { ...readPrefs().rowDensity };
      for (const threadId of threadIds) delete rowDensity[threadId];
      update({ todayDensity, rowDensity });
    },
    [update],
  );
  const onRowDensityChange = useCallback(
    (threadId: string, density: TodayDensity | null) => {
      const { [threadId]: _previous, ...rest } = readPrefs().rowDensity;
      const entries = Object.entries(rest);
      if (density !== null) entries.push([threadId, density]);
      update({ rowDensity: Object.fromEntries(entries.slice(-MAX_ROW_OVERRIDES)) });
    },
    [update],
  );

  const todayIds = groups.find((group) => group.key === "today")?.rows.map((row) => row.thread.id) ?? [];
  const options = (
    <OptionsMenu prefs={prefs} update={update} onTodayDensity={(density) => onGroupDensityChange(density, todayIds)} />
  );

  if (groups.length === 0) {
    return (
      <div className="flex items-center px-3.5 pt-1">
        <p className="mr-auto py-1 text-xs text-muted-foreground">
          {status === "loading" ? "Loading threads…" : status === "error" ? "Could not load threads." : "No threads."}
        </p>
        {options}
      </div>
    );
  }

  return (
    <DeviceContext.Provider value={devices}>
    <nav aria-label="Recent threads" className="flex min-h-0 flex-col pb-2 pt-1">
      {groups.map((group, index) => (
        <GroupSection
          key={group.key}
          group={group}
          open={isOpen(group.key)}
          first={index === 0}
          afterOpen={index > 0 && isOpen(groups[index - 1]!.key)}
          onToggle={() => update({ groupOpen: { ...prefs.groupOpen, [group.key]: !isOpen(group.key) } })}
          trailing={index === 0 ? options : undefined}
          activeThreadId={activeThreadId}
          prefs={prefs}
          onGroupDensityChange={onGroupDensityChange}
          onRowDensityChange={onRowDensityChange}
          now={now}
          onNavigate={onNavigate}
        />
      ))}
    </nav>
    </DeviceContext.Provider>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_threadList({
    id: "recent",
    title: "Recent threads",
    description: "One flat list sorted by latest activity, so Cmd+1…9 jump to the most recent threads.",
    component: RecentThreadList,
  });
  app.slots.experimental_appOverlay({ id: "sdk-bridge", component: SdkBridge });
  // A footer icon is drawn by bb, so it shows under either list: one click
  // each way.
  app.experimental_sidebarFooter.register({
    kind: "action",
    id: "toggle-list",
    label: "Switch sidebar list: Recent threads / bb's list (Mod+Alt+L)",
    icon: "Clock",
    onActivate: async () => {
      if (sdkForCommands === null) throw new Error("Recent Threads: bb SDK not ready yet");
      await setListProvider(sdkForCommands, "toggle");
    },
  });
  app.commands.register({
    id: "toggle-list",
    title: "Switch sidebar list (Recent threads / bb's list)",
    defaultShortcut: { key: "l", mod: true, alt: true },
    run: async () => {
      if (sdkForCommands === null) throw new Error("Recent Threads: bb SDK not ready yet");
      await setListProvider(sdkForCommands, "toggle");
    },
  });
});
