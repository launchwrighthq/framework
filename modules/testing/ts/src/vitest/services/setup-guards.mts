// The setup file of every migrated project: the isolation guards, the teardown
// check and the skip and expected-failure rules. Vitest runs it
// before each test file.
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { afterEach, aroundEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { currentTestFile } from '../../services/current-test.mts';
import { runCheckout } from '../../services/lanes.mts';
import { CACHE_DIR } from '../../services/raw-fs.mts';
import { installGuards, keptEnv, listedBinaries, writeShims } from './guards.mts';
import { closeOpen, forget, runInTest, teardown, track } from './teardown.mts';

const ROOT = Symbol.for('launchwright.testing.worker-root');
const WRAPPED = Symbol.for('launchwright.testing.handles-wrapped');
/** The reason of `it.fails`: a spec ID, a colon, a space and text. */
export const XFAIL_REASON = /^[A-Za-z0-9][A-Za-z0-9._-]*: \S/;

function workerRoot(): string {
  const g = globalThis as Record<symbol, unknown>;
  const kept = g[ROOT] as string | undefined;
  if (kept) return kept;
  const root = mkdtempSync(join(tmpdir(), `lw-test-w${process.env.VITEST_POOL_ID ?? process.pid}-`));
  process.on('exit', () => rmSync(root, { recursive: true, force: true }));
  g[ROOT] = root;
  return root;
}

/** The services that the preset and the reporter import, and no setup file does. */
const MAIN_SERVICES = ['record.mts', 'seed.mts', 'timeouts.mts', 'workers.mts'];

/**
 * Reads the metadata of the preset files. The Vitest main process loads the preset and the reporter,
 * and no read trace of a test file holds its reads. With these reads, devbox runs the test files
 * again after a change of the preset.
 */
function touchPreset(): void {
  const here = import.meta.dirname;
  for (const name of readdirSync(here)) statSync(join(here, name));
  for (const name of MAIN_SERVICES) statSync(join(here, '..', '..', 'services', name));
}

touchPreset();
const root = workerRoot();
const testFile = currentTestFile();
const shims = join(root, 'shims');
writeShims(shims, testFile === null ? [] : listedBinaries(testFile, process.env));
const env = keptEnv(process.env, { root, shims });
for (const key of Object.keys(process.env)) {
  if (!(key in env)) delete process.env[key];
}
Object.assign(process.env, env);
installGuards({ root, testFile: currentTestFile });
(globalThis as Record<symbol, unknown>)[CACHE_DIR] = join(runCheckout(process.env), '.lw', 'cache');

// Teardown: timers and process listeners that a test opens and leaves open fail the
// test with their creation line. setup-dom adds DOM nodes.
function wrapHandles(): void {
  const g = globalThis as Record<symbol, unknown>;
  if (g[WRAPPED]) return;
  g[WRAPPED] = true;
  const realTimeout = globalThis.setTimeout;
  const realInterval = globalThis.setInterval;
  const realClearTimeout = globalThis.clearTimeout;
  const realClearInterval = globalThis.clearInterval;
  const open = teardown().open;
  const forgetTimer = (handle: unknown): void => {
    if (open.delete(handle)) return;
    for (const key of open.keys()) {
      if (typeof key === 'object' && key !== null && Number(key) === Number(handle)) open.delete(key);
    }
  };
  const timer = (kind: string, handle: NodeJS.Timeout): void =>
    track(handle, { kind, isOpen: () => open.has(handle), close: () => realClearInterval(handle) });
  globalThis.setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
    const handle = realTimeout(
      (...a: unknown[]) => {
        forget(handle);
        fn(...a);
      },
      ms,
      ...rest,
    );
    timer('timeout', handle);
    return handle;
  }) as typeof setTimeout;
  Object.defineProperty(globalThis.setTimeout, promisify.custom, { value: (realTimeout as any)[promisify.custom] });
  globalThis.setInterval = ((fn: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
    const handle = realInterval(fn, ms, ...rest);
    timer('interval', handle);
    return handle;
  }) as typeof setInterval;
  globalThis.clearTimeout = ((handle?: Parameters<typeof clearTimeout>[0]) => {
    forgetTimer(handle);
    realClearTimeout(handle);
  }) as typeof clearTimeout;
  globalThis.clearInterval = ((handle?: Parameters<typeof clearInterval>[0]) => {
    forgetTimer(handle);
    realClearInterval(handle);
  }) as typeof clearInterval;

  for (const method of ['on', 'addListener', 'once', 'prependListener', 'prependOnceListener'] as const) {
    const original = process[method].bind(process) as (event: string | symbol, fn: (...a: any[]) => void) => NodeJS.Process;
    (process as any)[method] = (event: string | symbol, fn: (...a: any[]) => void) => {
      const result = original(event, fn);
      track(fn, {
        kind: `process listener "${String(event)}"`,
        isOpen: () => process.listeners(event as any).includes(fn),
        close: () => process.removeListener(event as any, fn),
      });
      return result;
    };
  }
}
wrapHandles();

interface CollectedTask {
  type: string;
  name: string;
  fails?: boolean;
  meta?: { reason?: unknown };
  tasks?: CollectedTask[];
}

function xfailProblems(task: CollectedTask, prefix: string): string[] {
  const name = prefix === '' ? task.name : `${prefix} > ${task.name}`;
  if (task.type !== 'test') return (task.tasks ?? []).flatMap((t) => xfailProblems(t, name));
  const reason = task.meta?.reason;
  return task.fails && !(typeof reason === 'string' && XFAIL_REASON.test(reason)) ? [`"${name}" is it.fails without meta.reason "SPEC-ID: text"`] : [];
}

// An expected failure needs a spec reason. The reporter fails skipped and todo tests,
// because no hook runs for them.
beforeAll(({}, file) => {
  const problems = ((file as unknown as CollectedTask).tasks ?? []).flatMap((t) => xfailProblems(t, ''));
  if (problems.length === 0) return;
  throw new LaunchwrightError(
    'testing.skip',
    `${problems.join('\n')}\nMark an expected failure with it.fails('...', { meta: { reason: 'SPEC-ID: text' } }, fn).`,
  );
});

// A handle belongs to the test only when the test's own async context opens it.
aroundEach((runTest) => runInTest(runTest));

beforeEach(() => {
  teardown().open.clear();
  teardown().tracking = true;
});

afterEach(async (ctx) => {
  // Let a rejection without a handler surface while the test is still current, so that the
  // Vitest report names the test.
  await new Promise<void>((resolve) => setImmediate(resolve));
  teardown().tracking = false;
  vi.useRealTimers();
  closeOpen(expect.getState().currentTestName ?? ctx.task.name);
});
