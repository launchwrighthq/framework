import { afterEach, expect, it, vi } from 'vitest';
import { watchFold } from '../../../src/services/fold-watch.mts';

afterEach(() => vi.unstubAllGlobals());

it('folds a row that does not fit, and unfolds it when its place is wide enough', () => {
  let resize = (): void => undefined;
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(run: () => void) {
        resize = run;
      }
      observe(): void {}
      disconnect = disconnect;
    },
  );
  const size = { scrollWidth: 300, clientWidth: 200, offsetWidth: 202 };
  const root = document.createElement('div');
  for (const name of ['scrollWidth', 'clientWidth', 'offsetWidth'] as const) Object.defineProperty(root, name, { get: () => size[name] });
  const folds: boolean[] = [];
  const stop = watchFold(root, (folded) => folds.push(folded));
  expect([folds, root.style.width]).toEqual([[true], '302px']);
  resize();
  size.offsetWidth = 302;
  size.clientWidth = 300;
  resize();
  resize();
  expect([folds, root.style.width]).toEqual([[true, false], '']);
  stop();
  expect(disconnect).toHaveBeenCalledOnce();
});
