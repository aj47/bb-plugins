// bb-plugin-open-in-finder — backend.
//
// Lists the local files a thread has shared (paths in agent replies, user
// attachments, files the agent wrote) and opens them on this Mac: default
// app, Preview, Quick Look, Reveal in Finder, or one Finder folder of
// symlinks to every asset in the thread.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, lstat, rm, stat, symlink, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  cliCommand,
  defineCli,
  defineRpcContract,
  PluginCliError,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import { resolvePdf } from "./pdf.ts";
import { refsFromEvent, type AssetSource, type RawEvent } from "./extract.ts";

const KINDS: Record<string, AssetKind> = {};
for (const ext of ["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "heic", "tif", "tiff", "bmp", "ico", "psd"]) KINDS[ext] = "image";
for (const ext of ["mp4", "mov", "webm", "m4v", "mkv", "avi"]) KINDS[ext] = "video";
for (const ext of ["mp3", "wav", "m4a", "ogg", "flac", "aac", "aiff"]) KINDS[ext] = "audio";
KINDS.pdf = "pdf";
for (const ext of ["md", "txt", "html", "htm", "csv", "tsv", "json", "docx", "doc", "pptx", "xlsx", "key", "pages", "numbers", "rtf", "srt", "vtt"]) KINDS[ext] = "doc";

const assetKind = z.enum(["image", "video", "audio", "pdf", "doc", "other", "folder"]);
type AssetKind = z.infer<typeof assetKind>;
const assetSource = z.enum(["chat", "you", "written"]);

const asset = z.object({
  path: z.string(),
  name: z.string(),
  dir: z.string(),
  kind: assetKind,
  sources: z.array(assetSource),
  size: z.number(),
  mtimeMs: z.number(),
  seq: z.number(),
});
export type Asset = z.infer<typeof asset>;

const threadId = z.string().regex(/^thr_[A-Za-z0-9]+$/);
const paths = z.array(z.string().min(1).max(4096)).min(1).max(500);

export const rpcContract = defineRpcContract({
  list: {
    input: z.object({ threadId }).strict(),
    output: z.object({ assets: z.array(asset) }),
  },
  counts: {
    input: z.object({ threadIds: z.array(threadId).max(50) }).strict(),
    output: z.object({ counts: z.record(z.string(), z.number()) }),
  },
  act: {
    input: z
      .object({
        threadId,
        action: z.enum(["open", "reveal", "preview", "quicklook", "collect"]),
        paths: paths.optional(),
      })
      .strict(),
    output: z.object({ ok: z.boolean(), folder: z.string().optional() }),
  },
  openPdf: {
    input: z
      .object({
        path: z.string().min(1).max(4096),
        kind: z.enum(["host", "thread-storage", "workspace"]),
        threadId: z.string().nullable(),
        environmentId: z.string().nullable(),
        hostId: z.string().nullable(),
      })
      .strict(),
    // False when bb should show its own preview: the file is on another
    // machine, or its folder cannot be resolved.
    output: z.object({ opened: z.boolean() }),
  },
  thumbs: {
    input: z.object({ threadId, paths: paths.max(40) }).strict(),
    output: z.object({ urls: z.record(z.string(), z.string()) }),
  },
});

const HOME = os.homedir();
const CACHE_ROOT = path.join(os.tmpdir(), "bb-chat-assets");
const THUMB_DIR = path.join(CACHE_ROOT, ".thumbs");
const PREVIEW_TTL_MS = 60 * 60 * 1000;
const EVENT_TYPES = ["item/completed", "client/turn/requested"] as const;
const PAGE = 100;

interface Ref {
  sources: Set<AssetSource>;
  seq: number;
}
interface ThreadCache {
  afterSeq: string | undefined;
  refs: Map<string, Ref>;
  pending: Promise<void> | null;
}

function kindOf(file: string, isDir: boolean): AssetKind {
  if (isDir) return "folder";
  return KINDS[path.extname(file).slice(1).toLowerCase()] ?? "other";
}

function run(cmd: string, args: string[], timeoutMs = 15000): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs }, (error, _stdout, stderr) => {
      if (error) reject(new Error(`${cmd} failed: ${String(stderr || error.message).trim()}`));
      else resolve();
    });
  });
}

function slug(text: string): string {
  return (
    text
      .replace(/@\w+:[^\s]+/g, "")
      .replace(/[/:\\]+/g, "-")
      .replace(/[^\p{L}\p{N} ._-]+/gu, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60) || "thread"
  );
}

export default async function plugin(bb: BbPluginApi) {
  const threads = new Map<string, ThreadCache>();

  async function refresh(id: string): Promise<ThreadCache> {
    let cache = threads.get(id);
    if (!cache) {
      cache = { afterSeq: undefined, refs: new Map(), pending: null };
      threads.set(id, cache);
    }
    const c = cache;
    if (!c.pending) {
      c.pending = (async () => {
        for (;;) {
          const rows = (await bb.sdk.threads.events.list({
            threadId: id,
            order: "asc",
            limit: String(PAGE),
            types: [...EVENT_TYPES],
            ...(c.afterSeq ? { afterSeq: c.afterSeq } : {}),
          })) as unknown as RawEvent[];
          for (const row of rows) {
            for (const ref of refsFromEvent(row, HOME)) {
              if (ref.guessed && !c.refs.has(ref.path) && !existsSync(ref.path)) continue;
              const existing = c.refs.get(ref.path);
              if (existing) {
                existing.sources.add(ref.source);
                existing.seq = Math.max(existing.seq, ref.seq);
              } else {
                c.refs.set(ref.path, { sources: new Set([ref.source]), seq: ref.seq });
              }
            }
          }
          if (rows.length > 0) c.afterSeq = String(rows[rows.length - 1]!.seq);
          if (rows.length < PAGE) break;
        }
      })().finally(() => {
        c.pending = null;
      });
    }
    await c.pending;
    return c;
  }

  async function listAssets(id: string): Promise<Asset[]> {
    const cache = await refresh(id);
    const entries = [...cache.refs.entries()];
    const stats = await Promise.all(entries.map(([p]) => stat(p).catch(() => null)));
    const assets: Asset[] = [];
    entries.forEach(([p, ref], i) => {
      const st = stats[i];
      if (!st) return;
      const isDir = st.isDirectory();
      if (!isDir && !st.isFile()) return;
      // A folder only counts when it was named in conversation and is not
      // a broad root such as the home folder.
      if (isDir && (!ref.sources.has("chat") && !ref.sources.has("you"))) return;
      if (isDir && p.split("/").length <= 4) return;
      if (p.startsWith(CACHE_ROOT)) return;
      assets.push({
        path: p,
        name: path.basename(p),
        dir: path.dirname(p).replace(HOME, "~"),
        kind: kindOf(p, isDir),
        sources: [...ref.sources],
        size: isDir ? 0 : st.size,
        mtimeMs: st.mtimeMs,
        seq: ref.seq,
      });
    });
    assets.sort((a, b) => b.seq - a.seq || a.name.localeCompare(b.name));
    return assets;
  }

  async function allowed(id: string, requested: string[] | undefined): Promise<Asset[]> {
    const assets = await listAssets(id);
    if (!requested) return assets;
    const byPath = new Map(assets.map((a) => [a.path, a]));
    const picked = requested.map((p) => byPath.get(p));
    if (picked.some((a) => !a)) throw new Error("path is not an asset of this thread");
    return picked as Asset[];
  }

  async function collect(id: string, assets: Asset[]): Promise<string> {
    let title = id;
    try {
      const thread = (await bb.sdk.threads.get({ threadId: id })) as { title?: string | null };
      if (thread.title) title = thread.title;
    } catch {
      // keep the id
    }
    const folder = path.join(CACHE_ROOT, `${slug(title)} (${id.slice(4)})`);
    await mkdir(folder, { recursive: true });
    // The folder only ever holds our symlinks; clear them so removed or
    // renamed assets do not linger.
    for (const entry of await readdir(folder)) {
      const p = path.join(folder, entry);
      if ((await lstat(p)).isSymbolicLink()) await unlink(p);
    }
    const used = new Set<string>();
    for (const a of assets) {
      const ext = path.extname(a.name);
      const base = a.name.slice(0, a.name.length - ext.length);
      let name = a.name;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})${ext}`;
      used.add(name.toLowerCase());
      await symlink(a.path, path.join(folder, name));
    }
    return folder;
  }

  async function act(id: string, action: string, requested?: string[]) {
    const assets = await allowed(id, requested);
    if (assets.length === 0) throw new Error("this thread has no assets");
    const files = assets.map((a) => a.path);
    switch (action) {
      case "open":
        for (const f of files.slice(0, 20)) await run("open", ["--", f]);
        return { ok: true };
      case "reveal":
        if (files.length === 1) {
          await run("open", ["-R", "--", files[0]!]);
          return { ok: true };
        }
        return { ok: true, folder: await openCollected(id, assets) };
      case "preview": {
        const viewable = assets.filter((a) => a.kind === "image" || a.kind === "pdf").map((a) => a.path);
        if (viewable.length === 0) throw new Error("no images or PDFs to open in Preview");
        await run("open", ["-a", "Preview", "--", ...viewable]);
        return { ok: true };
      }
      case "quicklook": {
        const child = spawn("qlmanage", ["-p", ...files.filter((f) => assets.find((a) => a.path === f)?.kind !== "folder")], {
          detached: true,
          stdio: "ignore",
        });
        child.unref();
        // qlmanage opens behind the app that spawned it; bring it forward.
        setTimeout(() => void run("osascript", ["-e", 'tell application "System Events" to set frontmost of (first process whose name is "qlmanage") to true']).catch(() => {}), 400);
        return { ok: true };
      }
      case "collect":
        return { ok: true, folder: await openCollected(id, assets) };
      default:
        throw new Error(`unknown action ${action}`);
    }
  }

  async function openCollected(id: string, assets: Asset[]): Promise<string> {
    const folder = await collect(id, assets);
    await run("open", ["--", folder]);
    return folder;
  }

  // Thumbnails come from Quick Look (`qlmanage -t`), so videos, PDFs and
  // documents get one too. They are cached by path and mtime under one
  // directory that a single preview URL serves.
  let preview: { baseUrl: string; expires: number } | null = null;
  async function thumbBase(): Promise<string> {
    if (preview && preview.expires > Date.now() + 60_000) return preview.baseUrl;
    await mkdir(THUMB_DIR, { recursive: true });
    const { baseUrl } = await bb.sdk.files.createPreview({ rootPath: THUMB_DIR, ttlMs: PREVIEW_TTL_MS });
    preview = { baseUrl: baseUrl.replace(/\/$/, ""), expires: Date.now() + PREVIEW_TTL_MS };
    return preview.baseUrl;
  }

  const inflight = new Map<string, Promise<string | null>>();
  let active = 0;
  const waiters: Array<() => void> = [];
  async function limited<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= 3) await new Promise<void>((r) => waiters.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      waiters.shift()?.();
    }
  }

  function thumbnail(a: Asset): Promise<string | null> {
    const key = createHash("sha1").update(`${a.path}\0${a.mtimeMs}`).digest("hex").slice(0, 20);
    const existing = inflight.get(key);
    if (existing) return existing;
    const task = (async () => {
      const out = path.join(THUMB_DIR, key);
      const png = path.join(out, `${path.basename(a.path)}.png`);
      if (await stat(png).catch(() => null)) return `${key}/${encodeURIComponent(path.basename(png))}`;
      await limited(async () => {
        await mkdir(out, { recursive: true });
        await run("qlmanage", ["-t", "-s", "320", "-o", out, a.path], 20000).catch(() => {});
      });
      if (await stat(png).catch(() => null)) return `${key}/${encodeURIComponent(path.basename(png))}`;
      await rm(out, { recursive: true, force: true });
      return null;
    })();
    inflight.set(key, task);
    void task.catch(() => null).then((r) => {
      if (r === null) inflight.delete(key);
    });
    return task;
  }

  bb.rpc.register(rpcContract, {
    async list({ threadId: id }) {
      return { assets: await listAssets(id) };
    },
    async counts({ threadIds }) {
      const counts: Record<string, number> = {};
      await Promise.all(
        threadIds.map(async (id) => {
          counts[id] = (await listAssets(id).catch(() => [])).filter((a) => a.kind !== "folder").length;
        }),
      );
      return { counts };
    },
    async act({ threadId: id, action, paths: requested }) {
      return act(id, action, requested);
    },
    async openPdf({ path: file, kind, threadId: id, environmentId, hostId }) {
      const env = environmentId ? await bb.sdk.environments.get({ environmentId }) : null;
      const { primaryHostId } = await bb.sdk.system.config();
      const fileHost = hostId ?? env?.hostId ?? primaryHostId;
      if (fileHost !== primaryHostId) return { opened: false };
      let root: string | null = null;
      if (kind === "workspace") {
        if (!env?.path) return { opened: false };
        root = env.path;
      } else if (kind === "thread-storage") {
        if (!id) return { opened: false };
        root = (await bb.sdk.threads.storagePaths({ threadId: id, includeFiles: "true", includeDirectories: "false", limit: "1" })).storageRootPath;
      }
      const pdf = resolvePdf(root, file);
      if (!pdf || !(await stat(pdf).catch(() => null))?.isFile()) return { opened: false };
      await run("open", ["--", pdf]);
      return { opened: true };
    },
    async thumbs({ threadId: id, paths: requested }) {
      const assets = (await allowed(id, requested)).filter((a) => a.kind !== "folder");
      const base = await thumbBase();
      const urls: Record<string, string> = {};
      await Promise.all(
        assets.map(async (a) => {
          const rel = await thumbnail(a);
          if (rel) urls[a.path] = `${base}/${rel}`;
        }),
      );
      return { urls };
    },
  });

  const target = (positional: string | undefined, ctxThread: string | undefined): string => {
    const id = positional ?? ctxThread;
    if (!id) {
      throw new PluginCliError("no thread given", {
        code: "thread_required",
        hint: "Pass a thread id, or run it from inside a bb thread.",
      });
    }
    if (!threadId.safeParse(id).success) throw new PluginCliError(`not a thread id: ${id}`, { code: "bad_thread" });
    return id;
  };
  const threadArg = [{ name: "thread", description: "Thread id (defaults to the current thread)" }] as const;

  bb.cli.register(
    defineCli({
      name: "assets",
      summary: "List and open the local files a thread has shared",
      commands: {
        list: cliCommand({
          summary: "List the thread's assets, newest first",
          positionals: threadArg,
          options: { json: { type: "boolean", description: "Emit JSON" } },
          async run(input, ctx) {
            const assets = await listAssets(target(input.positionals.thread, ctx.threadId));
            if (input.options.json) return { exitCode: 0, stdout: JSON.stringify(assets.slice(0, 500)) };
            const lines = assets.slice(0, 200).map((a) => `${a.kind.padEnd(6)}  ${a.sources.join(",").padEnd(12)}  ${a.path}`);
            return { exitCode: 0, stdout: lines.join("\n") || "no assets" };
          },
        }),
        collect: cliCommand({
          summary: "Open one Finder folder with a link to every asset in the thread",
          positionals: threadArg,
          async run(input, ctx) {
            const id = target(input.positionals.thread, ctx.threadId);
            const result = await act(id, "collect");
            return { exitCode: 0, stdout: result.folder ?? "" };
          },
        }),
        open: cliCommand({
          summary: "Open one asset in its default app, or reveal or Quick Look it",
          positionals: [
            { name: "path", description: "Absolute path of the asset", required: true },
            ...threadArg,
          ],
          options: {
            with: {
              type: "enum",
              values: ["open", "reveal", "preview", "quicklook"],
              default: "open",
              description: "open (default app), reveal (Finder), preview (Preview.app) or quicklook",
            },
          },
          async run(input, ctx) {
            const id = target(input.positionals.thread, ctx.threadId);
            await act(id, input.options.with, [input.positionals.path]);
            return { exitCode: 0, stdout: "ok" };
          },
        }),
      },
    }),
  );

  bb.log.info("loaded");
}
