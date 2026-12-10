import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  deploy, DriftError, findDrift, loadState, ProtectedPathError, removeMod, setEnabled, setPriority,
} from '../src/index.js';
import { addTestMod, makeEnv, snapshot } from './helpers.js';

const ORIGINALS = {
  'bin/game.exe': 'EXE',
  'archive/pc/content/base.archive': 'BASE-ORIGINAL',
  'engine/config/user.ini': 'INI-ORIGINAL',
};

describe('deploy', () => {
  it('installs, backs up replaced originals, and restores exactly on disable', async () => {
    const env = await makeEnv(ORIGINALS);
    const vanilla = await snapshot(env.ctx.gameRoot);
    await addTestMod(env, 'a', { 'engine/config/user.ini': 'INI-MOD', 'archive/pc/mod/new.archive': 'NEW' });

    await deploy(env.ctx);
    const files = await snapshot(env.ctx.gameRoot);
    expect(files['engine/config/user.ini']).toBe('INI-MOD');
    expect(files['archive/pc/mod/new.archive']).toBe('NEW');
    expect(files['bin/game.exe']).toBe('EXE');

    await setEnabled(env.ctx, 'a', false);
    await deploy(env.ctx);
    expect(await snapshot(env.ctx.gameRoot)).toEqual(vanilla); // files AND created dirs gone
    const state = await loadState(env.ctx);
    expect(state.deployed).toEqual({});
    expect(state.originals).toEqual({});
  });

  it('resolves conflicts by priority and falls back when the winner is disabled', async () => {
    const env = await makeEnv(ORIGINALS);
    await addTestMod(env, 'a', { 'engine/config/user.ini': 'A' }, { priority: 1 });
    await addTestMod(env, 'b', { 'engine/config/user.ini': 'B' }, { priority: 2 });
    await deploy(env.ctx);
    expect((await snapshot(env.ctx.gameRoot))['engine/config/user.ini']).toBe('B');

    await setEnabled(env.ctx, 'b', false);
    await deploy(env.ctx);
    expect((await snapshot(env.ctx.gameRoot))['engine/config/user.ini']).toBe('A');

    await setEnabled(env.ctx, 'b', true);
    await setPriority(env.ctx, 'a', 5);
    await deploy(env.ctx);
    expect((await snapshot(env.ctx.gameRoot))['engine/config/user.ini']).toBe('A');

    await setEnabled(env.ctx, 'a', false);
    await setEnabled(env.ctx, 'b', false);
    await deploy(env.ctx);
    expect((await snapshot(env.ctx.gameRoot))['engine/config/user.ini']).toBe('INI-ORIGINAL');
  });

  it('never overwrites an existing backup of the true original', async () => {
    const env = await makeEnv(ORIGINALS);
    await addTestMod(env, 'a', { 'engine/config/user.ini': 'A' }, { priority: 1 });
    await addTestMod(env, 'b', { 'engine/config/user.ini': 'B' }, { priority: 2 });
    await deploy(env.ctx);
    const state = await loadState(env.ctx);
    const orig = state.originals['engine/config/user.ini']!;
    expect(await fs.readFile(path.join(env.ctx.dataDir, 'backups', orig.hash!), 'utf8')).toBe('INI-ORIGINAL');
  });

  it('is a no-op when nothing changed', async () => {
    const env = await makeEnv(ORIGINALS);
    await addTestMod(env, 'a', { 'x/y.txt': '1' });
    expect((await deploy(env.ctx)).length).toBe(1);
    expect((await deploy(env.ctx)).length).toBe(0);
  });

  it('detects external edits and lets the user choose', async () => {
    const env = await makeEnv(ORIGINALS);
    await addTestMod(env, 'a', { 'engine/config/user.ini': 'A' });
    await deploy(env.ctx);
    await fs.writeFile(path.join(env.ctx.gameRoot, 'engine/config/user.ini'), 'USER-EDIT');
    expect(await findDrift(env.ctx, await loadState(env.ctx))).toEqual([
      { path: 'engine/config/user.ini', owner: 'a', kind: 'modified' },
    ]);

    await setEnabled(env.ctx, 'a', false);
    await expect(deploy(env.ctx)).rejects.toBeInstanceOf(DriftError);
    expect(await fs.readFile(path.join(env.ctx.gameRoot, 'engine/config/user.ini'), 'utf8')).toBe('USER-EDIT');

    await deploy(env.ctx, { onDrift: 'overwrite' });
    expect(await fs.readFile(path.join(env.ctx.gameRoot, 'engine/config/user.ini'), 'utf8')).toBe('INI-ORIGINAL');
  });

  it('survives a deployed file being deleted externally', async () => {
    const env = await makeEnv(ORIGINALS);
    const vanilla = await snapshot(env.ctx.gameRoot);
    await addTestMod(env, 'a', { 'mods/n.txt': 'N' });
    await deploy(env.ctx);
    await fs.rm(path.join(env.ctx.gameRoot, 'mods/n.txt'));
    await setEnabled(env.ctx, 'a', false);
    await deploy(env.ctx);
    expect(await snapshot(env.ctx.gameRoot)).toEqual(vanilla);
  });

  it('blocks protected paths unless allowed', async () => {
    const env = await makeEnv(ORIGINALS);
    env.ctx.protectedPaths = ['bin/game.exe', 'archive/pc/content/'];
    await addTestMod(env, 'a', { 'bin/game.exe': 'HACKED' });
    await expect(deploy(env.ctx)).rejects.toBeInstanceOf(ProtectedPathError);
    expect((await snapshot(env.ctx.gameRoot))['bin/game.exe']).toBe('EXE');
    await deploy(env.ctx, { allowProtected: true });
    expect((await snapshot(env.ctx.gameRoot))['bin/game.exe']).toBe('HACKED');
  });

  it('refuses while the game is running', async () => {
    const env = await makeEnv(ORIGINALS);
    env.ctx.isGameRunning = async () => true;
    await addTestMod(env, 'a', { 'x.txt': '1' });
    await expect(deploy(env.ctx)).rejects.toThrow(/running/);
  });

  it('purges to vanilla without changing enabled flags', async () => {
    const env = await makeEnv(ORIGINALS);
    const vanilla = await snapshot(env.ctx.gameRoot);
    await addTestMod(env, 'a', { 'engine/config/user.ini': 'A', 'new/f.txt': 'F' });
    await deploy(env.ctx);
    await deploy(env.ctx, { vanilla: true });
    expect(await snapshot(env.ctx.gameRoot)).toEqual(vanilla);
    expect((await loadState(env.ctx)).mods['a']!.enabled).toBe(true);
  });

  it('removeMod undeploys and deletes from the library', async () => {
    const env = await makeEnv(ORIGINALS);
    const vanilla = await snapshot(env.ctx.gameRoot);
    await addTestMod(env, 'a', { 'engine/config/user.ini': 'A' });
    await deploy(env.ctx);
    await removeMod(env.ctx, 'a');
    expect(await snapshot(env.ctx.gameRoot)).toEqual(vanilla);
    expect((await loadState(env.ctx)).mods).toEqual({});
    await expect(fs.stat(path.join(env.ctx.dataDir, 'library', 'a'))).rejects.toThrow();
  });

  it('keeps shared created directories until the last mod using them is removed', async () => {
    const env = await makeEnv(ORIGINALS);
    const vanilla = await snapshot(env.ctx.gameRoot);
    await addTestMod(env, 'a', { 'mods/shared/a.txt': 'A' });
    await addTestMod(env, 'b', { 'mods/shared/b.txt': 'B' });
    await deploy(env.ctx);
    await setEnabled(env.ctx, 'a', false);
    await deploy(env.ctx);
    expect((await snapshot(env.ctx.gameRoot))['mods/shared/b.txt']).toBe('B');
    await setEnabled(env.ctx, 'b', false);
    await deploy(env.ctx);
    expect(await snapshot(env.ctx.gameRoot)).toEqual(vanilla);
  });

  it('falls back to state.json.bak when state.json is corrupt', async () => {
    const env = await makeEnv(ORIGINALS);
    await addTestMod(env, 'a', { 'x.txt': '1' });
    await addTestMod(env, 'b', { 'y.txt': '2' }); // second save creates a .bak of the first
    await fs.writeFile(path.join(env.ctx.dataDir, 'state.json'), '{ not json');
    const state = await loadState(env.ctx);
    expect(Object.keys(state.mods)).toEqual(['a']);
  });
});
