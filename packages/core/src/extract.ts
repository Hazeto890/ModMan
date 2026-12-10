import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

export class UnsupportedArchiveError extends Error {}

type Kind = 'zip' | '7z' | 'rar' | 'unknown';

async function sniff(file: string): Promise<Kind> {
  const fh = await fs.open(file, 'r');
  try {
    const b = Buffer.alloc(8);
    const { bytesRead } = await fh.read(b, 0, 8, 0);
    if (bytesRead >= 4 && b[0] === 0x50 && b[1] === 0x4b) return 'zip';
    if (bytesRead >= 6 && b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf) return '7z';
    if (bytesRead >= 6 && b.subarray(0, 4).toString('latin1') === 'Rar!') return 'rar';
    return 'unknown';
  } finally {
    await fh.close();
  }
}

async function sevenZipPath(): Promise<string> {
  const require = createRequire(import.meta.url);
  const { path7za } = require('7zip-bin') as { path7za: string };
  const p = path7za.replace('app.asar', 'app.asar.unpacked'); // Electron packaging
  try {
    await fs.access(p, fs.constants.X_OK);
  } catch {
    await fs.chmod(p, 0o755).catch(() => undefined);
  }
  return p;
}

/**
 * Extract a zip or 7z archive into destDir (created if missing).
 * Format is detected from file contents, not the extension.
 * Always extract into a scratch folder, then validate with detectRoot/addMod (they reject unsafe paths and symlinks).
 */
export async function extractArchive(archive: string, destDir: string): Promise<void> {
  const kind = await sniff(archive);
  if (kind === 'rar') throw new UnsupportedArchiveError('RAR archives are not supported yet. Re-pack as zip/7z or extract manually.');
  if (kind === 'unknown') throw new UnsupportedArchiveError('Not a recognised archive (expected zip or 7z).');
  await fs.mkdir(destDir, { recursive: true });
  const bin = await sevenZipPath();
  await new Promise<void>((resolve, reject) => {
    execFile(bin, ['x', archive, `-o${destDir}`, '-y', '-bd', '-aoa'], { maxBuffer: 16 * 1024 * 1024 }, (err, _out, stderr) => {
      if (err) reject(new Error(`Extraction failed: ${stderr || err.message}`));
      else resolve();
    });
  });
}
