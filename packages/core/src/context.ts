import path from 'node:path';
import type { Hook } from './io.js';

export interface Context {
  /** Absolute path of the game install folder. */
  gameRoot: string;
  /** Per-game data folder inside the portable manager folder. */
  dataDir: string;
  /** Game-relative paths that need explicit confirmation. Trailing "/" = whole folder. */
  protectedPaths?: string[];
  /** Return true while the game process is running; deploys are refused then. */
  isGameRunning?: () => Promise<boolean>;
  /** Fault-injection hook (tests only). */
  hook?: Hook;
}

export const libraryDir = (c: Context) => path.join(c.dataDir, 'library');
export const backupsDir = (c: Context) => path.join(c.dataDir, 'backups');
export const stateFile = (c: Context) => path.join(c.dataDir, 'state.json');
export const journalFile = (c: Context) => path.join(c.dataDir, 'journal.json');
