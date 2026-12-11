// A folder that only its owner can open, and a file write that a crash cannot leave half done.
import { chmod, mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/**
 * Creates `dir` with mode 0700, or sets 0700 on it. Fails with `dev.dir.unsafe` when another user
 * owns it: the files in it decide which pids `lw` may signal.
 */
export async function privateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  let info;
  try {
    info = await stat(dir);
  } catch (cause) {
    throw new LaunchwrightError('dev.dir.unsafe', `Cannot read ${dir}.`, { cause });
  }
  const uid = process.getuid?.();
  if (uid !== undefined && info.uid !== uid) {
    throw new LaunchwrightError('dev.dir.unsafe', `${dir} belongs to another user. Remove it, or set LW_CONFIG_DIR to a folder of your own.`, { context: { dir } });
  }
  if ((info.mode & 0o077) !== 0) await chmod(dir, 0o700);
}

let tmpCount = 0;

/** Writes `path` through a temp file and a rename, so a reader never sees half a file. */
export async function writeAtomic(path: string, text: string, mode = 0o644): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  tmpCount += 1;
  const tmp = `${path}.${process.pid}-${tmpCount}.tmp`;
  try {
    await writeFile(tmp, text, { mode });
    await rename(tmp, path);
  } catch (cause) {
    await unlink(tmp).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw new LaunchwrightError('dev.file.remove', `Cannot remove ${tmp}.`, { cause: err });
    });
    throw new LaunchwrightError('dev.file.write', `Cannot write ${path}.`, { cause });
  }
}
