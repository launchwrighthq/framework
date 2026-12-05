import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { checkProject } from '../../../src/commands/check.mts';
import { allowanceLine, checkSsrRules } from '../../../src/services/ssr-check.mts';

const FIXTURE = join(import.meta.dirname, '..', '..', '..', 'fixtures', 'ssr-check');
const HOME = 'apps/client/src/pages/home.page.tsx';
const SHARED = 'packages/shared/src/index.mts';
const CART = 'apps/client/src/components/cart.mts';

/** Each finding as `<file>:<line> <rule>`, sorted. */
const keys = (findings: Array<{ file: string; rule: string; message: string }>): string[] => findings.map((f) => `${f.file}:${/^line (\d+)/.exec(f.message)?.[1]} ${f.rule}`).sort();

describe('checkSsrRules', () => {
  it('reports one finding per rule in the files that the pages and root of an SSR app import', async () => {
    const { findings } = await checkSsrRules(FIXTURE);
    expect(keys(findings)).toEqual([`${HOME}:4 ssr.browser-global`, `${HOME}:7 ssr.browser-global`, `${SHARED}:3 ssr.module-state`]);
  });

  it('checks no file of an app with ssr false and no file that no page imports', async () => {
    const { findings, allowances } = await checkSsrRules(FIXTURE);
    const files = new Set([...findings, ...allowances].map((f) => f.file));
    expect([files.has('apps/console/src/pages/home.page.tsx'), files.has('apps/client/src/orphan.mts')]).toEqual([false, false]);
  });

  it('turns a finding with an lw-allow comment on its line or the line above into an allowance', async () => {
    const { allowances } = await checkSsrRules(FIXTURE);
    expect(allowances.map(allowanceLine)).toEqual([
      `${CART}:2 ssr.module-state allowed: the cart holds product ids that no request changes`,
      `${CART}:4 ssr.module-state allowed: a cache of a fixed price list`,
    ]);
  });

  it('passes after an lw-allow line above each finding', async () => {
    const root = await tmpDir();
    await cp(FIXTURE, root, { recursive: true });
    const before = await checkSsrRules(root);
    // The last finding of a file first, so an inserted line moves no finding that is still to come.
    const order = [...before.findings].sort((a, b) => Number(/^line (\d+)/.exec(b.message)?.[1]) - Number(/^line (\d+)/.exec(a.message)?.[1]));
    for (const f of order) {
      const lines = (await readFile(join(root, f.file), 'utf8')).split('\n');
      lines.splice(Number(/^line (\d+)/.exec(f.message)?.[1]) - 1, 0, `// lw-allow ${f.rule}: the fixture reads it on purpose`);
      await writeFile(join(root, f.file), lines.join('\n'));
    }
    const after = await checkSsrRules(root);
    expect([after.findings, after.allowances.length]).toEqual([[], before.allowances.length + before.findings.length]);
  });

  it('gives lw check the findings of both rules', async () => {
    // A copy outside the git checkout: in the checkout, the test anatomy check of lw check starts git.
    const root = await tmpDir();
    await cp(FIXTURE, root, { recursive: true });
    const rules = (await checkProject(root)).filter((f) => f.rule.startsWith('ssr.'));
    expect(keys(rules)).toEqual([`${HOME}:4 ssr.browser-global`, `${HOME}:7 ssr.browser-global`, `${SHARED}:3 ssr.module-state`]);
  });
});
