import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Called before every mutating filesystem step. Production code leaves it unset;
 * tests use it to inject a crash at step N (fault injection).
 */
export type Hook = (label: string) => void | Promise<void>;

export async function exists(p: string): Promise<boolean> {
  try {
    await fs.lstat(p);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

/** Write to name.tmp, fsync, then rename over the target (atomic on one volume). */
export async function atomicWriteFile(target: string, data: string | Buffer, hook?: Hook): Promise<void> {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const tmp = target + '.tmp';
  await hook?.('write-tmp');
  const fh = await fs.open(tmp, 'w');
  try {
    await fh.writeFile(data);
    await fh.sync();
  } finally {
    await fh.close();
  }
  await hook?.('rename');
  await fs.rename(tmp, target);
}

/** Copy to dest.mmtmp then rename over dest. Parent directory must already exist. */
export async function atomicCopyFile(src: string, dest: string, hook?: Hook): Promise<void> {
  const tmp = dest + '.mmtmp';
  await hook?.('copy-tmp');
  await fs.copyFile(src, tmp);
  await hook?.('rename');
  await fs.rename(tmp, dest);
}
