import path from 'node:path';
import type { GameAdapter } from '@modmanager/core';
import type { Platform } from './platform.js';
import { parseVdf, vget } from './vdf.js';

export interface DetectedInstall {
  store: 'steam' | 'gog' | 'epic';
  root: string;
  /** Steam build id when known; store it in state.gameBuild to notice game updates. */
  buildId?: string;
}

/** Find installs of a game from Steam, GOG and Epic. Only folders that contain the game's exe are returned. */
export async function detectInstalls(adapter: GameAdapter, p: Platform): Promise<DetectedInstall[]> {
  const out: DetectedInstall[] = [];
  const seen = new Set<string>();
  const add = async (store: DetectedInstall['store'], root: string, buildId?: string) => {
    const n = path.normalize(root);
    if (seen.has(n.toLowerCase())) return;
    if (!(await p.exists(path.join(n, adapter.exePath)))) return;
    seen.add(n.toLowerCase());
    out.push({ store, root: n, buildId });
  };

  const steam = adapter.stores?.steam;
  if (steam) {
    const steamDirs = new Set<string>();
    const reg = await p.regQuery('HKCU\\Software\\Valve\\Steam', 'SteamPath');
    if (reg) steamDirs.add(path.normalize(reg));
    const pf86 = p.env('ProgramFiles(x86)');
    if (pf86) steamDirs.add(path.join(pf86, 'Steam'));
    steamDirs.add('C:\\Program Files (x86)\\Steam');

    const libraries = new Set<string>();
    for (const dir of steamDirs) {
      const vdf = await p.readText(path.join(dir, 'steamapps', 'libraryfolders.vdf'));
      if (vdf === null) continue;
      libraries.add(dir);
      try {
        const folders = vget(parseVdf(vdf), 'libraryfolders');
        if (typeof folders === 'object') {
          for (const entry of Object.values(folders)) {
            const lib = typeof entry === 'string' ? entry : vget(entry, 'path');
            if (typeof lib === 'string') libraries.add(path.normalize(lib));
          }
        }
      } catch {
        /* malformed vdf: fall back to the default library only */
      }
    }
    for (const lib of libraries) {
      const acf = await p.readText(path.join(lib, 'steamapps', `appmanifest_${steam.appId}.acf`));
      let installDir = steam.installDir;
      let buildId: string | undefined;
      if (acf) {
        try {
          const st = parseVdf(acf);
          const d = vget(st, 'AppState', 'installdir');
          const b = vget(st, 'AppState', 'buildid');
          if (typeof d === 'string') installDir = d;
          if (typeof b === 'string') buildId = b;
        } catch {
          /* use defaults */
        }
      }
      await add('steam', path.join(lib, 'steamapps', 'common', installDir), buildId);
    }
  }

  const gog = adapter.stores?.gog;
  if (gog) {
    for (const key of [`HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games\\${gog.id}`, `HKLM\\SOFTWARE\\GOG.com\\Games\\${gog.id}`]) {
      const root = await p.regQuery(key, 'path');
      if (root) await add('gog', root);
    }
  }

  const epic = adapter.stores?.epic;
  if (epic) {
    const manifests = path.join(p.env('ProgramData') ?? 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
    for (const name of await p.listDir(manifests)) {
      if (!name.toLowerCase().endsWith('.item')) continue;
      const text = await p.readText(path.join(manifests, name));
      if (!text) continue;
      try {
        const item = JSON.parse(text) as { DisplayName?: string; InstallLocation?: string };
        if (item.DisplayName === epic.displayName && item.InstallLocation) await add('epic', item.InstallLocation);
      } catch {
        /* skip unreadable manifest */
      }
    }
  }
  return out;
}

/** True if `root` looks like an install of this game (the exe exists). */
export async function isValidGameRoot(adapter: GameAdapter, p: Platform, root: string): Promise<boolean> {
  return p.exists(path.join(root, adapter.exePath));
}
