import fs from 'node:fs/promises';
import type { Context } from './context.js';
import { hashFile } from './hash.js';
import { resolveInside } from './paths.js';
import type { State } from './state.js';

export interface DriftItem {
  path: string;
  owner: string;
  kind: 'missing' | 'modified';
}

/** Re-hash deployed files (all of them, or only the given keys) against the manifest. */
export async function findDrift(ctx: Context, state: State, onlyKeys?: Iterable<string>): Promise<DriftItem[]> {
  const keys = onlyKeys ? [...onlyKeys] : Object.keys(state.deployed);
  const out: DriftItem[] = [];
  for (const key of keys) {
    const dep = state.deployed[key];
    if (!dep) continue;
    const file = resolveInside(ctx.gameRoot, dep.path);
    try {
      await fs.stat(file);
    } catch {
      out.push({ path: dep.path, owner: dep.owner, kind: 'missing' });
      continue;
    }
    if ((await hashFile(file)) !== dep.hash) out.push({ path: dep.path, owner: dep.owner, kind: 'modified' });
  }
  return out;
}
