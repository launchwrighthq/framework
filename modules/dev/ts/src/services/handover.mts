// The handover of `--replace`: the new run marks the old run before its SIGTERM, so the
// old run keeps its fleet hosts for the new control process. The mark lives in the private config
// dir and carries the run nonce in its name.
import { join } from 'node:path';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { privateDir, removeFile, writeAtomic } from './files.mts';

function markFile(configDir: string, nonce: string): string {
  return join(configDir, 'handover', nonce);
}

/** Marks the run `nonce` as handed over. */
export async function markHandover(configDir: string, nonce: string): Promise<void> {
  await privateDir(join(configDir, 'handover'));
  await writeAtomic(markFile(configDir, nonce), 'handover\n', 0o600);
}

/** Removes the mark of the run `nonce`. */
export function clearHandover(configDir: string, nonce: string): Promise<void> {
  return removeFile(markFile(configDir, nonce));
}

/** True when a new run took the run `nonce` over. It removes the mark. */
export async function takeHandover(configDir: string, nonce: string): Promise<boolean> {
  const found = (await readTextOrNull(markFile(configDir, nonce))) !== null;
  if (found) await clearHandover(configDir, nonce);
  return found;
}
