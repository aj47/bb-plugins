import { describe, expect, it } from "vitest";
import { fileUrl, GESTURE_MS, openedByGesture, showsFile } from "./gesture";
import { resolvePdf } from "./pdf";

describe("resolvePdf", () => {
  it("resolves absolute and root-relative PDFs", () => {
    expect(resolvePdf(null, "/a/b.pdf")).toBe("/a/b.pdf");
    expect(resolvePdf("/ws", "docs/My File.PDF")).toBe("/ws/docs/My File.PDF");
  });
  it("rejects other files, relative host paths and escapes from the root", () => {
    expect(resolvePdf(null, "/a/b.app")).toBeNull();
    expect(resolvePdf(null, "b.pdf")).toBeNull();
    expect(resolvePdf("/ws", "../b.pdf")).toBeNull();
    expect(resolvePdf("/ws", "/etc/b.pdf")).toBeNull();
  });
});

describe("openedByGesture", () => {
  const panel = (paths: string[]) => ({
    open: true,
    selectedKey: null,
    tabs: paths.map((path) => ({ key: path, title: path, status: null, closable: true, detail: { kind: "file" as const, path } })),
  });
  it("is true just after a gesture that found no tab for the file", () => {
    expect(openedByGesture({ at: 0, panel: null }, "/a.pdf", 50)).toBe(true);
    expect(openedByGesture({ at: 0, panel: panel(["/b.pdf"]) }, "/a.pdf", 50)).toBe(true);
  });
  it("is false without a recent gesture or when the tab was already there", () => {
    expect(openedByGesture(null, "/a.pdf", 50)).toBe(false);
    expect(openedByGesture({ at: 0, panel: null }, "/a.pdf", GESTURE_MS + 1)).toBe(false);
    expect(openedByGesture({ at: 0, panel: panel(["/a.pdf"]) }, "/a.pdf", 50)).toBe(false);
  });
});

describe("showsFile", () => {
  const tab = (id: string, path: string) => ({
    key: "k", title: "t", status: null, closable: true,
    detail: { kind: "plugin" as const, pluginId: "p", tab: { id, context: { kind: "thread" as const }, availability: "action" as const }, params: { path } },
  });
  it("matches file opener tabs by the path in their params", () => {
    expect(showsFile(tab("file-opener:default-app", "/a.pdf"), "/a.pdf")).toBe(true);
    expect(showsFile(tab("file-opener:default-app", "/b.pdf"), "/a.pdf")).toBe(false);
    expect(showsFile(tab("assets", "/a.pdf"), "/a.pdf")).toBe(false);
  });
});

describe("fileUrl", () => {
  const source = { threadId: "thr_1", environmentId: "env_1", projectId: null };
  it("addresses the file by its source", () => {
    expect(fileUrl("/tmp/a b.pdf", { ...source, kind: "host" })).toBe("/api/v1/threads/thr_1/host-files/tmp/a%20b.pdf");
    expect(fileUrl("a.pdf", { ...source, kind: "workspace" })).toBe("/api/v1/environments/env_1/files/a.pdf");
    expect(fileUrl("a.pdf", { ...source, kind: "thread-storage" })).toBe("/api/v1/threads/thr_1/thread-storage/files/a.pdf");
    expect(fileUrl("a.pdf", { ...source, threadId: null, kind: "host" })).toBeNull();
  });
});
