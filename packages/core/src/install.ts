import fs from 'node:fs/promises';
import path from 'node:path';
import type { GameAdapter } from './adapter.js';
import type { Context } from './context.js';
import { extractArchive } from './extract.js';
import { addMod, listFiles } from './library.js';
import { inferRequirements } from './requirements.js';
import { detectRoot, type RootResult } from './root.js';
import type { ModRecord } from './state.js';

export interface InstallArchiveInput {
  id: string;
  name: string;
  archivePath: string;
  version?: string;
  enabled?: boolean;
  priority?: number;
  source?: ModRecord['source'];
}

export interface InstallArchiveResult {
  mod: ModRecord;
  strategy: RootResult['strategy'];
  prefix: string;
  skipped: RootResult['skipped'];
}

/**
 * archive -> extract (scratch) -> detect root -> stage mapped files -> add to library.
 * Does not touch the game folder; call deploy() afterwards.
 */
export async function installArchive(ctx: Context, adapter: GameAdapter, input: InstallArchiveInput): Promise<InstallArchiveResult> {
  const work = path.join(ctx.dataDir, 'tmp', input.id);
  const extractDir = path.join(work, 'extract');
  const stageDir = path.join(work, 'stage');
  await fs.rm(work, { recursive: true, force: true });
  try {
    await extractArchive(input.archivePath, extractDir);
    const root = detectRoot(await listFiles(extractDir), adapter);
    for (const m of root.mappings) {
      const dest = path.join(stageDir, m.to);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(path.join(extractDir, m.from), dest);
    }
    const requires = inferRequirements(adapter, root.mappings.map((m) => m.to));
    const mod = await addMod(ctx, {
      id: input.id,
      name: input.name,
      sourceDir: stageDir,
      version: input.version,
      enabled: input.enabled,
      priority: input.priority,
      source: input.source,
      requires: requires.length ? requires : undefined,
    });
    return { mod, strategy: root.strategy, prefix: root.prefix, skipped: root.skipped };
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}
