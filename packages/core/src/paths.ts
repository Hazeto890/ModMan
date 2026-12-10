import path from 'node:path';

export class UnsafePathError extends Error {}

/**
 * Normalise an archive/game-relative path to a safe posix relative path.
 * Rejects absolute paths, drive letters, "..", NUL, and names Windows can't store.
 */
export function normalizeRel(input: string): string {
  if (input.includes('\0')) throw new UnsafePathError(`NUL byte in path: ${JSON.stringify(input)}`);
  const s = input.replace(/\\/g, '/');
  if (s.startsWith('/') || /^[a-zA-Z]:/.test(s)) {
    throw new UnsafePathError(`Absolute path not allowed: ${input}`);
  }
  const parts: string[] = [];
  for (const seg of s.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') throw new UnsafePathError(`Path escapes root: ${input}`);
    if (/[<>:"|?*\x00-\x1f]/.test(seg)) throw new UnsafePathError(`Invalid character in path: ${input}`);
    if (/[. ]$/.test(seg)) throw new UnsafePathError(`Segment ends with dot/space: ${input}`);
    parts.push(seg);
  }
  if (parts.length === 0) throw new UnsafePathError(`Empty path: ${JSON.stringify(input)}`);
  return parts.join('/');
}

/** Case-insensitive identity of a game-relative path (Windows semantics). */
export function pathKey(rel: string): string {
  return normalizeRel(rel).toLowerCase();
}

/** Resolve a relative path under root, guaranteeing it stays inside root. */
export function resolveInside(root: string, rel: string): string {
  const r = path.resolve(root);
  const full = path.resolve(r, normalizeRel(rel));
  if (full !== r && !full.startsWith(r + path.sep)) {
    throw new UnsafePathError(`Resolved path escapes root: ${rel}`);
  }
  return full;
}
