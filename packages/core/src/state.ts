import fs from 'node:fs/promises';
import { stateFile, type Context } from './context.js';
import { atomicWriteFile, exists } from './io.js';

export const SCHEMA_VERSION = 1;

export interface ModFileEntry {
  /** Game-relative posix path (original casing). */
  path: string;
  hash: string;
  size: number;
}

export interface ModRecord {
  id: string;
  name: string;
  version?: string;
  enabled: boolean;
  /** Higher wins a conflict. */
  priority: number;
  files: ModFileEntry[];
  /** Framework ids this mod needs (see GameAdapter.frameworks). */
  requires?: string[];
  source?: { site: string; modId: string; fileId?: string };
}

/** What was at this path before any mod touched it. Backup lives at backups/<hash>. */
export interface OriginalRecord {
  path: string;
  existed: boolean;
  hash?: string;
}

/** What the manager believes is currently on disk at this path. */
export interface DeployedRecord {
  path: string;
  owner: string;
  hash: string;
}

export interface State {
  schemaVersion: number;
  gameBuild?: string;
  mods: Record<string, ModRecord>;
  /** Keyed by lowercase path. */
  originals: Record<string, OriginalRecord>;
  /** Keyed by lowercase path. */
  deployed: Record<string, DeployedRecord>;
  /** Lowercase relative dirs the manager created (safe to prune when empty). */
  createdDirs: string[];
}

export function emptyState(): State {
  return { schemaVersion: SCHEMA_VERSION, mods: {}, originals: {}, deployed: {}, createdDirs: [] };
}

function migrate(raw: unknown): State {
  const s = raw as Partial<State>;
  const v = s.schemaVersion ?? 0;
  if (v > SCHEMA_VERSION) {
    throw new Error(`state.json is from a newer version (schema ${v}); update the manager.`);
  }
  // Future migrations: if (v < 2) { ... }
  return { ...emptyState(), ...s, schemaVersion: SCHEMA_VERSION } as State;
}

/** Load state, falling back to state.json.bak if the main file is unreadable. */
export async function loadState(ctx: Context): Promise<State> {
  const file = stateFile(ctx);
  let lastErr: unknown;
  for (const f of [file, file + '.bak']) {
    try {
      return migrate(JSON.parse(await fs.readFile(f, 'utf8')));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') lastErr = e;
    }
  }
  if (lastErr) throw new Error('state.json and its backup are both unreadable', { cause: lastErr });
  return emptyState();
}

export async function saveState(ctx: Context, state: State): Promise<void> {
  const file = stateFile(ctx);
  if (await exists(file)) {
    await ctx.hook?.('state-bak');
    await fs.copyFile(file, file + '.bak');
  }
  await atomicWriteFile(file, JSON.stringify(state, null, 2), ctx.hook);
}
