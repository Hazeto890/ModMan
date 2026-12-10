import { describe, expect, it } from 'vitest';
import { normalizeRel, pathKey, resolveInside, UnsafePathError } from '../src/index.js';

describe('paths', () => {
  it('normalises separators and dots', () => {
    expect(normalizeRel('.\\archive\\pc\\mod//a.archive')).toBe('archive/pc/mod/a.archive');
  });
  it('rejects traversal, absolute paths and drive letters', () => {
    for (const bad of ['../x', 'a/../../x', '/etc/passwd', 'C:\\Windows\\x', 'C:x', '', '.', 'a/b?.txt', 'a/b.', 'a\0b']) {
      expect(() => normalizeRel(bad), bad).toThrow(UnsafePathError);
    }
  });
  it('keys are case-insensitive', () => {
    expect(pathKey('Archive/PC/Mod.archive')).toBe(pathKey('archive/pc/mod.ARCHIVE'));
  });
  it('resolveInside stays inside root', () => {
    expect(resolveInside('/game', 'a/b.txt').replace(/\\/g, '/')).toMatch(/\/game\/a\/b\.txt$/);
    expect(() => resolveInside('/game', '../x')).toThrow(UnsafePathError);
  });
});
