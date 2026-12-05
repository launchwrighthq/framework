// The docs build fails on a dead link and the prose lint names an em dash.
//   pnpm lw-test tools/tests/integration/docs/build.test.mts
import { spawnSync } from 'node:child_process';
import { cpSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpDir } from '@launchwrighthq/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { vitepressArgs } from '../../../docs/vitepress.mts';

const ROOT = resolve(fileURLToPath(import.meta.url), '../../../../..');
const FIXTURES = join(ROOT, 'tools/fixtures/docs');

// A site resolves `vue` from the docs workspace package, so the copy links its node_modules.
let site = '';
beforeAll(async () => {
  site = join(await tmpDir(), 'dead-link');
  cpSync(join(FIXTURES, 'dead-link/docs/site'), site, { recursive: true, filter: (path) => !path.includes('/.vitepress/dist') });
  symlinkSync(join(ROOT, 'docs/site/node_modules'), join(site, 'node_modules'), 'dir');
});

describe('vitepress build', () => {
  it('fails on a dead link and names the missing page', () => {
    const run = spawnSync('pnpm', vitepressArgs('build', site), { encoding: 'utf8' });
    expect(run.status).not.toBe(0);
    expect(`${run.stdout}${run.stderr}`).toMatch(/dead link.*\.\/missing/is);
  });
});

describe('ah lint', () => {
  it('names the em dash of a fixture page', () => {
    const run = spawnSync('python3', [join(ROOT, '.claude/agent-harness/bin/ah'), 'lint', join(FIXTURES, 'em-dash/page.md')], { encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(`${run.stdout}${run.stderr}`).toMatch(/em dash/i);
  });
});
