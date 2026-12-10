import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  deploy, extractArchive, findMissingRequirements, installArchive, loadState, UnsupportedArchiveError,
} from '../src/index.js';
import { makeEnv, snapshot, writeTree } from './helpers.js';
import { miniAdapter as A } from './mini-adapter.js';
import { buildZip } from './zip.js';

const require = createRequire(import.meta.url);
const sevenZip: string = require('7zip-bin').path7za;

async function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'mm-ex-'));
}

describe('extractArchive', () => {
  it('extracts zip', async () => {
    const d = await tmp();
    await fs.writeFile(path.join(d, 'a.zip'), buildZip({ 'x/y.txt': 'hello', 'z.txt': 'z' }));
    await extractArchive(path.join(d, 'a.zip'), path.join(d, 'out'));
    expect(await snapshot(path.join(d, 'out'))).toMatchObject({ 'x/y.txt': 'hello', 'z.txt': 'z' });
  });

  it('extracts 7z (detected by content, not extension)', async () => {
    const d = await tmp();
    await writeTree(path.join(d, 'src'), { 'a/b.txt': 'seven' });
    try { await fs.chmod(sevenZip, 0o755); } catch { /* ignore */ }
    execFileSync(sevenZip, ['a', path.join(d, 'archive.bin'), '-t7z', path.join(d, 'src', '*')], { stdio: 'ignore' });
    await extractArchive(path.join(d, 'archive.bin'), path.join(d, 'out'));
    expect((await snapshot(path.join(d, 'out')))['a/b.txt']).toBe('seven');
  });

  it('gives clear errors for rar and garbage', async () => {
    const d = await tmp();
    await fs.writeFile(path.join(d, 'a.rar'), Buffer.from('Rar!\x1a\x07\x00rest'));
    await fs.writeFile(path.join(d, 'junk.zip'), 'not an archive at all');
    await expect(extractArchive(path.join(d, 'a.rar'), path.join(d, 'o1'))).rejects.toThrow(/RAR/);
    await expect(extractArchive(path.join(d, 'junk.zip'), path.join(d, 'o2'))).rejects.toBeInstanceOf(UnsupportedArchiveError);
  });

  it('never writes outside the destination (zip-slip)', async () => {
    const d = await tmp();
    await fs.writeFile(path.join(d, 'evil.zip'), buildZip({ '../evil.txt': 'pwned', '../../evil2.txt': 'pwned', 'ok.txt': 'ok' }));
    await extractArchive(path.join(d, 'evil.zip'), path.join(d, 'sub', 'out')).catch(() => undefined);
    await expect(fs.stat(path.join(d, 'sub', 'evil.txt'))).rejects.toThrow();
    await expect(fs.stat(path.join(d, 'evil.txt'))).rejects.toThrow();
    await expect(fs.stat(path.join(d, 'evil2.txt'))).rejects.toThrow();
  });
});

describe('installArchive', () => {
  it('extracts, maps onto the game, records requirements, deploys and undoes cleanly', async () => {
    const env = await makeEnv({ 'bin/game.exe': 'EXE' });
    const vanilla = await snapshot(env.ctx.gameRoot);
    const zip = path.join(env.base, 'fancy.zip');
    await fs.writeFile(zip, buildZip({
      'Fancy-1.0/scripts/fancy.script': 'S',
      'Fancy-1.0/archive/mods/fancy.pak': 'P',
      'Fancy-1.0/readme.txt': 'read me',
    }));

    const res = await installArchive(env.ctx, A, { id: 'fancy', name: 'Fancy', archivePath: zip, enabled: true });
    expect(res.strategy).toBe('known-root');
    expect(res.mod.files.map((f) => f.path).sort()).toEqual(['archive/mods/fancy.pak', 'scripts/fancy.script']);
    expect(res.mod.requires).toEqual(['loader']);
    await expect(fs.stat(path.join(env.ctx.dataDir, 'tmp', 'fancy'))).rejects.toThrow(); // scratch cleaned

    expect(await findMissingRequirements(env.ctx, A)).toEqual([
      { modId: 'fancy', framework: 'loader', frameworkName: 'Loader', url: undefined },
    ]);
    await deploy(env.ctx);
    expect((await snapshot(env.ctx.gameRoot))['scripts/fancy.script']).toBe('S');

    // Install the framework -> requirement satisfied.
    await fs.writeFile(path.join(env.ctx.gameRoot, 'bin/loader.dll'), 'DLL');
    expect(await findMissingRequirements(env.ctx, A)).toEqual([]);
    await fs.rm(path.join(env.ctx.gameRoot, 'bin/loader.dll'));

    await deploy(env.ctx, { vanilla: true });
    expect(await snapshot(env.ctx.gameRoot)).toEqual(vanilla);
  });

  it('a framework mod enabled in the manager satisfies the requirement before deploy', async () => {
    const env = await makeEnv({ 'bin/game.exe': 'EXE' });
    await fs.writeFile(path.join(env.base, 'loader.zip'), buildZip({ 'bin/loader.dll': 'DLL' }));
    await fs.writeFile(path.join(env.base, 'm.zip'), buildZip({ 'scripts/m.script': 'S' }));
    await installArchive(env.ctx, A, { id: 'loader', name: 'Loader', archivePath: path.join(env.base, 'loader.zip'), enabled: true });
    await installArchive(env.ctx, A, { id: 'm', name: 'M', archivePath: path.join(env.base, 'm.zip'), enabled: true });
    expect(await findMissingRequirements(env.ctx, A)).toEqual([]);
    expect((await loadState(env.ctx)).mods['loader']!.requires).toBeUndefined();
  });

  it('leaves no trace when the layout is unrecognised', async () => {
    const env = await makeEnv({ 'bin/game.exe': 'EXE' });
    await fs.writeFile(path.join(env.base, 'bad.zip'), buildZip({ 'notes.txt': 'x' }));
    await expect(installArchive(env.ctx, A, { id: 'bad', name: 'Bad', archivePath: path.join(env.base, 'bad.zip') })).rejects.toThrow();
    expect((await loadState(env.ctx)).mods).toEqual({});
    await expect(fs.stat(path.join(env.ctx.dataDir, 'tmp', 'bad'))).rejects.toThrow();
  });
});
