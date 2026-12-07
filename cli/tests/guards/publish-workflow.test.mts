// The release workflow: a tag runs the full gate, then the
// publish script that a laptop also runs.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const PUBLISH = readFileSync(fileURLToPath(new URL('../../../.github/workflows/publish.yml', import.meta.url)), 'utf8');

describe('publish workflow', () => {
  it('runs for a version tag after the full gate with the secrets of the run', () => {
    expect(PUBLISH).toContain('tags: ["v[0-9]+.[0-9]+.[0-9]+"]');
    expect(PUBLISH).toMatch(/^ {2}gate:\n {4}uses: \.\/\.github\/workflows\/gate\.yml\n {4}secrets: inherit$/m);
    expect(PUBLISH).toMatch(/^ {4}needs: gate$/m);
  });

  it('publishes the tag through tools/release/publish.mts with the npm token of the repo', () => {
    // publish.mts holds the pack, the npm publish to npmjs.com and the uv check of the tag,
    // so a laptop runs the same publish with pnpm lw-publish (tools/tests/unit/release/publish.test.mts).
    expect(PUBLISH).toContain('run: node --import tsx tools/release/publish.mts "$GITHUB_REF_NAME" --no-gate');
    expect(PUBLISH).toContain('registry-url: https://registry.npmjs.org');
    expect(PUBLISH).toContain('NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}');
    expect(PUBLISH).toContain('GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}');
  });
});
