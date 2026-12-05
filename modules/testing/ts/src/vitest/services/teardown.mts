import { AsyncLocalStorage } from 'node:async_hooks';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** Something a test opened: a timer, a process listener or a DOM node. */
export interface OpenHandle {
  kind: string;
  /** The `file:line:column` of the code that opened it. */
  at: string;
  isOpen(): boolean;
  close(): void;
}

interface TeardownState {
  tracking: boolean;
  open: Map<unknown, OpenHandle>;
  /** The async context of the running test: its `beforeEach` hooks, its body and its `afterEach` hooks. */
  scope: AsyncLocalStorage<object>;
  /** The context value of the running test. */
  test: object | undefined;
}

const STATE = Symbol.for('launchwright.testing.teardown');
/** The folder of the setup files: its frames never open a handle themselves. */
const SETUP_DIR = dirname(fileURLToPath(import.meta.url));

/** The tracker of the worker, one per process or thread. */
export function teardown(): TeardownState {
  const g = globalThis as Record<symbol, TeardownState | undefined>;
  return (g[STATE] ??= { tracking: false, open: new Map(), scope: new AsyncLocalStorage(), test: undefined });
}

/**
 * Runs one test in its own async context. Code that the test starts runs in that context, also
 * after an `await`. A loop that a `beforeAll` started keeps the context of the hook, so the timer
 * it sets while a test runs belongs to the hook's owner, not to the test.
 */
export function runInTest<T>(run: () => T): T {
  const state = teardown();
  const test = {};
  state.test = test;
  return state.scope.run(test, run);
}

/**
 * The first frame outside the setup files. A frame in `node_modules` or in node itself gives
 * null, so a timer that a library opens for itself is left out: the fetch of node (undici) keeps
 * one shared timer that the first fetch of a worker starts. With `throughLibraries`, the search
 * goes on past `node_modules` and node to the test or product code that called the library (a DOM
 * render).
 */
export function creationLine(throughLibraries = false): string | null {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 50;
  const lines = (new Error().stack ?? '').split('\n').slice(1);
  Error.stackTraceLimit = limit;
  const library = (l: string): boolean => l.includes('/node_modules/') || l.includes('node:');
  const frame = lines.find((l) => !l.includes(SETUP_DIR) && !l.includes('(<anonymous>)') && !(throughLibraries && library(l)));
  if (!frame || library(frame)) return null;
  return frame.trim().replace(/^at\s+(.*\()?/, '').replace(/\)$/, '');
}

/**
 * Records a handle that the running test opens. A timer or listener that library code opens is
 * left out, and so is one that code outside the async context of the test opens.
 */
export function track(key: unknown, handle: Omit<OpenHandle, 'at'>, throughLibraries = false): void {
  const state = teardown();
  if (!state.tracking || state.test === undefined || state.scope.getStore() !== state.test) return;
  const at = creationLine(throughLibraries);
  if (at !== null) state.open.set(key, { ...handle, at });
}

export function forget(key: unknown): void {
  teardown().open.delete(key);
}

/** Closes every handle that is still open and fails the test that left them. */
export function closeOpen(testName: string): void {
  const state = teardown();
  const open = [...state.open.values()].filter((h) => h.isOpen());
  state.open.clear();
  if (open.length === 0) return;
  for (const h of open) h.close();
  const list = open.map((h) => `open ${h.kind} created at ${h.at}`).join('\n');
  throw new LaunchwrightError(
    'testing.teardown',
    `Test "${testName}" left ${open.length} handle(s) open:\n${list}\nClose them in afterEach, or use fakeClock() for timers.`,
  );
}
