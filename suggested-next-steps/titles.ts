// Keeps a thread's title current from the `title:` on its next-steps fence,
// without touching a title someone chose by hand.

export const MAX_TITLE_LENGTH = 80;

/** Title on the last closed ```next-steps fence of a reply, or null. */
export function parseTitle(reply: string | null): string | null {
  if (reply === null) return null;
  const fences = [...reply.matchAll(/^```next-steps([^\n]*)\n[\s\S]*?^```[ \t]*$/gm)];
  const info = fences.at(-1)?.[1] ?? "";
  const title = /^\s+title:\s*(.+)$/i
    .exec(info)?.[1]
    ?.trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .replace(/\s+/g, " ")
    .trim();
  if (!title || title.length > MAX_TITLE_LENGTH) return null;
  return title;
}

/**
 * For threads older than this feature, whose title history is unknown: bb's
 * generated titles are sentences of four words or more ("Sort the sidebar by
 * recent updates"), hand-typed ones are short or shouted ("mobile", "TENNIS GOAL").
 */
export function looksGenerated(title: string): boolean {
  return title.split(/\s+/).length >= 4 && title !== title.toUpperCase();
}

/**
 * What the plugin remembers per thread.
 * `auto`: the last title known to be machine-written (null: none seen yet).
 * `manual`: someone chose the title, so leave it alone.
 */
export type TitleRecord = { kind: "auto"; title: string | null } | { kind: "manual" };

/** Whether the current title may be replaced. */
export function mayRetitle(current: string | null, record: TitleRecord | undefined): boolean {
  if (record?.kind === "manual") return false;
  if (current === null) return true;
  if (record === undefined) return looksGenerated(current);
  return record.title === null || record.title === current;
}
