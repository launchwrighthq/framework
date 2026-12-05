// The framework ships under the MIT license.
// The root LICENSE holds the MIT text, and every published manifest names MIT: each module
// package.json and pyproject.toml, the CLI and each theme.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { trackedFiles } from '../../../docs/git.mts';
import { ROOT } from '../../../repo/framework-config.mts';

const NODE_MANIFEST = /^(?:modules\/[a-z0-9-]+\/ts|cli|themes\/[a-z0-9-]+)\/package\.json$/;
const PY_MANIFEST = /^modules\/[a-z0-9-]+\/py\/pyproject\.toml$/;
const PY_LICENSE = /^license = "MIT"$/m;

/** Each manifest path under `root` whose license field is not MIT. */
function wrongLicenses(root: string, files: string[]): string[] {
  const wrong: string[] = [];
  for (const file of files) {
    const text = (): string => readFileSync(join(root, file), 'utf8');
    if (NODE_MANIFEST.test(file) && (JSON.parse(text()) as { license?: unknown }).license !== 'MIT') wrong.push(file);
    if (PY_MANIFEST.test(file) && !PY_LICENSE.test(text())) wrong.push(file);
  }
  return wrong;
}

describe('the MIT license', () => {
  const files = trackedFiles(ROOT);

  it('keeps the MIT text in the root LICENSE file', () => {
    expect(readFileSync(join(ROOT, 'LICENSE'), 'utf8')).toMatch(/^MIT License\n/);
  });

  it('names MIT in every published package manifest', () => {
    expect(files.filter((f) => NODE_MANIFEST.test(f) || PY_MANIFEST.test(f)).length).toBeGreaterThan(0);
    expect(wrongLicenses(ROOT, files)).toEqual([]);
  });
});
