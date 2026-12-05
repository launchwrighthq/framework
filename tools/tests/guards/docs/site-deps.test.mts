// `vitepress build` links `node_modules/vue` into a package that does not list `vue`, and deletes
// the link when it ends. Two builds at once (the gate step and a test) then delete it under each other.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

describe('docs site package', () => {
  it('lists vue, so vitepress build writes no link into its node_modules', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'docs/site/package.json'), 'utf8')) as { dependencies?: Record<string, string> };
    expect(manifest.dependencies).toHaveProperty('vue');
  });
});
