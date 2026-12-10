import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';

/** Everything detection needs from the OS, so it can be faked in tests. */
export interface Platform {
  exists(p: string): Promise<boolean>;
  readText(p: string): Promise<string | null>;
  listDir(p: string): Promise<string[]>;
  /** Windows registry string value, or null (always null off Windows). */
  regQuery(key: string, value: string): Promise<string | null>;
  env(name: string): string | undefined;
}

/** Parse `reg query KEY /v VALUE` output. */
export function parseRegOutput(stdout: string, value: string): string | null {
  const esc = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^\\s*${esc}\\s+REG_\\w+\\s+(.*?)\\s*$`, 'im').exec(stdout);
  return m?.[1] ?? null;
}

export function nodePlatform(): Platform {
  return {
    async exists(p) {
      try {
        await fs.access(p);
        return true;
      } catch {
        return false;
      }
    },
    async readText(p) {
      try {
        return await fs.readFile(p, 'utf8');
      } catch {
        return null;
      }
    },
    async listDir(p) {
      try {
        return await fs.readdir(p);
      } catch {
        return [];
      }
    },
    regQuery(key, value) {
      if (process.platform !== 'win32') return Promise.resolve(null);
      return new Promise((resolve) => {
        execFile('reg', ['query', key, '/v', value], { windowsHide: true }, (err, stdout) =>
          resolve(err ? null : parseRegOutput(stdout, value)),
        );
      });
    },
    env: (name) => process.env[name],
  };
}
