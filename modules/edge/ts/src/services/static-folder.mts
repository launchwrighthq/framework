// Reads the folder of a static site (the `out` of `client` `prerender()`) into `StaticFile`s.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { StaticFile } from '../drivers/staticSite/contract.mts';

export interface StaticFolderOptions {
  /** Upload the files that the ignore list leaves out. Default false. */
  includeIgnored?: boolean;
  /** Gets one line for each left-out file whose name looks like a secret. The line names the path, never the content. */
  warn?: (line: string) => void;
}

/**
 * True for a path that a deploy leaves out, as the ignore list of `wrangler pages deploy`: a file
 * or folder whose name starts with `.` (`.git`, `.env`, `.DS_Store`), `node_modules`, and the
 * Pages Functions inputs `_worker.js` and the top folder `functions`.
 */
export function isIgnoredPath(path: string): boolean {
  const parts = path.split('/').filter((p) => p !== '');
  if (parts.some((p) => p.startsWith('.') || p === 'node_modules')) return true;
  return parts[0] === '_worker.js' || parts[0] === 'functions';
}

/** True for a name that looks like a credential: an env file, a key, a certificate or a login file. */
export function looksSecret(path: string): boolean {
  const name = path.split('/').pop() ?? '';
  return /^\.env(\.|$)|\.(pem|key|p12|pfx)$|^id_(rsa|ed25519|ecdsa)|^\.(npmrc|netrc|git-credentials)$/i.test(name) || /(^|\/)\.git\/config$/.test(path);
}

/**
 * Every file under `dir` that the ignore list keeps, in path order. A path is `/` plus the
 * relative path with `/` separators. Throws `edge.staticSite.empty` when no file is left.
 */
export async function readStaticFolder(dir: string, opts: StaticFolderOptions = {}): Promise<StaticFile[]> {
  let names: string[];
  try {
    names = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  } catch (cause) {
    throw new LaunchwrightError('edge.staticSite.folder', `Cannot read the static site folder ${dir}`, { cause, context: { dir } });
  }
  const files: StaticFile[] = [];
  for (const file of names.sort()) {
    const path = `/${relative(dir, file).split(sep).join('/')}`;
    if (opts.includeIgnored !== true && isIgnoredPath(path)) {
      if (looksSecret(path)) opts.warn?.(`left out ${path}: the name looks like a secret, and a static site never uploads it`);
      continue;
    }
    files.push({ path, body: new Uint8Array(await readFile(file)) });
  }
  if (files.length === 0) throw new LaunchwrightError('edge.staticSite.empty', `The static site folder ${dir} holds no file to upload`, { context: { dir } });
  return files;
}
