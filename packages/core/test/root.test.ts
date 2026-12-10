import { describe, expect, it } from 'vitest';
import { detectRoot, inferRequirements, UnrecognizedLayoutError } from '../src/index.js';
import { miniAdapter as A } from './mini-adapter.js';

const tos = (r: ReturnType<typeof detectRoot>) => r.mappings.map((m) => m.to).sort();

describe('detectRoot', () => {
  it('uses archive-top-level game folders as-is', () => {
    const r = detectRoot(['archive/mods/a.pak', 'scripts/x.script'], A);
    expect(r.strategy).toBe('known-root');
    expect(r.prefix).toBe('');
    expect(tos(r)).toEqual(['archive/mods/a.pak', 'scripts/x.script']);
  });

  it('strips a wrapper folder and skips files outside game folders', () => {
    const r = detectRoot(['Cool Mod v1.2/archive/mods/a.pak', 'Cool Mod v1.2/readme.txt', 'Cool Mod v1.2/Docs/pic.png'], A);
    expect(r.prefix).toBe('Cool Mod v1.2');
    expect(tos(r)).toEqual(['archive/mods/a.pak']);
    expect(r.skipped.map((s) => s.path).sort()).toEqual(['Cool Mod v1.2/Docs/pic.png', 'Cool Mod v1.2/readme.txt']);
  });

  it('is case-insensitive about game folders but keeps original casing', () => {
    const r = detectRoot(['X/Archive/Mods/A.pak'], A);
    expect(tos(r)).toEqual(['Archive/Mods/A.pak']);
  });

  it('prefers the shallowest prefix on ties (nested "scripts" folders)', () => {
    const r = detectRoot(['scripts/mymod/scripts/deep.script'], A);
    expect(r.prefix).toBe('');
    expect(tos(r)).toEqual(['scripts/mymod/scripts/deep.script']);
  });

  it('places loose files by extension and drops wrapper folders', () => {
    const r = detectRoot(['mod-1.0/a.pak', 'mod-1.0/b.script', 'mod-1.0/readme.txt'], A);
    expect(r.strategy).toBe('loose-files');
    expect(tos(r)).toEqual(['archive/mods/a.pak', 'scripts/b.script']);
    expect(r.skipped.map((s) => s.path)).toEqual(['mod-1.0/readme.txt']);
  });

  it('ignores junk files', () => {
    const r = detectRoot(['__MACOSX/archive/mods/._a.pak', 'archive/mods/a.pak', 'Thumbs.db'], A);
    expect(tos(r)).toEqual(['archive/mods/a.pak']);
  });

  it('throws when nothing can be placed', () => {
    expect(() => detectRoot(['notes.txt', 'img/pic.png'], A)).toThrow(UnrecognizedLayoutError);
    expect(() => detectRoot([], A)).toThrow(UnrecognizedLayoutError);
  });

  it('throws when two loose files collide', () => {
    expect(() => detectRoot(['one/a.pak', 'two/a.pak'], A)).toThrow(UnrecognizedLayoutError);
  });

  it('rejects unsafe archive paths', () => {
    expect(() => detectRoot(['../evil.pak'], A)).toThrow();
  });
});

describe('inferRequirements', () => {
  it('infers from path rules and never requires itself', () => {
    expect(inferRequirements(A, ['scripts/a.script'])).toEqual(['loader']);
    expect(inferRequirements(A, ['archive/mods/a.pak'])).toEqual([]);
    expect(inferRequirements(A, ['scripts/a.script', 'bin/loader.dll'])).toEqual([]);
  });
});
