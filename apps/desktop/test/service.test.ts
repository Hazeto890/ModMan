import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { DriftError, GameRunningError, ProtectedPathError } from '@modmanager/core';
import { nodePlatform, type Platform } from '@modmanager/games';
import { ManagerService, serializeError } from '../src/main/service.js';
import { buildZip } from '../../../packages/core/test/zip.js';

const G = 'cyberpunk2077';

interface Env { base: string; dataRoot: string; gameRoot: string; running: { value: boolean }; svc: ManagerService; zip(name: string, e: Record<string, string>): Promise<string> }

async function read(root: string, rel: string) {
  return fs.readFile(path.join(root, rel), 'utf8').catch(() => null);
}

async function makeEnv(platform?: Platform, gameRootOverride?: string): Promise<Env> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mm-svc-'));
  const gameRoot = gameRootOverride ?? path.join(base, 'game');
  await fs.mkdir(path.join(gameRoot, 'bin/x64'), { recursive: true });
  await fs.mkdir(path.join(gameRoot, 'archive/pc/content'), { recursive: true });
  await fs.writeFile(path.join(gameRoot, 'bin/x64/Cyberpunk2077.exe'), 'EXE');
  await fs.writeFile(path.join(gameRoot, 'archive/pc/content/basegame_1.archive'), 'BASE');
  const dataRoot = path.join(base, 'data');
  const running = { value: false };
  const svc = new ManagerService({ dataRoot, platform, isProcessRunning: async () => running.value });
  const zip = async (name: string, e: Record<string, string>) => {
    const p = path.join(base, name);
    await fs.writeFile(p, buildZip(e));
    return p;
  };
  return { base, dataRoot, gameRoot, running, svc, zip };
}

describe('ManagerService', () => {
  let env: Env;
  beforeEach(async () => { env = await makeEnv(); });

  it('lists the game without a folder, rejects wrong folders, accepts the right one, and persists it', async () => {
    expect((await env.svc.listGames())[0]).toMatchObject({ id: G, gameRoot: null });
    await expect(env.svc.setGameRoot(G, env.base)).rejects.toThrow(/doesn't look like/);
    await env.svc.setGameRoot(G, env.gameRoot);
    const again = new ManagerService({ dataRoot: env.dataRoot });
    expect((await again.listGames())[0]!.gameRoot).toBe(path.normalize(env.gameRoot));
  });

  it('installs archives, shows pending, deploys, reports missing frameworks, and keeps a copy of the archive', async () => {
    await env.svc.setGameRoot(G, env.gameRoot);
    const skin = await env.zip('Skin v3.zip', { 'Skin/archive/pc/mod/skin.archive': 'S', 'Skin/archive/pc/mod/skin.archive.xl': 'X' });
    const hud = await env.zip('hud.zip', { 'hud.reds': 'R' });
    const bad = await env.zip('notes.zip', { 'notes.txt': 'x' });

    const res = await env.svc.addArchives(G, [skin, hud, bad]);
    expect(res.map((r) => r.ok)).toEqual([true, true, false]);
    expect(res[2]!.error!.name).toBe('UnrecognizedLayoutError');
    expect(res[0]).toMatchObject({ modId: 'skin-v3', strategy: 'known-root', fileCount: 2 });
    await expect(fs.stat(path.join(env.dataRoot, 'games', G, 'downloads', 'Skin v3.zip'))).resolves.toBeTruthy();
    await expect(fs.stat(path.join(env.dataRoot, 'games', G, 'downloads', 'notes.zip'))).rejects.toThrow(); // failed install leaves no copy

    let ov = await env.svc.overview(G);
    expect(ov.mods.map((m) => m.status)).toEqual(['pending', 'pending']);
    expect(ov.pending.writes).toBe(3);
    expect(ov.missing.map((m) => m.framework).sort()).toEqual(['archivexl', 'redscript']);

    expect(await env.svc.deploy(G)).toEqual({ writes: 3, removes: 0 });
    ov = await env.svc.overview(G);
    expect(ov.mods.map((m) => m.status)).toEqual(['deployed', 'deployed']);
    expect(await read(env.gameRoot, 'archive/pc/mod/skin.archive')).toBe('S');
    expect(await read(env.gameRoot, 'r6/scripts/hud.reds')).toBe('R');
  });

  it('priority decides conflicts; moveMod flips the winner; toggling restores originals', async () => {
    await env.svc.setGameRoot(G, env.gameRoot);
    const a = await env.zip('a.zip', { 'archive/pc/mod/x.archive': 'A' });
    const b = await env.zip('b.zip', { 'archive/pc/mod/x.archive': 'B' });
    await env.svc.addArchives(G, [a, b]);
    await env.svc.deploy(G);
    expect(await read(env.gameRoot, 'archive/pc/mod/x.archive')).toBe('B');

    let ov = await env.svc.overview(G);
    expect(ov.mods.map((m) => m.id)).toEqual(['b', 'a']); // top wins
    expect(ov.mods[1]!.overridden).toEqual([{ path: 'archive/pc/mod/x.archive', winner: 'b' }]);

    await env.svc.moveMod(G, 'a', 'up');
    await env.svc.deploy(G);
    expect(await read(env.gameRoot, 'archive/pc/mod/x.archive')).toBe('A');

    await env.svc.setEnabled(G, 'a', false);
    await env.svc.setEnabled(G, 'b', false);
    await env.svc.deploy(G);
    expect(await read(env.gameRoot, 'archive/pc/mod/x.archive')).toBeNull();
    ov = await env.svc.overview(G);
    expect(ov.mods.every((m) => m.status === 'off')).toBe(true);
    await expect(fs.stat(path.join(env.gameRoot, 'archive/pc/mod'))).rejects.toThrow(); // created folder removed
  });

  it('asks before replacing protected base-game files, and can restore vanilla', async () => {
    await env.svc.setGameRoot(G, env.gameRoot);
    await env.svc.addArchives(G, [await env.zip('evil.zip', { 'archive/pc/content/basegame_1.archive': 'HACKED' })]);
    const err = await env.svc.deploy(G).catch((e) => e);
    expect(err).toBeInstanceOf(ProtectedPathError);
    expect(serializeError(err)).toMatchObject({ name: 'ProtectedPathError', data: { paths: ['archive/pc/content/basegame_1.archive'] } });
    expect(await read(env.gameRoot, 'archive/pc/content/basegame_1.archive')).toBe('BASE');

    await env.svc.deploy(G, { allowProtected: true });
    expect(await read(env.gameRoot, 'archive/pc/content/basegame_1.archive')).toBe('HACKED');
    await env.svc.deploy(G, { vanilla: true });
    expect(await read(env.gameRoot, 'archive/pc/content/basegame_1.archive')).toBe('BASE');
    expect((await env.svc.overview(G)).mods[0]!.enabled).toBe(true); // flags kept
  });

  it('detects edits made outside the manager (verify + deploy guard)', async () => {
    await env.svc.setGameRoot(G, env.gameRoot);
    await env.svc.addArchives(G, [await env.zip('m.zip', { 'engine/config/platform/pc/user.ini': 'MOD' })]);
    await env.svc.deploy(G);
    expect(await env.svc.verify(G)).toEqual([]);
    await fs.writeFile(path.join(env.gameRoot, 'engine/config/platform/pc/user.ini'), 'EDITED');
    expect(await env.svc.verify(G)).toEqual([{ path: 'engine/config/platform/pc/user.ini', owner: 'm', kind: 'modified' }]);

    await env.svc.setEnabled(G, 'm', false);
    const err = await env.svc.deploy(G).catch((e) => e);
    expect(err).toBeInstanceOf(DriftError);
    expect(serializeError(err).name).toBe('DriftError');
    await env.svc.deploy(G, { onDrift: 'overwrite' });
    expect(await read(env.gameRoot, 'engine/config/platform/pc/user.ini')).toBeNull();
  });

  it('refuses to deploy while the game runs and reports it in the overview', async () => {
    await env.svc.setGameRoot(G, env.gameRoot);
    await env.svc.addArchives(G, [await env.zip('m.zip', { 'archive/pc/mod/m.archive': 'M' })]);
    env.running.value = true;
    expect((await env.svc.overview(G)).gameRunning).toBe(true);
    expect(await env.svc.deploy(G).catch((e) => e)).toBeInstanceOf(GameRunningError);
    env.running.value = false;
    await env.svc.deploy(G);
  });

  it('removeMod undeploys and deletes; archives keep unique ids', async () => {
    await env.svc.setGameRoot(G, env.gameRoot);
    const z = await env.zip('same.zip', { 'archive/pc/mod/s.archive': 'S' });
    const r = await env.svc.addArchives(G, [z, z]);
    expect(r.map((x) => x.modId)).toEqual(['same', 'same-2']);
    await env.svc.deploy(G);
    await env.svc.removeMod(G, 'same');
    await env.svc.removeMod(G, 'same-2');
    expect((await env.svc.overview(G)).mods).toEqual([]);
    expect(await read(env.gameRoot, 'archive/pc/mod/s.archive')).toBeNull();
  });

  it('serialises concurrent calls', async () => {
    await env.svc.setGameRoot(G, env.gameRoot);
    await env.svc.addArchives(G, [await env.zip('m.zip', { 'archive/pc/mod/m.archive': 'M' })]);
    const out = await Promise.all([env.svc.deploy(G), env.svc.deploy(G), env.svc.overview(G)]);
    expect(out[0]).toEqual({ writes: 1, removes: 0 });
    expect(out[1]).toEqual({ writes: 0, removes: 0 });
  });

  it('refuses to switch game folder while mods are deployed', async () => {
    await env.svc.setGameRoot(G, env.gameRoot);
    await env.svc.addArchives(G, [await env.zip('m.zip', { 'archive/pc/mod/m.archive': 'M' })]);
    await env.svc.deploy(G);
    const other = await makeEnv();
    await expect(env.svc.setGameRoot(G, other.gameRoot)).rejects.toThrow(/Restore vanilla/);
    await env.svc.deploy(G, { vanilla: true });
    await env.svc.setGameRoot(G, other.gameRoot);
  });
});

describe('Steam build tracking', () => {
  it('flags a game update until acknowledged', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mm-steam-'));
    const steam = path.join(base, 'Steam');
    const root = path.join(steam, 'steamapps', 'common', 'Cyberpunk 2077');
    const acf = path.join(steam, 'steamapps', 'appmanifest_1091500.acf');
    await fs.mkdir(path.join(steam, 'steamapps'), { recursive: true });
    await fs.writeFile(path.join(steam, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders" { "0" { "path" "${steam.replace(/\\/g, '\\\\')}" } }`);
    await fs.writeFile(acf, '"AppState" { "installdir" "Cyberpunk 2077" "buildid" "100" }');
    const platform: Platform = { ...nodePlatform(), regQuery: async (k) => (k.includes('Valve') ? steam : null), env: () => undefined };
    const env = await makeEnv(platform, root);

    const detected = (await env.svc.listGames())[0]!.detected;
    expect(detected).toEqual([{ store: 'steam', root: path.normalize(root), buildId: '100' }]);
    await env.svc.setGameRoot(G, detected[0]!.root);
    await env.svc.addArchives(G, [await env.zip('m.zip', { 'archive/pc/mod/m.archive': 'M' })]);
    await env.svc.deploy(G);
    expect((await env.svc.overview(G)).build).toEqual({ saved: '100', current: '100', changed: false });

    await fs.writeFile(acf, '"AppState" { "installdir" "Cyberpunk 2077" "buildid" "101" }');
    await env.svc.redetect();
    expect((await env.svc.overview(G)).build).toEqual({ saved: '100', current: '101', changed: true });
    await env.svc.acknowledgeBuild(G);
    expect((await env.svc.overview(G)).build.changed).toBe(false);
  });
});

describe('serializeError', () => {
  it('handles plain errors and non-errors', () => {
    expect(serializeError(new Error('x'))).toEqual({ name: 'Error', message: 'x' });
    expect(serializeError('boom')).toEqual({ name: 'Error', message: 'boom' });
  });
});
