import { pathKey } from './paths.js';
import type { ModFileEntry, State } from './state.js';

export type Op =
  | { type: 'write'; key: string; path: string; modId: string; hash: string }
  | { type: 'remove'; key: string; path: string };

export interface PlanOptions {
  /** Pretend every mod is disabled (restore the game to vanilla). */
  vanilla?: boolean;
}

export function desiredOwners(
  state: State,
  opts: PlanOptions = {},
): Map<string, { modId: string; entry: ModFileEntry }> {
  const out = new Map<string, { modId: string; entry: ModFileEntry }>();
  if (opts.vanilla) return out;
  const mods = Object.values(state.mods)
    .filter((m) => m.enabled)
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  for (const mod of mods) {
    for (const entry of mod.files) out.set(pathKey(entry.path), { modId: mod.id, entry }); // later = higher priority wins
  }
  return out;
}

/** Pure function: diff desired state against what the manifest says is deployed. */
export function plan(state: State, opts: PlanOptions = {}): Op[] {
  const desired = desiredOwners(state, opts);
  const removes: Op[] = [];
  const writes: Op[] = [];

  for (const [key, d] of desired) {
    const dep = state.deployed[key];
    if (!dep || dep.owner !== d.modId || dep.hash !== d.entry.hash) {
      writes.push({ type: 'write', key, path: d.entry.path, modId: d.modId, hash: d.entry.hash });
    }
  }
  for (const [key, dep] of Object.entries(state.deployed)) {
    if (!desired.has(key)) removes.push({ type: 'remove', key, path: dep.path });
  }
  const byKey = (a: Op, b: Op) => a.key.localeCompare(b.key);
  return [...removes.sort(byKey), ...writes.sort(byKey)];
}
