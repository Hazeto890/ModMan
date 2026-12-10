import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  atomicWriteFile, deploy, DriftError, findDrift, findMissingRequirements, GameRunningError, installArchive, loadState,
  pathKey, plan, desiredOwners, ProtectedPathError, removeMod, saveState, setEnabled, UnrecognizedLayoutError,
  UnsupportedArchiveError, UnsafePathError, exists, type Context, type GameAdapter,
} from '@modmanager/core';
import { adapters as bundledAdapters, detectInstalls, isValidGameRoot, nodePlatform, type DetectedInstall, type Platform } from '@modmanager/games';
import type {
  AddResult, DeployOptions, DriftView, ErrorInfo, GameSummary, ModView, Overview,
} from '../shared/types.js';

export interface ServiceDeps {
  /** The portable data folder (settings.json + games/<id>/...). */
  dataRoot: string;
  platform?: Platform;
  adapters?: Record<string, GameAdapter>;
  isProcessRunning?: (exeName: string) => Promise<boolean>;
}

interface Settings {
  autoApply: boolean;
  games: Record<string, { gameRoot?: string }>;
}

export function serializeError(e: unknown): ErrorInfo {
  if (e instanceof DriftError) return { name: 'DriftError', message: e.message, data: { drifted: e.drifted } };
  if (e instanceof ProtectedPathError) return { name: 'ProtectedPathError', message: e.message, data: { paths: e.paths } };
  if (e instanceof GameRunningError) return { name: 'GameRunningError', message: e.message };
  if (e instanceof UnrecognizedLayoutError) return { name: 'UnrecognizedLayoutError', message: e.message, data: { files: e.files.slice(0, 50) } };
  if (e instanceof UnsupportedArchiveError) return { name: 'UnsupportedArchiveError', message: e.message };
  if (e instanceof UnsafePathError) return { name: 'UnsafePathError', message: e.message };
  if (e instanceof Error) return { name: 'Error', message: e.message };
  return { name: 'Error', message: String(e) };
}

export function windowsProcessRunning(exeName: string): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', `IMAGENAME eq ${exeName}`, '/NH', '/FO', 'CSV'], { windowsHide: true }, (err, stdout) =>
      resolve(!err && stdout.toLowerCase().includes(`"${exeName.toLowerCase()}"`)),
    );
  });
}

const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '').replace(/-+$/, '').slice(0, 60) || 'mod';

export class ManagerService {
  private settings: Settings = { autoApply: true, games: {} };
  private loaded: Promise<void> | undefined;
  private detected = new Map<string, DetectedInstall[]>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly platform: Platform;
  private readonly adapters: Record<string, GameAdapter>;
  private readonly running: (exe: string) => Promise<boolean>;

  constructor(private readonly deps: ServiceDeps) {
    this.platform = deps.platform ?? nodePlatform();
    this.adapters = deps.adapters ?? bundledAdapters;
    this.running = deps.isProcessRunning ?? windowsProcessRunning;
  }

  // ---- plumbing -----------------------------------------------------------------------------

  /** One operation at a time: prevents two deploys (or a toggle during a deploy) from interleaving. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private settingsFile = () => path.join(this.deps.dataRoot, 'settings.json');

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const raw = JSON.parse(await fs.readFile(this.settingsFile(), 'utf8')) as Partial<Settings>;
        this.settings = { autoApply: raw.autoApply ?? true, games: raw.games ?? {} };
      } catch {
        /* first run or unreadable: defaults */
      }
    })();
    return this.loaded;
  }

  private saveSettings() {
    return atomicWriteFile(this.settingsFile(), JSON.stringify(this.settings, null, 2));
  }

  private adapter(gameId: string): GameAdapter {
    const a = this.adapters[gameId];
    if (!a) throw new Error(`Unknown game: ${gameId}`);
    return a;
  }

  private async detect(gameId: string): Promise<DetectedInstall[]> {
    let d = this.detected.get(gameId);
    if (!d) {
      d = await detectInstalls(this.adapter(gameId), this.platform).catch(() => []);
      this.detected.set(gameId, d);
    }
    return d;
  }

  private async context(gameId: string): Promise<{ ctx: Context; adapter: GameAdapter }> {
    await this.load();
    const adapter = this.adapter(gameId);
    const gameRoot = this.settings.games[gameId]?.gameRoot;
    if (!gameRoot) throw new Error('No game folder selected yet.');
    const exe = path.basename(adapter.exePath);
    return {
      adapter,
      ctx: {
        gameRoot,
        dataDir: path.join(this.deps.dataRoot, 'games', gameId),
        protectedPaths: adapter.protectedPaths,
        isGameRunning: () => this.running(exe),
      },
    };
  }

  private async currentBuild(gameId: string, root: string): Promise<string | undefined> {
    const n = path.normalize(root).toLowerCase();
    return (await this.detect(gameId)).find((d) => path.normalize(d.root).toLowerCase() === n)?.buildId;
  }

  // ---- games ----------------------------------------------------------------------------------

  async listGames(): Promise<GameSummary[]> {
    await this.load();
    return Promise.all(
      Object.values(this.adapters).map(async (a) => ({
        id: a.id,
        name: a.name,
        gameRoot: this.settings.games[a.id]?.gameRoot ?? null,
        detected: (await this.detect(a.id)).map((d) => ({ store: d.store, root: d.root, buildId: d.buildId })),
      })),
    );
  }

  redetect(): Promise<GameSummary[]> {
    this.detected.clear();
    return this.listGames();
  }

  setGameRoot(gameId: string, root: string): Promise<void> {
    return this.serial(async () => {
      await this.load();
      const adapter = this.adapter(gameId);
      const clean = path.normalize(root);
      if (!(await isValidGameRoot(adapter, this.platform, clean))) {
        throw new Error(`That folder doesn't look like ${adapter.name}: ${adapter.exePath} was not found inside it.`);
      }
      const old = this.settings.games[gameId]?.gameRoot;
      if (old && path.normalize(old).toLowerCase() !== clean.toLowerCase()) {
        const state = await loadState({ gameRoot: old, dataDir: path.join(this.deps.dataRoot, 'games', gameId) });
        if (Object.keys(state.deployed).length) {
          throw new Error('Mods are still deployed to the current game folder. Use "Restore vanilla" first, then switch folders.');
        }
      }
      this.settings.games[gameId] = { gameRoot: clean };
      await this.saveSettings();
    });
  }

  async setAutoApply(value: boolean): Promise<void> {
    return this.serial(async () => {
      await this.load();
      this.settings.autoApply = !!value;
      await this.saveSettings();
    });
  }

  // ---- overview -----------------------------------------------------------------------------

  overview(gameId: string): Promise<Overview> {
    return this.serial(async () => {
      const { ctx, adapter } = await this.context(gameId);
      const state = await loadState(ctx);
      const ops = plan(state);
      const desired = desiredOwners(state);
      const missing = await findMissingRequirements(ctx, adapter);
      const missingSet = new Set(missing.map((m) => `${m.modId}:${m.framework}`));
      const pendingMods = new Set(ops.flatMap((o) => (o.type === 'write' ? [o.modId] : [])));
      const deployedOwners = new Set(Object.values(state.deployed).map((d) => d.owner));

      const mods: ModView[] = Object.values(state.mods)
        .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
        .map((m) => {
          const status: ModView['status'] = m.enabled
            ? pendingMods.has(m.id) ? 'pending' : 'deployed'
            : deployedOwners.has(m.id) ? 'pending' : 'off';
          const overridden = m.enabled
            ? m.files.flatMap((f) => {
                const w = desired.get(pathKey(f.path));
                return w && w.modId !== m.id ? [{ path: f.path, winner: w.modId }] : [];
              })
            : [];
          return {
            id: m.id,
            name: m.name,
            version: m.version,
            enabled: m.enabled,
            priority: m.priority,
            status,
            fileCount: m.files.length,
            files: m.files.slice(0, 300).map((f) => f.path),
            requires: (m.requires ?? []).flatMap((id) => {
              const fw = adapter.frameworks.find((x) => x.id === id);
              return fw ? [{ id, name: fw.name, url: fw.url, missing: missingSet.has(`${m.id}:${id}`) }] : [];
            }),
            overridden: overridden.slice(0, 100),
          };
        });

      const current = await this.currentBuild(gameId, ctx.gameRoot);
      return {
        gameId,
        gameName: adapter.name,
        gameRoot: ctx.gameRoot,
        dataDir: ctx.dataDir,
        mods,
        pending: {
          writes: ops.filter((o) => o.type === 'write').length,
          removes: ops.filter((o) => o.type === 'remove').length,
          ops: ops.slice(0, 200).map((o) => ({ type: o.type, path: o.path, modId: o.type === 'write' ? o.modId : undefined })),
        },
        missing: missing.map((m) => ({
          modId: m.modId,
          modName: state.mods[m.modId]?.name ?? m.modId,
          framework: m.framework,
          frameworkName: m.frameworkName,
          url: m.url,
        })),
        build: { saved: state.gameBuild, current, changed: !!state.gameBuild && !!current && state.gameBuild !== current },
        gameRunning: await this.running(path.basename(adapter.exePath)),
        settings: { autoApply: this.settings.autoApply },
      };
    });
  }

  // ---- mods -----------------------------------------------------------------------------------

  addArchives(gameId: string, paths: string[]): Promise<AddResult[]> {
    return this.serial(async () => {
      const { ctx, adapter } = await this.context(gameId);
      const results: AddResult[] = [];
      for (const src of paths) {
        const created: string[] = [];
        try {
          const state = await loadState(ctx);
          const base = path.basename(src, path.extname(src));
          let id = slug(base);
          for (let n = 2; state.mods[id]; n++) id = `${slug(base)}-${n}`;

          // Keep a copy of the archive inside the portable folder.
          const dlDir = path.join(ctx.dataDir, 'downloads');
          await fs.mkdir(dlDir, { recursive: true });
          let archive = path.resolve(src);
          if (path.dirname(archive).toLowerCase() !== path.resolve(dlDir).toLowerCase()) {
            let dest = path.join(dlDir, path.basename(src));
            for (let n = 2; await exists(dest); n++) dest = path.join(dlDir, `${base} (${n})${path.extname(src)}`);
            await fs.copyFile(src, dest);
            created.push(dest);
            archive = dest;
          }

          const r = await installArchive(ctx, adapter, { id, name: base, archivePath: archive, enabled: true });
          results.push({
            path: src, ok: true, modId: r.mod.id, name: r.mod.name, strategy: r.strategy,
            fileCount: r.mod.files.length, skipped: r.skipped.length, requires: r.mod.requires ?? [],
          });
        } catch (e) {
          for (const f of created) await fs.rm(f, { force: true });
          results.push({ path: src, ok: false, error: serializeError(e) });
        }
      }
      return results;
    });
  }

  setEnabled(gameId: string, modId: string, enabled: boolean): Promise<void> {
    return this.serial(async () => setEnabled((await this.context(gameId)).ctx, modId, enabled));
  }

  /** "up" = higher priority (wins conflicts). Renumbers priorities 1..n so they stay distinct. */
  moveMod(gameId: string, modId: string, direction: 'up' | 'down'): Promise<void> {
    return this.serial(async () => {
      const { ctx } = await this.context(gameId);
      const state = await loadState(ctx);
      const order = Object.values(state.mods).sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
      const i = order.findIndex((m) => m.id === modId);
      if (i < 0) throw new Error(`Unknown mod: ${modId}`);
      const j = direction === 'up' ? i + 1 : i - 1;
      if (j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j]!, order[i]!];
      order.forEach((m, k) => (m.priority = k + 1));
      await saveState(ctx, state);
    });
  }

  removeMod(gameId: string, modId: string): Promise<void> {
    return this.serial(async () => removeMod((await this.context(gameId)).ctx, modId));
  }

  // ---- deploy / verify ----------------------------------------------------------------------

  deploy(gameId: string, opts: DeployOptions = {}): Promise<{ writes: number; removes: number }> {
    return this.serial(async () => {
      const { ctx } = await this.context(gameId);
      const ops = await deploy(ctx, opts);
      const state = await loadState(ctx);
      const current = await this.currentBuild(gameId, ctx.gameRoot);
      if (!state.gameBuild && current) {
        state.gameBuild = current;
        await saveState(ctx, state);
      }
      return { writes: ops.filter((o) => o.type === 'write').length, removes: ops.filter((o) => o.type === 'remove').length };
    });
  }

  verify(gameId: string): Promise<DriftView[]> {
    return this.serial(async () => {
      const { ctx } = await this.context(gameId);
      return findDrift(ctx, await loadState(ctx));
    });
  }

  acknowledgeBuild(gameId: string): Promise<void> {
    return this.serial(async () => {
      const { ctx } = await this.context(gameId);
      const state = await loadState(ctx);
      state.gameBuild = await this.currentBuild(gameId, ctx.gameRoot);
      await saveState(ctx, state);
    });
  }
}
