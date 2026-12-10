import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { addMod, type Context } from '../src/index.js';

export async function writeTree(root: string, files: Record<string, string>): Promise<void> {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content);
  }
}

/** Every file (content) and directory (null, trailing slash) under root. */
export async function snapshot(root: string, base = root): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const e of await fs.readdir(root, { withFileTypes: true })) {
    const full = path.join(root, e.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (e.isDirectory()) {
      out[rel + '/'] = null;
      Object.assign(out, await snapshot(full, base));
    } else {
      out[rel] = await fs.readFile(full, 'utf8');
    }
  }
  return out;
}

export interface Env {
  base: string;
  ctx: Context;
}

export async function makeEnv(originals: Record<string, string>): Promise<Env> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mm-test-'));
  const gameRoot = path.join(base, 'game');
  await fs.mkdir(gameRoot, { recursive: true });
  await writeTree(gameRoot, originals);
  return { base, ctx: { gameRoot, dataDir: path.join(base, 'data') } };
}

export async function addTestMod(
  env: Env,
  id: string,
  files: Record<string, string>,
  opts: { enabled?: boolean; priority?: number } = {},
) {
  const dir = path.join(env.base, 'src-' + id);
  await writeTree(dir, files);
  return addMod(env.ctx, { id, name: id, sourceDir: dir, enabled: opts.enabled ?? true, priority: opts.priority });
}
