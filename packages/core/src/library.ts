import fs from 'node:fs/promises';
import path from 'node:path';
import { libraryDir, type Context } from './context.js';
import { deploy, type DeployOptions } from './deploy.js';
import { hashFile } from './hash.js';
import { exists } from './io.js';
import { normalizeRel, pathKey } from './paths.js';
import { loadState, saveState, type ModFileEntry, type ModRecord } from './state.js';

export interface AddModInput {
  id: string;
  name: string;
  /** Extracted mod folder, already laid out relative to the game root (root detection happens before this). */
  sourceDir: string;
  version?: string;
  enabled?: boolean;
  priority?: number;
  requires?: string[];
  source?: ModRecord['source'];
}

const ID_RE = /^[a-z0-9][a-z0-9._-]*$/i;

export async function listFiles(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isSymbolicLink()) throw new Error(`Symlinks are not allowed in mods: ${full}`);
    if (e.isDirectory()) out.push(...(await listFiles(full, base)));
    else if (e.isFile()) out.push(path.relative(base, full));
  }
  return out;
}

/** Copy a mod into the manager's library and record it. Does not touch the game folder. */
export async function addMod(ctx: Context, input: AddModInput): Promise<ModRecord> {
  if (!ID_RE.test(input.id)) throw new Error(`Invalid mod id: ${input.id}`);
  const state = await loadState(ctx);
  if (state.mods[input.id]) throw new Error(`Mod already exists: ${input.id}`);

  const rels = await listFiles(input.sourceDir);
  if (!rels.length) throw new Error('Mod contains no files');

  const seen = new Set<string>();
  const final = path.join(libraryDir(ctx), input.id);
  const partial = final + '.partial';
  await fs.rm(partial, { recursive: true, force: true });
  await fs.rm(final, { recursive: true, force: true });

  const files: ModFileEntry[] = [];
  for (const rel of rels) {
    const norm = normalizeRel(rel);
    const key = pathKey(norm);
    if (seen.has(key)) throw new Error(`Duplicate path in mod (case-insensitive): ${norm}`);
    seen.add(key);
    const dest = path.join(partial, norm);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(path.join(input.sourceDir, rel), dest);
    files.push({ path: norm, hash: await hashFile(dest), size: (await fs.stat(dest)).size });
  }
  await fs.rename(partial, final);

  const maxPriority = Object.values(state.mods).reduce((m, x) => Math.max(m, x.priority), 0);
  const mod: ModRecord = {
    id: input.id,
    name: input.name,
    version: input.version,
    enabled: input.enabled ?? false,
    priority: input.priority ?? maxPriority + 1,
    files,
    requires: input.requires,
    source: input.source,
  };
  state.mods[mod.id] = mod;
  await saveState(ctx, state);
  return mod;
}

async function mutate(ctx: Context, id: string, fn: (m: ModRecord) => void): Promise<void> {
  const state = await loadState(ctx);
  const mod = state.mods[id];
  if (!mod) throw new Error(`Unknown mod: ${id}`);
  fn(mod);
  await saveState(ctx, state);
}

export const setEnabled = (ctx: Context, id: string, enabled: boolean) => mutate(ctx, id, (m) => (m.enabled = enabled));
export const setPriority = (ctx: Context, id: string, priority: number) => mutate(ctx, id, (m) => (m.priority = priority));

/** Disable, undeploy, then delete the mod from the library. */
export async function removeMod(ctx: Context, id: string, opts: DeployOptions = {}): Promise<void> {
  await setEnabled(ctx, id, false);
  await deploy(ctx, opts);
  const state = await loadState(ctx);
  delete state.mods[id];
  await saveState(ctx, state);
  const dir = path.join(libraryDir(ctx), id);
  if (await exists(dir)) await fs.rm(dir, { recursive: true, force: true });
}
