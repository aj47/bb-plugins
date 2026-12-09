// Pulls local file paths out of a thread's raw events: paths in agent replies
// (directives, Markdown links, code spans, bare paths), files the user
// attached, and files the agent wrote. Pure: existence is checked by the
// caller.

export type AssetSource = "chat" | "you" | "written";

export interface AssetRef {
  path: string;
  source: AssetSource;
  seq: number;
  /** A relative path joined to a folder named nearby; keep it only if it exists. */
  guessed?: true;
}

export interface RawEvent {
  seq: string | number;
  type: string;
  data: unknown;
}

// A path that starts at the root of a real place on a Mac, or at ~.
const ROOTS = String.raw`(?:~|/(?:Users|Volumes|tmp|private|var|opt|Applications|Library|System))`;
const DIRECTIVE_ATTR = /\b(?:file|path|src)="([^"\n]+)"/g;
const MD_LINK = /\]\(\s*<?([^)\s>]+(?: [^)\s>]+)*)>?\s*\)/g;
const CODE_SPAN = /`([^`\n]+)`/g;
const BARE = new RegExp(String.raw`(?:^|[\s(\[{"'=])(${ROOTS}/[^\s"'\`<>()\[\]{}]+)`, "g");
const TRAILING = /[.,;:!?'"*_]+$/;

export function cleanPath(raw: string, home: string): string | null {
  let p = raw.trim();
  if (p.startsWith("file://")) {
    p = p.slice("file://".length);
    try {
      p = decodeURIComponent(p);
    } catch {
      return null;
    }
  } else if (/%[0-9A-Fa-f]{2}/.test(p) && !p.includes(" ")) {
    try {
      p = decodeURIComponent(p);
    } catch {
      // keep as written
    }
  }
  p = p.replace(/#.*$/, "").replace(TRAILING, "");
  // `file.ts:12` or `file.ts:12:3` line references.
  p = p.replace(/:\d+(?::\d+)?$/, "");
  if (p === "~" || p.startsWith("~/")) p = home + p.slice(1);
  if (!p.startsWith("/") || p.length < 2) return null;
  if (p.includes("\n") || p.includes("*") || p.includes("$")) return null;
  p = p.replace(/\/+$/, "");
  return p.length > 4096 ? null : p;
}

export function pathsInText(text: string, home: string): string[] {
  const found: string[] = [];
  const add = (raw: string | undefined) => {
    if (!raw) return;
    const p = cleanPath(raw, home);
    if (p && !found.includes(p)) found.push(p);
  };
  for (const m of text.matchAll(DIRECTIVE_ATTR)) add(m[1]);
  for (const m of text.matchAll(MD_LINK)) add(m[1]);
  for (const m of text.matchAll(CODE_SPAN)) {
    const span = m[1]!.trim();
    // A code span that is one path, spaces allowed.
    if (/^(?:~|\/)[^\s]/.test(span) && !/\s-{1,2}\w/.test(span) && !span.includes(" | ")) add(span);
  }
  // A bare match stops at a space, so skip the cut-off head of a path with
  // spaces that a directive, link or code span already gave in full.
  const quoted = [...found];
  for (const m of text.matchAll(BARE)) {
    const p = m[1] ? cleanPath(m[1], home) : null;
    if (p && quoted.some((q) => q.startsWith(`${p} `))) continue;
    add(m[1]);
  }
  return found;
}

// Agents often name a folder once and then list files relative to it
// ("Files are in `/x/proj/`: `vo/script.txt`, `shots.md`"). Join every
// relative code span with every absolute path in the same text; the caller
// keeps the joins that exist.
export function relativeCandidates(text: string, home: string): string[] {
  const bases = pathsInText(text, home).slice(0, 12);
  if (bases.length === 0) return [];
  const rels: string[] = [];
  for (const m of text.matchAll(CODE_SPAN)) {
    const raw = m[1]!.trim();
    const span = raw.replace(/\/+$/, "");
    if (!/^[\w@][\w@ .+-]*(?:\/[\w@ .+-]+)*$/.test(span)) continue;
    if (!raw.includes("/") && !/\.[A-Za-z0-9]{1,5}$/.test(span)) continue;
    if (span.split("/").includes("..") || rels.includes(span)) continue;
    rels.push(span);
    if (rels.length >= 40) break;
  }
  const out: string[] = [];
  for (const base of bases) {
    for (const rel of rels) {
      const joined = `${base}/${rel}`;
      if (!out.includes(joined)) out.push(joined);
    }
  }
  return out;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function refsFromEvent(event: RawEvent, home: string): AssetRef[] {
  const seq = Number(event.seq);
  const out: AssetRef[] = [];
  const data = event.data;
  if (!isRecord(data)) return out;

  if (event.type === "item/completed" && isRecord(data.item)) {
    const item = data.item;
    if (item.type === "agentMessage" && typeof item.text === "string") {
      for (const path of pathsInText(item.text, home)) out.push({ path, source: "chat", seq });
      for (const path of relativeCandidates(item.text, home)) out.push({ path, source: "chat", seq, guessed: true });
    } else if (item.type === "fileChange" && Array.isArray(item.changes)) {
      for (const change of item.changes) {
        if (!isRecord(change) || typeof change.path !== "string") continue;
        if (change.kind === "delete") continue;
        const path = cleanPath(change.path, home);
        if (path) out.push({ path, source: "written", seq });
      }
    }
    return out;
  }

  if (event.type === "client/turn/requested" && Array.isArray(data.input)) {
    if (data.initiator !== undefined && data.initiator !== "user") return out;
    for (const input of data.input) {
      if (!isRecord(input)) continue;
      if (input.type === "text" && typeof input.text === "string") {
        for (const path of pathsInText(input.text, home)) out.push({ path, source: "you", seq });
        if (Array.isArray(input.mentions)) {
          for (const mention of input.mentions) {
            const resource = isRecord(mention) ? mention.resource : null;
            if (isRecord(resource) && resource.kind === "attachment" && typeof resource.path === "string") {
              const path = cleanPath(resource.path, home);
              if (path) out.push({ path, source: "you", seq });
            }
          }
        }
      } else if (typeof input.path === "string") {
        const path = cleanPath(input.path, home);
        if (path) out.push({ path, source: "you", seq });
      }
    }
  }
  return out;
}
