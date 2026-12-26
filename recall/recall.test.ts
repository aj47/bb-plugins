import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { searchNotes } from "./notes.ts";
import plugin from "./server.ts";
import { queryTerms, snippet } from "./text.ts";
import { searchThreads } from "./threads.ts";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
let dir: string;
let file: string;

type Seed = { id: string; title?: string; origin?: string; hidden?: boolean; deleted?: boolean; archived?: boolean; age?: number; project?: string; messages?: string[] };

function seed(threads: Seed[]) {
  const db = new Database(file);
  db.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE threads (id TEXT PRIMARY KEY, project_id TEXT, title TEXT, title_fallback TEXT, origin_plugin_id TEXT,
      visibility TEXT, archived_at INTEGER, deleted_at INTEGER, updated_at INTEGER);
    CREATE TABLE thread_search_segments (id TEXT PRIMARY KEY, thread_id TEXT, source_kind TEXT, source_key TEXT, source_seq INTEGER, text TEXT);
    CREATE VIRTUAL TABLE thread_search_segments_fts USING fts5(text, tokenize='unicode61', prefix='2 3');
    INSERT INTO projects VALUES ('p1','Personal'),('p2','gmclip');`);
  const segment = (id: string, kind: string, seq: number | null, text: string) => {
    const { lastInsertRowid } = db
      .prepare("INSERT INTO thread_search_segments VALUES (?,?,?,?,?,?)")
      .run(`${id}-${kind}-${seq}`, id, kind, String(seq), seq, text);
    db.prepare("INSERT INTO thread_search_segments_fts (rowid, text) VALUES (?,?)").run(lastInsertRowid, text);
  };
  for (const t of threads) {
    const updated = NOW - (t.age ?? 1) * DAY;
    db.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?)").run(
      t.id, t.project ?? "p1", t.title ?? null, null, t.origin ?? null, t.hidden ? "hidden" : "visible",
      t.archived ? updated : null, t.deleted ? updated : null, updated,
    );
    if (t.title) segment(t.id, "title", null, t.title);
    t.messages?.forEach((m, i) => segment(t.id, i % 2 ? "assistant_message" : "user_message", i + 1, m));
  }
  db.close();
}

const find = (query: string, over = {}) =>
  searchThreads(file, { terms: queryTerms(query), limit: 10, now: NOW, ...over }).map((t) => t.id);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "recall-"));
  file = join(dir, "bb.db");
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("text", () => {
  it("drops filler words but keeps an all-filler query", () => {
    expect(queryTerms("where did we pick the narrators for the pyramid film")).toEqual(["pick", "narrator", "pyramid", "film"]);
    expect(queryTerms("what is it")).toEqual(["what", "is", "it"]);
  });
  it("shows the stretch with the most matching words", () => {
    const text = `pyramid ${"filler ".repeat(100)} the pyramid narrator is Drama 3 ${"filler ".repeat(100)}`;
    expect(snippet(text, ["pyramid", "narrator"])).toContain("pyramid narrator is Drama 3");
  });
});

describe("threads", () => {
  it("finds threads in every project, archived too, without needing every word", () => {
    seed([
      { id: "a", title: "Pyramid film", messages: ["pick a narrator for the pyramid film"] },
      { id: "b", project: "p2", archived: true, messages: ["the narrator sample is ready"] },
      { id: "c", messages: ["unrelated tennis camera"] },
    ]);
    expect(find("pyramid narrator zebra")).toEqual(["a", "b"]);
    expect(find("narrator", { project: "p2" })).toEqual(["b"]);
  });
  it("leaves out the current, hidden, deleted and too-old threads", () => {
    const messages = ["kindle newsletter"];
    seed([
      { id: "me", messages }, { id: "side", hidden: true, messages }, { id: "gone", deleted: true, messages },
      { id: "old", age: 90, messages }, { id: "ok", messages },
    ]);
    expect(find("kindle", { excludeThreadId: "me", since: NOW - 30 * DAY })).toEqual(["ok"]);
  });
  it("ranks real threads above automation runs and keeps one run per title", () => {
    seed([
      ...["r1", "r2", "r3"].map((id) => ({ id, title: "Kanban sync", origin: "automations", messages: ["kanban sync done"] })),
      { id: "fix", title: "Fix kanban sync", messages: ["kanban sync is broken"] },
    ]);
    const ids = find("kanban sync");
    expect(ids[0]).toBe("fix");
    expect(ids).toHaveLength(2);
  });
  it("treats query syntax as plain words", () => {
    seed([{ id: "a", messages: ["node OR deno"] }]);
    expect(find(`node" OR (NEAR* -x:`)).toEqual(["a"]);
  });
});

describe("notes", () => {
  it("searches every folder, prefers name and description, and drops copies", async () => {
    const note = (description: string, body: string) => `---\nname: x\ndescription: ${description}\n---\n\n${body}`;
    for (const folder of ["one", "two", "three"]) await mkdir(join(dir, folder, "memory"), { recursive: true });
    await writeFile(join(dir, "one/memory/pc-login.md"), note("Windows PC login over ssh", "use the key"));
    await writeFile(join(dir, "two/memory/pc-login.md"), note("Windows PC login over ssh", "use the key"));
    await writeFile(join(dir, "three/memory/other.md"), note("Captions", "exported over ssh once"));
    await writeFile(join(dir, "three/memory/MEMORY.md"), "ssh windows");
    const hits = await searchNotes(dir, queryTerms("windows ssh"), 5);
    expect(hits.map((h) => h.name)).toEqual(["pc-login"]);
  });
});

describe("plugin", () => {
  async function load(settings = {}) {
    const { bb, harness } = createFakePluginHost({ pluginId: "recall", settings: { notesRoot: dir, ...settings } });
    await plugin(bb);
    return harness;
  }
  it("tells agents to search by default, unless turned off", async () => {
    const instructions = async (settings = {}) =>
      (await load(settings)).inspection.registrations.instructionProvider?.({ threadId: "thr_1", projectId: "p1" }) ?? null;
    expect(await instructions()).toContain("bb recall");
    expect(await instructions({ instructAgents: false })).toBeNull();
  });
  it("points agents at bb's own search when the index can't be read", async () => {
    const result = await (await load()).behavior.runCli(["anything"]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("bb thread search");
  });
  it("prints help with and without the search subcommand", async () => {
    const harness = await load();
    expect((await harness.behavior.runCli(["--help"])).exitCode).toBe(0);
    expect((await harness.behavior.runCli(["search", "--help"])).stdout).toContain("--days");
  });
});
