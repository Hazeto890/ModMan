// Types and channel list shared by main, preload and renderer. No runtime imports allowed here.

export interface DetectedInstallView {
  store: string;
  root: string;
  buildId?: string;
}

export interface GameSummary {
  id: string;
  name: string;
  gameRoot: string | null;
  detected: DetectedInstallView[];
}

export type ModStatus = 'deployed' | 'pending' | 'off';

export interface ModView {
  id: string;
  name: string;
  version?: string;
  enabled: boolean;
  priority: number;
  status: ModStatus;
  fileCount: number;
  /** First 300 files (game-relative). */
  files: string[];
  requires: { id: string; name: string; url?: string; missing: boolean }[];
  /** Files of this mod that a higher-priority enabled mod replaces. */
  overridden: { path: string; winner: string }[];
}

export interface PendingOp {
  type: 'write' | 'remove';
  path: string;
  modId?: string;
}

export interface Overview {
  gameId: string;
  gameName: string;
  gameRoot: string;
  dataDir: string;
  mods: ModView[];
  pending: { writes: number; removes: number; ops: PendingOp[] };
  missing: { modId: string; modName: string; framework: string; frameworkName: string; url?: string }[];
  build: { saved?: string; current?: string; changed: boolean };
  gameRunning: boolean;
  settings: { autoApply: boolean };
}

export interface DeployOptions {
  vanilla?: boolean;
  onDrift?: 'abort' | 'overwrite';
  allowProtected?: boolean;
}

export interface DriftView {
  path: string;
  owner: string;
  kind: 'missing' | 'modified';
}

export interface AddResult {
  path: string;
  ok: boolean;
  modId?: string;
  name?: string;
  strategy?: string;
  fileCount?: number;
  skipped?: number;
  requires?: string[];
  error?: ErrorInfo;
}

export interface ErrorInfo {
  name: string;
  message: string;
  data?: unknown;
}

export type Envelope<T> = { ok: true; value: T } | { ok: false; error: ErrorInfo };

export interface Api {
  listGames(): Promise<GameSummary[]>;
  redetect(): Promise<GameSummary[]>;
  setGameRoot(gameId: string, root: string): Promise<void>;
  overview(gameId: string): Promise<Overview>;
  addArchives(gameId: string, paths: string[]): Promise<AddResult[]>;
  setEnabled(gameId: string, modId: string, enabled: boolean): Promise<void>;
  moveMod(gameId: string, modId: string, direction: 'up' | 'down'): Promise<void>;
  removeMod(gameId: string, modId: string): Promise<void>;
  deploy(gameId: string, opts?: DeployOptions): Promise<{ writes: number; removes: number }>;
  verify(gameId: string): Promise<DriftView[]>;
  acknowledgeBuild(gameId: string): Promise<void>;
  setAutoApply(value: boolean): Promise<void>;
  pickArchives(): Promise<string[]>;
  pickFolder(): Promise<string | null>;
  openPath(p: string): Promise<void>;
  openExternal(url: string): Promise<void>;
}

export const METHODS = [
  'listGames', 'redetect', 'setGameRoot', 'overview', 'addArchives', 'setEnabled', 'moveMod', 'removeMod',
  'deploy', 'verify', 'acknowledgeBuild', 'setAutoApply', 'pickArchives', 'pickFolder', 'openPath', 'openExternal',
] as const satisfies readonly (keyof Api)[];
