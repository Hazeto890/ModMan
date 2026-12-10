import { describe, expect, it } from 'vitest';
import { detectRoot, inferRequirements } from '@modmanager/core';
import { adapters, cyberpunk2077 as A } from '../src/index.js';

const to = (files: string[]) => detectRoot(files, A).mappings.map((m) => m.to).sort();

describe('cyberpunk2077 root detection', () => {
  it('standard archive mod', () => {
    expect(to(['archive/pc/mod/foo.archive'])).toEqual(['archive/pc/mod/foo.archive']);
  });
  it('wrapped in a versioned folder, with docs', () => {
    const r = detectRoot(['Foo-1.2/archive/pc/mod/foo.archive', 'Foo-1.2/Readme.txt', 'Foo-1.2/preview.jpg'], A);
    expect(r.prefix).toBe('Foo-1.2');
    expect(r.mappings.map((m) => m.to)).toEqual(['archive/pc/mod/foo.archive']);
  });
  it('CET mod folder', () => {
    const f = ['Some Mod/bin/x64/plugins/cyber_engine_tweaks/mods/foo/init.lua', 'Some Mod/bin/x64/plugins/cyber_engine_tweaks/mods/foo/data.json'];
    expect(to(f)).toEqual(['bin/x64/plugins/cyber_engine_tweaks/mods/foo/data.json', 'bin/x64/plugins/cyber_engine_tweaks/mods/foo/init.lua']);
  });
  it('RED4ext plugin + redscript + tweaks in one archive', () => {
    const f = ['red4ext/plugins/Foo/Foo.dll', 'r6/scripts/Foo/Foo.reds', 'r6/tweaks/Foo/Foo.yaml'];
    expect(to(f)).toEqual([...f].sort());
    expect(inferRequirements(A, f)).toEqual(['redscript', 'red4ext', 'tweakxl'].sort());
  });
  it('loose .archive and .xl files go to archive/pc/mod', () => {
    const r = detectRoot(['Skin v2/skin.archive', 'Skin v2/skin.archive.xl', 'Skin v2/notes.txt'], A);
    expect(r.strategy).toBe('loose-files');
    expect(r.mappings.map((m) => m.to).sort()).toEqual(['archive/pc/mod/skin.archive', 'archive/pc/mod/skin.archive.xl']);
    expect(inferRequirements(A, r.mappings.map((m) => m.to))).toEqual(['archivexl']);
  });
  it('loose reds script', () => {
    expect(to(['hud.reds'])).toEqual(['r6/scripts/hud.reds']);
  });
  it('REDmod layout', () => {
    expect(to(['mods/MyMod/info.json', 'mods/MyMod/archives/a.archive'])).toEqual(['mods/MyMod/archives/a.archive', 'mods/MyMod/info.json']);
  });
  it('framework archives do not require themselves', () => {
    const f = ['red4ext/RED4ext.dll', 'red4ext/plugins/Foo/Foo.dll'];
    expect(inferRequirements(A, f)).toEqual([]);
  });
  it('adapter protects the exe and base-game archives', () => {
    expect(A.protectedPaths).toContain('archive/pc/content/');
    expect(adapters['cyberpunk2077']).toBe(A);
  });
});
