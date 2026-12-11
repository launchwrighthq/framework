// The framework's own version: the gate runs the version check, and the
// publish workflow takes the release notes from the changelog section of the tag.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');

describe('framework version', () => {
  it('runs the version check in the deps step of the gate', () => {
    const step = /^step_deps\(\) \{\n([\s\S]*?)\n\}/m.exec(read('tools/repo/gate.sh'))?.[1] ?? '';
    expect(step).toContain('node --import tsx tools/repo/check-version.mts');
  });

  it('publishes with the changelog section of the tag as notes', () => {
    // The workflow and pnpm lw-publish both run tools/release/publish.mts, which writes the notes.
    // tools/release/publish-dist.mjs makes the GitHub release with them.
    expect(read('.github/workflows/publish.yml')).toContain('node --import tsx tools/release/publish.mts "$GITHUB_REF_NAME"');
    expect(read('tools/release/publish.mts')).toContain("join(o.root, 'tools/release/notes.mts'), o.tag, '--out', notes");
    expect(read('tools/release/publish-dist.mjs')).toContain("'--notes-file', notes");
  });
});
