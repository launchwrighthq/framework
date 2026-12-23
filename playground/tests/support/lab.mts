// Helpers of the lab tests: a copy of playground experiments in a scratch project, and a running
// `lw lab open`. A test that writes (answers, runs, shots, a pick) works on a copy, so the tracked
// `playground/lab/` never changes.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { cp, mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { builtLw, PLAYGROUND } from './playground.mts';

/** The project files a copy links to, so variants import the client and resolve its packages. */
const LINKED = ['apps', 'node_modules', 'package.json', 'tsconfig.base.json'];

/** Commit author of the scratch repository. */
const GIT_ENV = { GIT_AUTHOR_NAME: 'Lab Test', GIT_AUTHOR_EMAIL: 'lab@playground.test', GIT_COMMITTER_NAME: 'Lab Test', GIT_COMMITTER_EMAIL: 'lab@playground.test' };

/** The environment of a child `lw`: no Vitest keys, no colour, and `uv run` without a sync. */
export function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST') && k !== 'TEST' && k !== 'NODE_ENV' && k !== 'FORCE_COLOR'));
  return { ...clean, NO_COLOR: '1', UV_NO_SYNC: '1', ...GIT_ENV, ...extra };
}

export function git(root: string, args: string[]): string {
  const run = spawnSync('git', args, { cwd: root, encoding: 'utf8', env: childEnv() });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${root}: ${run.stderr}`);
  return run.stdout;
}

/** File contents by path in the scratch project. An object is written as JSON. */
export type LabFiles = Record<string, string | object>;

export async function writeLabFiles(root: string, files: LabFiles): Promise<void> {
  for (const [path, value] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
  }
}

/**
 * Fills `root` with a copy of the playground experiments `slugs`, links to the client and the
 * packages of the playground, and `files`, then commits it all in a new git repository.
 */
export async function copyLab(root: string, slugs: readonly string[], files: LabFiles = {}): Promise<string> {
  for (const slug of slugs) await cp(join(PLAYGROUND, 'lab', slug), join(root, 'lab', slug), { recursive: true });
  await cp(join(PLAYGROUND, 'lab', '.gitignore'), join(root, 'lab', '.gitignore'));
  for (const name of LINKED) await symlink(join(PLAYGROUND, name), join(root, name));
  await writeLabFiles(root, files);
  git(root, ['init', '--quiet', '--initial-branch=main']);
  git(root, ['add', 'lab']);
  git(root, ['commit', '--quiet', '--allow-empty', '-m', 'lab']);
  return root;
}

export interface OpenLab {
  /** `http://127.0.0.1:<port>/lab/`. */
  url: string;
  origin: string;
  /** The session token from the meta tag of the app page. */
  token: string;
  close(): Promise<void>;
}

function firstLine(child: ChildProcess, err: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout as NodeJS.ReadableStream });
    lines.on('line', (line) => {
      if (line.startsWith('Lab: ')) resolve(line.slice('Lab: '.length));
    });
    child.on('exit', (code) => reject(new Error(`lw lab open exited with ${code}: ${err.join('')}`)));
  });
}

/** Starts `lw lab open --root <root>` in the playground and reads its URL and token. */
export async function openLab(root: string): Promise<OpenLab> {
  // LW_NO_LOCAL keeps the server in this child. A delegated copy runs as a grandchild that the
  // SIGINT of close() does not reach, and it then writes the Vite cache while the test removes root.
  const child = spawn(process.execPath, [builtLw(), 'lab', 'open', '--root', root], { cwd: PLAYGROUND, env: childEnv({ LW_NO_LOCAL: '1' }), stdio: ['ignore', 'pipe', 'pipe'] });
  const err: string[] = [];
  child.stderr?.on('data', (chunk: Buffer) => void err.push(chunk.toString('utf8')));
  const close = (): Promise<void> =>
    new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', () => resolve());
      child.kill('SIGINT');
    });
  try {
    const url = await firstLine(child, err);
    const origin = new URL(url).origin;
    const html = await (await fetch(url)).text();
    const token = /<meta name="lab-token" content="([^"]+)"/.exec(html)?.[1];
    if (token === undefined) throw new Error(`the Lab app page has no lab-token meta tag: ${html.slice(0, 300)}`);
    return { url, origin, token, close };
  } catch (cause) {
    await close();
    throw new Error('lw lab open did not start', { cause });
  }
}
