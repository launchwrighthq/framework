import { describe, expect, it } from 'vitest';
import { hasHiddenSegment } from '../../../src/services/server-guards.mts';

const ROOT = '/home/dev/.work/shop';

describe('hasHiddenSegment', () => {
  it.each([
    ['a dot file of an experiment', '/lab/files/lab/pricing/.secret'],
    ['a dot folder in a /@fs/ path outside the roots', '/lab/@fs/home/dev/.ssh/id_ed25519'],
    ['a dot folder below a root', `/lab/@fs${ROOT}/.git/config`],
    ['.pnpm outside node_modules', `/lab/@fs${ROOT}/lab/.pnpm/x.js`],
    ['.vite outside node_modules', '/lab/cell/.vite/deps/react.js'],
    ['another dot folder inside node_modules', `/lab/@fs${ROOT}/node_modules/.bin/vite`],
  ])('finds a hidden segment in %s', (_name, path) => {
    expect(hasHiddenSegment(path, [ROOT])).toBe(true);
  });

  it.each([
    ['the dot folder of a root', `/lab/@fs${ROOT}/lab/pricing/variants/a.tsx`],
    ['the Vite dependency cache', `/lab/@fs${ROOT}/node_modules/.vite/lab-cell/deps/react.js`],
    ['the pnpm store of the Vite client', `/lab/@fs${ROOT}/node_modules/.pnpm/vite@8.0.0/node_modules/vite/dist/client/client.mjs`],
    ['a prebundled path below the frame base', '/lab/cell/node_modules/.vite/deps/react.js'],
  ])('finds no hidden segment in %s', (_name, path) => {
    expect(hasHiddenSegment(path, [ROOT])).toBe(false);
  });
});
