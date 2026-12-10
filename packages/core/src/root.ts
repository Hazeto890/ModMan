import type { GameAdapter } from './adapter.js';
import { normalizeRel } from './paths.js';

export class UnrecognizedLayoutError extends Error {
  constructor(message: string, public files: string[]) {
    super(message);
  }
}

export interface RootResult {
  strategy: 'known-root' | 'loose-files';
  /** Archive-relative folder that maps onto the game root ("" = archive top level). */
  prefix: string;
  mappings: { from: string; to: string }[];
  skipped: { path: string; reason: string }[];
}

const JUNK = [/(^|\/)__macosx\//i, /(^|\/)\.ds_store$/i, /(^|\/)thumbs\.db$/i, /(^|\/)desktop\.ini$/i];
const MAX_PREFIX_DEPTH = 5;

/**
 * Work out where an extracted archive belongs in the game folder.
 *  1. known-root: find the folder whose children are game folders (archive/, bin/, r6/ ...), strip everything above it.
 *  2. loose-files: no game folders anywhere -> place files by extension (e.g. *.archive -> archive/pc/mod/).
 * Throws UnrecognizedLayoutError when nothing can be placed (the UI should then ask the user).
 */
export function detectRoot(rawFiles: string[], adapter: GameAdapter): RootResult {
  const skipped: RootResult['skipped'] = [];
  const files: string[] = [];
  for (const raw of rawFiles) {
    const n = normalizeRel(raw);
    if (JUNK.some((r) => r.test(n))) skipped.push({ path: n, reason: 'junk file' });
    else files.push(n);
  }
  if (!files.length) throw new UnrecognizedLayoutError('Archive contains no usable files', rawFiles);

  const roots = new Set(adapter.knownRoots.map((r) => r.replace(/\/$/, '').toLowerCase()));

  // Candidate prefixes: every folder prefix of every file (bounded depth).
  const prefixes = new Set<string>(['']);
  for (const f of files) {
    const segs = f.split('/');
    for (let i = 1; i < segs.length && i <= MAX_PREFIX_DEPTH; i++) prefixes.add(segs.slice(0, i).join('/'));
  }

  const hasKnownRoot = (rest: string) => {
    const i = rest.indexOf('/');
    return i > 0 && roots.has(rest.slice(0, i).toLowerCase());
  };
  const under = (f: string, p: string) => (p === '' ? f : f.toLowerCase().startsWith(p.toLowerCase() + '/') ? f.slice(p.length + 1) : null);

  let best = { prefix: '', score: 0 };
  for (const p of prefixes) {
    let score = 0;
    for (const f of files) {
      const rest = under(f, p);
      if (rest !== null && hasKnownRoot(rest)) score++;
    }
    if (score > best.score || (score === best.score && score > 0 && p.length < best.prefix.length)) best = { prefix: p, score };
  }

  if (best.score > 0) {
    const mappings: RootResult['mappings'] = [];
    for (const f of files) {
      const rest = under(f, best.prefix);
      if (rest === null) skipped.push({ path: f, reason: 'outside the mod root folder' });
      else if (!hasKnownRoot(rest)) skipped.push({ path: f, reason: 'not inside a known game folder' });
      else mappings.push({ from: f, to: rest });
    }
    return { strategy: 'known-root', prefix: best.prefix, mappings, skipped };
  }

  // Loose files: drop wrapper folders shared by every file, then place by extension.
  let prefix = '';
  let list = files;
  while (list.length && list.every((f) => f.includes('/')) && new Set(list.map((f) => f.split('/')[0]!.toLowerCase())).size === 1) {
    const top = list[0]!.split('/')[0]!;
    prefix = prefix ? `${prefix}/${top}` : top;
    list = list.map((f) => f.slice(top.length + 1));
  }
  const mappings: RootResult['mappings'] = [];
  const seen = new Set<string>();
  files.forEach((orig, i) => {
    const rel = list[i]!;
    const base = rel.slice(rel.lastIndexOf('/') + 1);
    const rule = adapter.looseFileRules.find((r) => base.toLowerCase().endsWith(r.ext.toLowerCase()));
    if (!rule) return skipped.push({ path: orig, reason: 'no placement rule for this file type' });
    const to = rule.dir + base;
    if (seen.has(to.toLowerCase())) throw new UnrecognizedLayoutError(`Two loose files would install to the same place: ${to}`, files);
    seen.add(to.toLowerCase());
    mappings.push({ from: orig, to });
  });
  if (!mappings.length) throw new UnrecognizedLayoutError('Could not work out where this mod should be installed', files);
  return { strategy: 'loose-files', prefix, mappings, skipped };
}
