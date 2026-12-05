import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';

// pnpm resolves the vitepress binary from this workspace package, so a site outside the workspace
// (a test fixture) builds with the same binary. The package lists `vue`: without it, `vitepress
// build` links `node_modules/vue` into the package of its working folder and deletes the link at
// the end, so a build that ends first deletes the `vue` of a build that still runs.
const TOOL_PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), '../../docs/site');

export type VitepressMode = 'dev' | 'build';

const HOST_ARGS: Record<VitepressMode, string[]> = {
  dev: ['--host', '127.0.0.1', '--port', '5180', '--strictPort'],
  build: [],
};

// Vite moves to the next port unless `--strictPort` is set.
export function vitepressArgs(mode: VitepressMode, siteDir: string): string[] {
  return ['--dir', TOOL_PACKAGE, 'exec', 'vitepress', mode, siteDir, ...HOST_ARGS[mode]];
}

// The dev server has no limit: it serves the site until the user stops it. A build of the whole
// site gets 10 minutes.
const LIMIT: Record<VitepressMode, number | undefined> = { dev: undefined, build: 600_000 };

export function runVitepress(mode: VitepressMode, siteDir: string): Promise<number> {
  const limit = LIMIT[mode];
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', vitepressArgs(mode, siteDir), { stdio: 'inherit', ...(limit === undefined ? {} : { timeout: limit, killSignal: 'SIGKILL' as const }) });
    child.on('exit', () => {
      if (child.killed) reject(new LaunchwrightError('docs.vitepress', `vitepress ${mode} ran longer than ${String(limit)} ms and was stopped`, { context: { timeoutMs: limit } }));
    });
    child.on('error', (cause) => reject(new LaunchwrightError('docs.vitepress', `pnpm could not start vitepress ${mode}`, { cause })));
    child.on('close', (code) => resolve(code ?? 1));
  });
}
