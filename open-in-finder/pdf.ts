// Pure rules for opening clicked PDFs in the default app.
import path from "node:path";

/** Absolute path of a PDF under `root` (null for a path that is already absolute), or null when it is not one. */
export function resolvePdf(root: string | null, file: string): string | null {
  if (path.extname(file).toLowerCase() !== ".pdf") return null;
  if (root === null) return path.isAbsolute(file) ? path.normalize(file) : null;
  const abs = path.resolve(root, file);
  const rel = path.relative(root, abs);
  return rel.startsWith("..") || path.isAbsolute(rel) ? null : abs;
}
