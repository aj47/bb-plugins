// The side panel as it was at the user's last click or key press. A PDF only
// leaves bb when that gesture opened it: a tab restored on reload or opened by
// an agent stays in bb's preview instead of launching an app unprompted.
import type { ExperimentalPanelTab, ExperimentalPanelTabs, PluginFileOpenerSource } from "@get-bb/plugin-sdk/app";

export const GESTURE_MS = 2000;

export interface Gesture {
  at: number;
  panel: ExperimentalPanelTabs | null;
}

/** Whether a tab shows `file`: in bb's preview, or in a file opener, which bb lists as a plugin tab with the path in its params. */
export function showsFile({ detail }: ExperimentalPanelTab, file: string): boolean {
  if (detail.kind === "file") return detail.path === file;
  if (detail.kind !== "plugin" || !detail.tab.id.startsWith("file-opener:")) return false;
  const params = detail.params;
  return typeof params === "object" && params !== null && !Array.isArray(params) && params.path === file;
}

export function openedByGesture(gesture: Gesture | null, file: string, now: number): boolean {
  if (!gesture || now - gesture.at > GESTURE_MS) return false;
  return !gesture.panel?.tabs.some((tab) => showsFile(tab, file));
}

/** bb's URL for the raw file, as its bundled PDF viewer builds it; null when the source names no owner. */
export function fileUrl(file: string, source: PluginFileOpenerSource): string | null {
  const rest = file.replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/");
  const { threadId, environmentId, projectId, experimental_hostId: hostId } = source;
  const id = encodeURIComponent;
  if (source.kind === "workspace") {
    if (environmentId) return `/api/v1/environments/${id(environmentId)}/files/${rest}`;
    if (!projectId) return null;
    return `/api/v1/projects/${id(projectId)}${hostId ? `/hosts/${id(hostId)}` : ""}/files/${rest}`;
  }
  if (source.kind === "host" && hostId) return `/api/v1/hosts/${id(hostId)}/files/${rest}`;
  if (!threadId) return null;
  return `/api/v1/threads/${id(threadId)}/${source.kind === "host" ? "host-files" : "thread-storage/files"}/${rest}`;
}
