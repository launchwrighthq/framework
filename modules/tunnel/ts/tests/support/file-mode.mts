import { HOST } from './drivers.mts';

/**
 * The permission bits that `stat` gives on this host for a file written or changed with `mode`.
 * NTFS keeps only a read-only flag: Node reports 0444 without the owner write bit, else 0666.
 */
export function hostMode(mode: number): number {
  if (HOST.platform !== 'win32') return mode;
  return (mode & 0o200) === 0 ? 0o444 : 0o666;
}
