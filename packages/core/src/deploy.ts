import fs from 'node:fs/promises';
import path from 'node:path';
import { backupsDir, journalFile, libraryDir, type Context } from './context.js';
import { hashFile } from './hash.js';
import { atomicCopyFile, atomicWriteFile, exists } from './io.js';
import { plan, type Op, type PlanOptions } from './planner.js';
import { resolveInside } from './paths.js';
import { loadState, saveState, type State } from './state.js';
import { findDrift, type DriftItem } from './verify.js';

export class DriftError extends Error {
  constructor(public drifted: DriftItem[]) {
    super(`${drifted.length} file(s) were changed outside the manager: ${drifted.map((d) => d.path).join(', ')}`);
  }
}
export class ProtectedPathError extends Error {
  constructor(public paths: string[]) {
    super(`Protected game files would be modified: ${paths.join(', ')}`);
  }
}
export class GameRunningError extends Error {
  constructor() {
    super('The game is running. Close it before changing mods.');
  }
}

export interface DeployOptions extends PlanOptions {
  /** 'abort' (default): stop if a deployed file was edited externally. 'overwrite': replace it anyway. */
  onDrift?: 'abort' | 'overwrite';
  /** Allow writes to ctx.protectedPaths. */
  allowProtected?: boolean;
}

interface Journal {
  version: 1;
  ops: Op[];
  done: number;
}

const backupFile = (ctx: Context, hash: string) => path.join(backupsDir(ctx), hash);

function checkProtected(ctx: Context, ops: Op[]): void {
  const prot = (ctx.protectedPaths ?? []).map((p) => p.replace(/\\/g, '/').toLowerCase());
  if (!prot.length) return;
  const hits = ops
    .filter((o) => o.type === 'write')
    .filter((o) => prot.some((p) => (p.endsWith('/') ? o.key.startsWith(p) : o.key === p)))
    .map((o) => o.path);
  if (hits.length) throw new ProtectedPathError(hits);
}

async function ensureDir(ctx: Context, state: State, dir: string): Promise<void> {
  const root = path.resolve(ctx.gameRoot);
  const missing: string[] = [];
  let cur = dir;
  while (cur !== root && !(await exists(cur))) {
    missing.push(cur);
    cur = path.dirname(cur);
  }
  if (!missing.length) return;
  for (const m of missing.reverse()) {
    const rel = path.relative(root, m).split(path.sep).join('/').toLowerCase();
    if (!state.createdDirs.includes(rel)) state.createdDirs.push(rel);
  }
  await saveState(ctx, state); // record first, then create: a crash leaves a harmless record
  await ctx.hook?.('mkdir');
  await fs.mkdir(dir, { recursive: true });
}

async function pruneDirs(ctx: Context, state: State, target: string): Promise<void> {
  const root = path.resolve(ctx.gameRoot);
  let dir = path.dirname(target);
  while (dir !== root) {
    const rel = path.relative(root, dir).split(path.sep).join('/').toLowerCase();
    if (!state.createdDirs.includes(rel)) break;
    await ctx.hook?.('rmdir');
    try {
      await fs.rmdir(dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') break; // not empty: keep it
    }
    state.createdDirs = state.createdDirs.filter((d) => d !== rel);
    dir = path.dirname(dir);
  }
}

/**
 * Apply one op. Every op is idempotent so a journal can be replayed after a crash.
 * Ordering rule for writes: back up original -> persist that fact -> only then overwrite.
 */
async function applyOp(ctx: Context, state: State, op: Op): Promise<void> {
  const target = resolveInside(ctx.gameRoot, op.path);

  if (op.type === 'write') {
    const dep = state.deployed[op.key];
    if (dep && dep.owner === op.modId && dep.hash === op.hash && (await exists(target))) return;

    if (!state.originals[op.key]) {
      if (await exists(target)) {
        const hash = await hashFile(target);
        const b = backupFile(ctx, hash);
        if (!(await exists(b))) {
          await fs.mkdir(backupsDir(ctx), { recursive: true });
          await atomicCopyFile(target, b, ctx.hook);
        }
        state.originals[op.key] = { path: op.path, existed: true, hash };
      } else {
        state.originals[op.key] = { path: op.path, existed: false };
      }
      await saveState(ctx, state);
    }

    await ensureDir(ctx, state, path.dirname(target));
    await atomicCopyFile(path.join(libraryDir(ctx), op.modId, op.path), target, ctx.hook);
    state.deployed[op.key] = { path: op.path, owner: op.modId, hash: op.hash };
    await saveState(ctx, state);
    return;
  }

  // remove: nothing deployed here any more -> put the original back (or delete what we created)
  if (!state.deployed[op.key]) return; // already applied (replay)
  const orig = state.originals[op.key];
  if (orig?.existed && orig.hash) {
    await atomicCopyFile(backupFile(ctx, orig.hash), target, ctx.hook);
  } else {
    await ctx.hook?.('delete');
    await fs.rm(target, { force: true });
  }
  await pruneDirs(ctx, state, target);
  delete state.deployed[op.key];
  delete state.originals[op.key];
  await saveState(ctx, state);
}

async function runJournal(ctx: Context, state: State, journal: Journal): Promise<void> {
  for (let i = journal.done; i < journal.ops.length; i++) {
    await applyOp(ctx, state, journal.ops[i]!);
    journal.done = i + 1;
    await atomicWriteFile(journalFile(ctx), JSON.stringify(journal), ctx.hook);
  }
  await ctx.hook?.('journal-delete');
  await fs.rm(journalFile(ctx), { force: true });
}

/** Finish an interrupted deploy (roll forward). Returns true if there was one. */
export async function recover(ctx: Context): Promise<boolean> {
  let raw: string;
  try {
    raw = await fs.readFile(journalFile(ctx), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
  if (await ctx.isGameRunning?.()) throw new GameRunningError();
  const journal = JSON.parse(raw) as Journal;
  const state = await loadState(ctx);
  await runJournal(ctx, state, journal);
  return true;
}

/** Make the game folder match the enabled mods. Returns the operations performed. */
export async function deploy(ctx: Context, opts: DeployOptions = {}): Promise<Op[]> {
  if (await ctx.isGameRunning?.()) throw new GameRunningError();
  await recover(ctx);
  const state = await loadState(ctx);
  const ops = plan(state, opts);
  if (!ops.length) return ops;

  if (!opts.allowProtected) checkProtected(ctx, ops);
  if (opts.onDrift !== 'overwrite') {
    const drift = await findDrift(ctx, state, ops.map((o) => o.key));
    const modified = drift.filter((d) => d.kind === 'modified');
    if (modified.length) throw new DriftError(modified);
  }

  const journal: Journal = { version: 1, ops, done: 0 };
  await atomicWriteFile(journalFile(ctx), JSON.stringify(journal), ctx.hook);
  await runJournal(ctx, state, journal);
  return ops;
}
