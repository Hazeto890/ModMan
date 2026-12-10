import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cyberpunk2077 as A, detectInstalls, parseRegOutput, parseVdf, vget, type Platform } from '../src/index.js';

const j = (...p: string[]) => path.join(...p);

function fake(files: Record<string, string>, reg: Record<string, string> = {}, env: Record<string, string> = {}): Platform {
  const all = new Set<string>();
  for (const f of Object.keys(files)) {
    let cur = f;
    while (!all.has(cur)) {
      all.add(cur);
      const up = path.dirname(cur);
      if (up === cur) break;
      cur = up;
    }
  }
  return {
    exists: async (p) => all.has(path.normalize(p)),
    readText: async (p) => files[path.normalize(p)] ?? null,
    listDir: async (p) => [...all].filter((x) => path.dirname(x) === path.normalize(p)).map((x) => path.basename(x)),
    regQuery: async (k, v) => reg[`${k}|${v}`] ?? null,
    env: (n) => env[n],
  };
}

describe('vdf', () => {
  it('parses nested keys, escapes and comments', () => {
    const v = parseVdf(`// c\n"libraryfolders" { "0" { "path" "C:\\\\Games\\\\Steam" "apps" { "1091500" "1" } } }`);
    expect(vget(v, 'libraryfolders', '0', 'path')).toBe('C:\\Games\\Steam');
    expect(vget(v, 'LibraryFolders', '0', 'apps', '1091500')).toBe('1');
  });
  it('rejects unbalanced input', () => {
    expect(() => parseVdf('"a" {')).toThrow();
    expect(() => parseVdf('}')).toThrow();
  });
});

describe('parseRegOutput', () => {
  it('extracts REG_SZ values with spaces', () => {
    const out = '\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\r\n    SteamPath    REG_SZ    c:/program files (x86)/steam\r\n';
    expect(parseRegOutput(out, 'SteamPath')).toBe('c:/program files (x86)/steam');
    expect(parseRegOutput(out, 'Missing')).toBeNull();
  });
});

describe('detectInstalls', () => {
  const steam = j('/s', 'Steam');
  const lib2 = j('/d', 'SteamLibrary');
  const exe = (root: string) => j(root, 'bin', 'x64', 'Cyberpunk2077.exe');

  it('finds Steam installs in secondary libraries with the build id', async () => {
    const root = j(lib2, 'steamapps', 'common', 'Cyberpunk 2077');
    const p = fake(
      {
        [j(steam, 'steamapps', 'libraryfolders.vdf')]: `"libraryfolders" { "0" { "path" "${steam.replace(/\\/g, '\\\\')}" } "1" { "path" "${lib2.replace(/\\/g, '\\\\')}" } }`,
        [j(lib2, 'steamapps', 'appmanifest_1091500.acf')]: '"AppState" { "appid" "1091500" "installdir" "Cyberpunk 2077" "buildid" "12345" }',
        [exe(root)]: 'x',
      },
      { 'HKCU\\Software\\Valve\\Steam|SteamPath': steam },
    );
    expect(await detectInstalls(A, p)).toEqual([{ store: 'steam', root, buildId: '12345' }]);
  });

  it('ignores libraries where the exe is missing (uninstalled leftovers)', async () => {
    const p = fake(
      {
        [j(steam, 'steamapps', 'libraryfolders.vdf')]: '"libraryfolders" { "0" { "path" "x" } }',
        [j(steam, 'steamapps', 'appmanifest_1091500.acf')]: '"AppState" { "installdir" "Cyberpunk 2077" }',
      },
      { 'HKCU\\Software\\Valve\\Steam|SteamPath': steam },
    );
    expect(await detectInstalls(A, p)).toEqual([]);
  });

  it('finds GOG via registry and Epic via manifests, de-duplicated', async () => {
    const gog = j('/g', 'Cyberpunk 2077');
    const epic = j('/e', 'Cyberpunk2077');
    const manifests = j('/pd', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
    const p = fake(
      {
        [exe(gog)]: 'x',
        [exe(epic)]: 'x',
        [j(manifests, 'a.item')]: JSON.stringify({ DisplayName: 'Cyberpunk 2077', InstallLocation: epic }),
        [j(manifests, 'b.item')]: JSON.stringify({ DisplayName: 'Other Game', InstallLocation: '/nope' }),
        [j(manifests, 'junk.item')]: '{not json',
      },
      { 'HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games\\1423049311|path': gog, 'HKLM\\SOFTWARE\\GOG.com\\Games\\1423049311|path': gog },
      { ProgramData: '/pd' },
    );
    const found = await detectInstalls(A, p);
    expect(found.map((f) => [f.store, f.root])).toEqual([['gog', gog], ['epic', epic]]);
  });
});
