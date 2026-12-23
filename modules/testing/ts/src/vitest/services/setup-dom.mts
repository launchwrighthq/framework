// The setup file of every `<pkg>:dom` project, after setup-guards: a unit test runs on fake
// timers, Testing Library steps the fake clock in `waitFor`, React and Solid renders are cleaned
// up after each test, and a DOM node that a test leaves in document.body fails the test.
import { createRequire } from 'node:module';
import { configure, getConfig } from '@testing-library/dom';
import { afterEach, beforeEach, vi } from 'vitest';
import { currentTestFile } from '../../services/current-test.mts';
import { liveClocks } from '../../services/fake-clock.mts';
import { fakeTimers } from '../../services/fake-timers.mts';
import { tierOf } from '../../services/tiers.mts';
import { track } from './teardown.mts';

/** One frame: the time that one `waitFor` step moves the fake timers and the fake clocks. */
export const FRAME_MS = 16;

/** True when this package resolves `name`, an optional peer dependency. */
function installed(name: string): boolean {
  try {
    createRequire(import.meta.url).resolve(name);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND') return false;
    throw err;
  }
}

// React Testing Library sets its `act` wrappers when it loads, so it loads first and the clock
// wrappers below run inside them.
type Cleanup = { cleanup(): void };
const react = installed('@testing-library/react') ? ((await import('@testing-library/react' as string)) as Cleanup) : null;
const solid = installed('@solidjs/testing-library') ? ((await import('@solidjs/testing-library' as string)) as Cleanup) : null;

afterEach(() => {
  react?.cleanup();
  solid?.cleanup();
});

// A node that a test adds to document.body is open until it leaves the body.
// The flag sits on the prototype: each jsdom environment has its own.
const WRAPPED = Symbol.for('launchwright.testing.dom-wrapped');
const proto = Node.prototype as unknown as Record<symbol, unknown>;
if (!proto[WRAPPED]) {
  proto[WRAPPED] = true;
  const trackNode = (node: unknown): void => {
    if (!(node instanceof Element)) return;
    track(node, {
      kind: `DOM node <${node.tagName.toLowerCase()}>`,
      isOpen: () => node.parentNode === document.body,
      close: () => node.remove(),
    }, true);
  };
  for (const method of ['appendChild', 'insertBefore'] as const) {
    const original = Node.prototype[method] as (...a: any[]) => any;
    (Node.prototype as any)[method] = function (this: Node, ...args: any[]) {
      if (this === document.body) trackNode(args[0]);
      return original.apply(this, args);
    };
  }
  for (const method of ['append', 'prepend'] as const) {
    const original = Element.prototype[method] as (...a: any[]) => void;
    (Element.prototype as any)[method] = function (this: Element, ...nodes: any[]) {
      if (this === document.body) nodes.forEach(trackNode);
      return original.apply(this, nodes);
    };
  }
}

// On real timers, `waitFor` and `findBy` give up after 1 s of wall time, and a slow host fails a
// first render that takes longer. On fake timers, a wait ends after a count of frames. The unit
// tier has no real service, so its work lands in fake time. Integration tests keep real timers.
const UNIT = tierOf(currentTestFile() ?? '') === 'unit';
beforeEach(() => {
  if (UNIT) fakeTimers();
});

/** Added to the error of a wait that fails on fake timers. */
export const FAKE_WAIT_HINT = `The wait counted fake time: one frame of ${FRAME_MS} ms per waitFor step. A step lets a running import() finish first. Other real I/O does not land in fake time.`;

function explainWait(err: unknown): unknown {
  if (vi.isFakeTimers() && err instanceof Error) Object.defineProperty(err, 'message', { value: `${err.message}\n\n${FAKE_WAIT_HINT}` });
  return err;
}

// Testing Library steps fake timers only when it finds a `jest` global. Each `waitFor` then
// alternates: let answered work land and check, then move one frame, let it land and check.
// So a response still lands before a timer that is due after it, as in real time.
// Vitest asks its server for every import(), a cached one too, so a wait lets a running import
// finish before it moves a frame. Else a busy host fails the first test that opens a lazy page.
let moves = false;
const outer = getConfig();
// `waitFor` asks for its 50 ms interval and React Testing Library for 0 ms; a step is one frame at most.
Reflect.set(globalThis, 'jest', { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(Math.min(ms, FRAME_MS)) });
configure({
  asyncWrapper: (run) =>
    outer.asyncWrapper(async () => {
      moves = false;
      try {
        const result = await (run() as Promise<unknown>);
        // After a wait, React Testing Library lets answered work land with a real setTimeout(0).
        // On fake timers that timer fires at once, so the wait yields one real turn here.
        if (vi.isFakeTimers()) await outer.unstable_advanceTimersWrapper(() => vi.advanceTimersByTimeAsync(0));
        return result;
      } catch (err) {
        throw explainWait(err);
      }
    }),
  unstable_advanceTimersWrapper: (step) =>
    outer.unstable_advanceTimersWrapper(async () => {
      if (!moves) await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(0);
      if (moves) {
        await step();
        for (const clock of liveClocks) await clock.advance(FRAME_MS);
        await vi.advanceTimersByTimeAsync(0);
      }
      moves = !moves;
    }),
});
