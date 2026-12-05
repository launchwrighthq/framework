import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The files under `dir`, as paths relative to it with `/`. `skipDir` gets the relative path of
 * each folder and leaves it out when it returns true. A symbolic link is not followed.
 */
export async function walkFiles(dir: string, skipDir: (rel: string) => boolean = () => false): Promise<string[]> {
  const out: string[] = [];
  const visit = async (rel: string): Promise<void> => {
    const entries = await readdir(rel === '' ? dir : join(dir, rel), { withFileTypes: true });
    for (const entry of entries) {
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!skipDir(path)) await visit(path);
      } else if (entry.isFile()) {
        out.push(path);
      }
    }
  };
  await visit('');
  return out.sort();
}
