import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { deploy, findMissingRequirements, installArchive, setEnabled, type Context } from '@modmanager/core';
import { cyberpunk2077 as A } from '../src/index.js';
import { buildZip } from '../../core/test/zip.js';

async function snap(root: string, base = root): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const e of await fs.readdir(root, { withFileTypes: true })) {
    const full = path.join(root, e.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (e.isDirectory()) { out[rel + '/'] = null; Object.assign(out, await snap(full, base)); }
    else out[rel] = await fs.readFile(full, 'utf8');
  }
  return out;
}

describe('Cyberpunk end to end', () => {
  it('installs zips, warns about missing frameworks, protects base files, restores vanilla', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mm-cp-'));
    const gameRoot = path.join(base, 'game');
    await fs.mkdir(path.join(gameRoot, 'bin/x64'), { recursive: true });
    await fs.mkdir(path.join(gameRoot, 'archive/pc/content'), { recursive: true });
    await fs.writeFile(path.join(gameRoot, 'bin/x64/Cyberpunk2077.exe'), 'EXE');
    await fs.writeFile(path.join(gameRoot, 'archive/pc/content/basegame_1.archive'), 'BASE');
    const ctx: Context = { gameRoot, dataDir: path.join(base, 'data'), protectedPaths: A.protectedPaths };
    const vanilla = await snap(gameRoot);

    const z = (name: string, entries: Record<string, string>) => fs.writeFile(path.join(base, name), buildZip(entries)).then(() => path.join(base, name));
    const skin = await z('skin.zip', { 'Skin v3/archive/pc/mod/skin.archive': 'S', 'Skin v3/archive/pc/mod/skin.archive.xl': 'X', 'Skin v3/Readme.txt': 'hi' });
    const hud = await z('hud.zip', { 'hud.reds': 'R' });
    const evil = await z('evil.zip', { 'archive/pc/content/basegame_1.archive': 'HACKED' });

    await installArchive(ctx, A, { id: 'skin', name: 'Skin', archivePath: skin, enabled: true });
    await installArchive(ctx, A, { id: 'hud', name: 'HUD', archivePath: hud, enabled: true });
    await installArchive(ctx, A, { id: 'evil', name: 'Evil', archivePath: evil, enabled: true });

    expect((await findMissingRequirements(ctx, A)).map((m) => `${m.modId}:${m.framework}`).sort()).toEqual(['hud:redscript', 'skin:archivexl']);

    await expect(deploy(ctx)).rejects.toThrow(/Protected/);
    expect((await snap(gameRoot))['archive/pc/content/basegame_1.archive']).toBe('BASE');

    await setEnabled(ctx, 'evil', false);
    await deploy(ctx);
    const files = await snap(gameRoot);
    expect(files['archive/pc/mod/skin.archive']).toBe('S');
    expect(files['archive/pc/mod/skin.archive.xl']).toBe('X');
    expect(files['r6/scripts/hud.reds']).toBe('R');
    expect(files['Readme.txt']).toBeUndefined();

    await deploy(ctx, { vanilla: true });
    expect(await snap(gameRoot)).toEqual(vanilla);
  });
});
