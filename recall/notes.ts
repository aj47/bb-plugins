// Claude Code keeps memory notes per working folder, and every Personal thread
// has its own folder, so a note saved in one thread is invisible to the next.
// This searches all of them at once.
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { matchedTerms, snippet } from "./text.ts";

export type NoteHit = { path: string; name: string; description: string; updatedAt: number; score: number; text: string };

type Note = Omit<NoteHit, "score" | "text"> & { body: string };

async function readNotes(root: string): Promise<Note[]> {
  const folders = await readdir(root).catch(() => [] as string[]);
  const perFolder = await Promise.all(
    folders.map(async (folder) => {
      const dir = join(root, folder, "memory");
      const files = await readdir(dir).catch(() => [] as string[]);
      return Promise.all(
        files
          .filter((f) => f.endsWith(".md") && f !== "MEMORY.md")
          .map(async (f): Promise<Note | null> => {
            const path = join(dir, f);
            try {
              const [body, info] = await Promise.all([readFile(path, "utf8"), stat(path)]);
              const description = /^description:\s*(.+)$/m.exec(body)?.[1].replace(/^["']|["']$/g, "") ?? "";
              return { path, name: f.slice(0, -3), description, updatedAt: info.mtimeMs, body: body.replace(/^---\n[\s\S]*?\n---\n/, "") };
            } catch {
              return null;
            }
          }),
      );
    }),
  );
  return perFolder.flat().filter((n) => n !== null);
}

export async function searchNotes(root: string, terms: string[], limit: number, since = 0): Promise<NoteHit[]> {
  if (!terms.length || limit < 1) return [];
  // The same note is sometimes saved from two folders: keep the newest copy.
  const byContent = new Map<string, Note>();
  for (const note of (await readNotes(root)).sort((a, b) => a.updatedAt - b.updatedAt)) byContent.set(note.name + note.body, note);
  const notes = [...byContent.values()].filter((n) => n.updatedAt >= since);

  const matched = notes.map((n) => ({
    note: n,
    head: matchedTerms(`${n.name} ${n.description}`, terms),
    body: matchedTerms(n.body, terms),
  }));
  const weight = new Map(
    terms.map((t) => {
      const count = matched.filter((m) => m.head.includes(t) || m.body.includes(t)).length;
      return [t, Math.log(1 + notes.length / (1 + count))];
    }),
  );
  const sum = (found: string[]) => found.reduce((total, t) => total + weight.get(t)!, 0);
  const possible = sum(terms);

  return matched
    .map(({ note: { body, ...note }, head, body: inBody }) => ({
      ...note,
      // Share of the query's weight this note covers, name and description first.
      score: (sum(terms.filter((t) => head.includes(t) || inBody.includes(t))) + sum(head)) / (2 * possible),
      text: snippet(body, terms),
    }))
    .filter((n) => n.score >= 0.4)
    .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt)
    .slice(0, limit);
}
