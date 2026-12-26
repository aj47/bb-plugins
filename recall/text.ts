// Query parsing and snippets, shared by the thread and note searches.
const STOPWORDS = new Set(
  ("a about all an and any are as at be been but by can could did do does for from get had has have how i if in into is it its " +
    "just let like make me my of on or our out should so some that the their them then there these they this to up us was we were " +
    "what when where which who why will with would you your").split(" "),
);

/** Distinct lowercase words worth searching for; the raw words when all are stopwords. */
export function queryTerms(query: string): string[] {
  const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
  const useful = words.filter((w) => !STOPWORDS.has(w) && (w.length > 1 || /\d/.test(w)));
  return (useful.length ? useful : words).slice(0, 16).map(singular);
}

const singular = (w: string) => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** Longer words match as prefixes, so "thumbnail" also finds "thumbnails". */
const isPrefix = (term: string) => term.length >= 4;

export const ftsQuery = (terms: string[]) => terms.map((t) => `"${t}"${isPrefix(t) ? "*" : ""}`).join(" OR ");

const matcher = (term: string) => new RegExp(`(?<![\\p{L}\\p{N}])${term}${isPrefix(term) ? "" : "(?![\\p{L}\\p{N}])"}`, "giu");

export const matchedTerms = (text: string, terms: string[]) => terms.filter((t) => matcher(t).test(text));

/** The stretch of text that covers the most distinct terms, on one line. */
export function snippet(text: string, terms: string[], width = 260): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= width) return flat;
  const hits = terms
    .flatMap((t) => [...flat.matchAll(matcher(t))].slice(0, 200).map((m) => ({ at: m.index, t })))
    .sort((a, b) => a.at - b.at);
  let start = 0;
  let best = 0;
  hits.forEach((hit, i) => {
    const seen = new Set<string>();
    for (let j = i; j < hits.length && hits[j].at < hit.at + width - 60; j++) seen.add(hits[j].t);
    if (seen.size > best) {
      best = seen.size;
      start = Math.max(0, hit.at - 40);
    }
  });
  const end = Math.min(flat.length, start + width);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end).trim()}${end < flat.length ? "…" : ""}`;
}
