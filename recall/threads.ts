// Ranks threads with BM25 over the full-text index bb keeps for its own search
// box. bb's search needs every word to match and sorts by recency; this one
// matches any word and sorts by relevance. The database is opened read-only.
import Database from "better-sqlite3";
import { ftsQuery, matchedTerms, snippet } from "./text.ts";

export type ThreadHit = {
  id: string;
  title: string;
  project: string | null;
  updatedAt: number;
  archived: boolean;
  automation: boolean;
  score: number;
  matches: { who: "user" | "agent"; seq: number; text: string }[];
};

export type ThreadQuery = {
  terms: string[];
  limit: number;
  now: number;
  excludeThreadId?: string;
  project?: string;
  since?: number;
};

type Thread = {
  id: string;
  title: string | null;
  fallback: string | null;
  origin: string | null;
  updatedAt: number;
  archivedAt: number | null;
  project: string | null;
};
type Row = { threadId: string; kind: string; seq: number | null; text: string; rank: number };

const THREADS_SQL = `
  SELECT t.id AS id, t.title AS title, t.title_fallback AS fallback, t.origin_plugin_id AS origin,
    t.updated_at AS updatedAt, t.archived_at AS archivedAt, p.name AS project
  FROM threads t LEFT JOIN projects p ON p.id = t.project_id
  WHERE t.deleted_at IS NULL AND t.visibility = 'visible' AND t.id <> @exclude
    AND t.updated_at >= @since AND (@project = '' OR t.project_id = @project)`;

// Keep this a plain ranked scan. Filtering threads inside the MATCH query made
// SQLite re-run the filter per match: 20 s instead of 20 ms on a real history,
// all of it blocking the bb server.
const MATCH_SQL = `
  SELECT rowid AS id, rank FROM thread_search_segments_fts
  WHERE thread_search_segments_fts MATCH ? ORDER BY rank`;
const SEGMENT_SQL = `
  SELECT thread_id AS threadId, source_kind AS kind, source_seq AS seq, text
  FROM thread_search_segments WHERE rowid = ?`;

/** Best messages to weigh, and how far down the ranking to look for them. */
const KEEP = 300;
const SCAN = 5000;

function rankedRows(file: string, q: ThreadQuery): { threads: Map<string, Thread>; rows: Row[] } {
  const db = new Database(file, { readonly: true, fileMustExist: true, timeout: 2000 });
  try {
    const eligible = db
      .prepare(THREADS_SQL)
      .all({ exclude: q.excludeThreadId ?? "", since: q.since ?? 0, project: q.project ?? "" }) as Thread[];
    const threads = new Map(eligible.map((t) => [t.id, t]));
    const owner = db.prepare("SELECT thread_id FROM thread_search_segments WHERE rowid = ?").pluck();
    const segment = db.prepare(SEGMENT_SQL);
    const rows: Row[] = [];
    let scanned = 0;
    for (const { id, rank } of db.prepare(MATCH_SQL).all(ftsQuery(q.terms)) as { id: number; rank: number }[]) {
      if (rows.length >= KEEP || ++scanned > SCAN) break;
      if (!threads.has(owner.get(id) as string)) continue;
      rows.push({ ...(segment.get(id) as Omit<Row, "rank">), rank });
    }
    return { threads, rows };
  } finally {
    db.close();
  }
}

const DAY = 86_400_000;

export function searchThreads(file: string, q: ThreadQuery): ThreadHit[] {
  if (!q.terms.length) return [];
  const { threads, rows } = rankedRows(file, q);

  const groups = new Map<string, Row[]>();
  for (const row of rows) groups.set(row.threadId, [...(groups.get(row.threadId) ?? []), row]);

  const hits = [...groups.values()].map((group): ThreadHit => {
    const first = threads.get(group[0].threadId)!;
    const title = (first.title || first.fallback || "Untitled").replace(/\s+/g, " ").trim();
    const automation = first.origin === "automations";
    // rank is negative, better when lower. The best message decides; more
    // matching messages, wider word coverage and recency nudge it.
    const [a, b = 0, c = 0] = group.map((r) => -r.rank);
    const covered = matchedTerms([title, ...group.slice(0, 5).map((r) => r.text)].join("\n"), q.terms).length;
    const recency = Math.exp(-Math.max(0, q.now - first.updatedAt) / (30 * DAY));
    const score =
      (a + 0.2 * b + 0.1 * c) * (0.5 + 0.5 * (covered / q.terms.length)) * (1 + 0.2 * recency) * (automation ? 0.5 : 1);
    return {
      id: first.id,
      title: title.slice(0, 100),
      project: first.project,
      updatedAt: first.updatedAt,
      archived: first.archivedAt !== null,
      automation,
      score,
      matches: group
        .filter((r) => r.seq !== null && (r.kind === "user_message" || r.kind === "assistant_message"))
        .slice(0, 2)
        .map((r) => ({ who: r.kind === "user_message" ? "user" : "agent", seq: r.seq!, text: snippet(r.text, q.terms) })),
    };
  });

  // A daily automation leaves many threads with one title: keep its best run.
  const seen = new Set<string>();
  return hits
    .sort((x, y) => y.score - x.score)
    .filter((h) => !h.automation || (!seen.has(h.title) && seen.add(h.title)))
    .slice(0, q.limit);
}
