import type { GameAdapter } from './adapter.js';
import type { Context } from './context.js';
import { exists } from './io.js';
import { resolveInside } from './paths.js';
import { loadState } from './state.js';

/** Which frameworks does a mod (given its game-relative file paths) appear to need? */
export function inferRequirements(adapter: GameAdapter, paths: string[]): string[] {
  const lower = paths.map((p) => p.toLowerCase());
  const ids = new Set<string>();
  for (const rule of adapter.requirementRules) {
    if (!rule.pathPrefix && !rule.ext) continue;
    const prefix = rule.pathPrefix?.toLowerCase();
    const ext = rule.ext?.toLowerCase();
    if (lower.some((p) => (!prefix || p.startsWith(prefix)) && (!ext || p.endsWith(ext)))) ids.add(rule.framework);
  }
  // A framework doesn't require itself.
  for (const fw of adapter.frameworks) {
    if (fw.markers.some((m) => lower.includes(m.toLowerCase()))) ids.delete(fw.id);
  }
  return [...ids].sort();
}

export interface MissingRequirement {
  modId: string;
  framework: string;
  frameworkName: string;
  url?: string;
}

/** Enabled mods that need a framework which is neither on disk nor provided by another enabled mod. */
export async function findMissingRequirements(ctx: Context, adapter: GameAdapter): Promise<MissingRequirement[]> {
  const state = await loadState(ctx);
  const enabled = Object.values(state.mods).filter((m) => m.enabled);
  const provided = new Set(enabled.flatMap((m) => m.files.map((f) => f.path.toLowerCase())));

  const satisfied = new Map<string, boolean>();
  for (const fw of adapter.frameworks) {
    let ok = fw.markers.some((m) => provided.has(m.toLowerCase()));
    for (const m of fw.markers) {
      if (ok) break;
      ok = await exists(resolveInside(ctx.gameRoot, m));
    }
    satisfied.set(fw.id, ok);
  }

  const out: MissingRequirement[] = [];
  for (const mod of enabled) {
    for (const id of mod.requires ?? []) {
      const fw = adapter.frameworks.find((f) => f.id === id);
      if (!fw) continue;
      if (!satisfied.get(id)) out.push({ modId: mod.id, framework: id, frameworkName: fw.name, url: fw.url });
    }
  }
  return out;
}
