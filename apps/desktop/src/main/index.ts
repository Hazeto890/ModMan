import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractArchive } from '@modmanager/core';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { METHODS, type Envelope } from '../shared/types.js';
import { ManagerService, serializeError } from './service.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Portable data folder: next to the exe when packaged, <repo>/data in development. */
function resolveDataRoot(): string {
  if (process.env.MM_DATA_DIR) return path.resolve(process.env.MM_DATA_DIR);
  if (app.isPackaged) return path.join(process.env.PORTABLE_EXECUTABLE_DIR ?? path.dirname(process.execPath), 'data');
  return path.resolve(app.getAppPath(), '../../data');
}

const dataRoot = resolveDataRoot();
// Keep Electron's own cache/cookies inside the portable folder too (must be set before "ready").
app.setPath('userData', path.join(dataRoot, 'electron'));

if (!app.requestSingleInstanceLock()) {
  // Two instances writing the same state.json would be dangerous.
  app.quit();
} else {
  void start();
}

async function start() {
  const service = new ManagerService({ dataRoot });
  let win: BrowserWindow | null = null;

  const handlers: Record<string, (...args: any[]) => Promise<unknown>> = {
    listGames: () => service.listGames(),
    redetect: () => service.redetect(),
    setGameRoot: (g: string, r: string) => service.setGameRoot(g, r),
    overview: (g: string) => service.overview(g),
    addArchives: (g: string, p: string[]) => service.addArchives(g, p),
    setEnabled: (g: string, m: string, e: boolean) => service.setEnabled(g, m, e),
    moveMod: (g: string, m: string, d: 'up' | 'down') => service.moveMod(g, m, d),
    removeMod: (g: string, m: string) => service.removeMod(g, m),
    deploy: (g: string, o?: object) => service.deploy(g, o),
    verify: (g: string) => service.verify(g),
    acknowledgeBuild: (g: string) => service.acknowledgeBuild(g),
    setAutoApply: (v: boolean) => service.setAutoApply(v),
    pickArchives: async () => {
      const r = await dialog.showOpenDialog(win!, {
        title: 'Add mod archives',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Mod archives', extensions: ['zip', '7z', 'rar'] }, { name: 'All files', extensions: ['*'] }],
      });
      return r.canceled ? [] : r.filePaths;
    },
    pickFolder: async () => {
      const r = await dialog.showOpenDialog(win!, { title: 'Select the game folder', properties: ['openDirectory'] });
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    openPath: async (p: string) => {
      const err = await shell.openPath(String(p));
      if (err) throw new Error(err);
    },
    openExternal: async (url: string) => {
      if (!/^https:\/\//i.test(String(url))) throw new Error('Only https links can be opened.');
      await shell.openExternal(url);
    },
  };
  for (const m of METHODS) if (!handlers[m]) throw new Error(`Missing IPC handler: ${m}`);

  ipcMain.handle('mm:invoke', async (_event, method: string, ...args: unknown[]): Promise<Envelope<unknown>> => {
    const h = Object.hasOwn(handlers, method) ? handlers[method] : undefined;
    if (!h) return { ok: false, error: { name: 'Error', message: `Unknown method: ${method}` } };
    try {
      return { ok: true, value: await h(...args) };
    } catch (e) {
      return { ok: false, error: serializeError(e) };
    }
  });

  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.on('window-all-closed', () => app.quit());

  await app.whenReady();
  win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 800,
    minHeight: 520,
    title: 'Mod Manager',
    backgroundColor: '#14161a',
    webPreferences: {
      preload: path.join(here, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  // The app only ever shows its own page: block navigation and new windows.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await win.loadFile(path.join(here, '../renderer/index.html'));

  if (process.env.MM_SMOKE) {
    // Headless self-test: renderer mounted + preload bridge + IPC round trip.
    const out = await win.webContents.executeJavaScript(`(async () => {
      await new Promise((r) => setTimeout(r, 500));
      const games = await window.api.listGames();
      return JSON.stringify({ rootChildren: document.getElementById('root').children.length, title: document.title, games, text: document.body.innerText.slice(0, 200) });
    })()`);
    // Also prove the bundled 7-Zip works from inside the packaged app (tiny stored zip: hello.txt = "hi").
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mm-smoke-'));
    let extract = 'fail';
    try {
      await fs.writeFile(path.join(tmp, 't.zip'), Buffer.from('UEsDBBQAAAAAAAAAIQCsKpPYAgAAAAIAAAAJAAAAaGVsbG8udHh0aGlQSwECFAAUAAAAAAAAACEArCqT2AIAAAACAAAACQAAAAAAAAAAAAAAAAAAAAAAaGVsbG8udHh0UEsFBgAAAAABAAEANwAAACkAAAAAAA==', 'base64'));
      await extractArchive(path.join(tmp, 't.zip'), path.join(tmp, 'out'));
      extract = await fs.readFile(path.join(tmp, 'out', 'hello.txt'), 'utf8');
    } catch (e) {
      extract = 'fail: ' + (e as Error).message;
    }
    const report = ['SMOKE-EXTRACT ' + extract, 'SMOKE ' + out];
    report.forEach((l) => console.log(l));
    // GUI executables on Windows have no console, so CI reads the report from a file instead.
    if (process.env.MM_SMOKE_OUT) fs.writeFile(process.env.MM_SMOKE_OUT, report.join('\n')).catch(() => undefined);
    if (process.env.MM_SHOT) {
      const img = await win.webContents.capturePage();
      (await import('node:fs')).writeFileSync(process.env.MM_SHOT, img.toPNG());
    }
    await new Promise((r) => setTimeout(r, 300));
    app.exit(0);
  }
}
