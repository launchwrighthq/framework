import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { type CheckOptions, checkLab } from '../../../src/services/check.mts';
import type { ProcessResult } from '../../../src/services/process.mts';
import { fakeGit, type Files, labProject, makeMeta } from '../../support/lab-project.mts';

const ANSWER = { item: 'main', kind: 'choice', value: 'a', person: 'ann', at: '2026-11-24T15:30:00Z', files: {} };
const UI_META = { title: 'Screen', type: 'ui', status: 'open', question: 'Which?' };

async function check(files: Files, opts: CheckOptions = {}) {
  const root = await labProject(files);
  return checkLab(root, { git: fakeGit(), ...opts });
}

async function lines(files: Files, opts: CheckOptions = {}): Promise<string[]> {
  return (await check(files, opts)).failures.map((f) => `${f.slug}: ${f.message}`);
}

describe('checkLab', () => {
  it('passes a valid experiment with no failure', async () => {
    expect(await check({ 'lab/pricing/meta.json': makeMeta(), 'lab/pricing/variants/current.py': '' })).toEqual({ failures: [], notices: [] });
  });

  it('fails a folder without meta.json', async () => {
    const report = await check({ 'lab/pricing/notes.md': 'x' });
    expect(report.failures).toEqual([{ slug: 'pricing', message: 'meta.json is missing', fix: expect.stringContaining('lab/pricing/meta.json') as string }]);
  });

  it('fails a meta.json with a date field', async () => {
    expect(await lines({ 'lab/pricing/meta.json': makeMeta({ date: '2026-11-24' }) })).toEqual(['pricing: Unrecognized key: "date"']);
  });

  it('fails a dated folder name with the slug rule', async () => {
    const out = await lines({ 'lab/2026-11-24-x/meta.json': makeMeta() });
    expect(out).toEqual([expect.stringMatching(/^2026-11-24-x: the folder name breaks the slug rule: a slug holds no date/)]);
  });

  it('fails follows, spec and abtest that name nothing', async () => {
    const meta = makeMeta({ follows: 'gone', spec: 'docs/specs/gone.md', abtest: 'pricing-test' });
    expect(await lines({ 'lab/pricing/meta.json': meta }, { abtestNames: ['other-test'] })).toEqual([
      'pricing: follows names gone, which is no experiment in lab/',
      'pricing: spec docs/specs/gone.md does not exist',
      'pricing: abtest names pricing-test, which is no test of abtests',
    ]);
  });

  it('skips the abtest rule without the abtests module', async () => {
    expect(await lines({ 'lab/pricing/meta.json': makeMeta({ abtest: 'pricing-test' }) })).toEqual([]);
  });

  it('fails each status without its field', async () => {
    const out = await lines({
      'lab/a-picked/meta.json': makeMeta({ status: 'picked' }),
      'lab/b-shipped/meta.json': makeMeta({ status: 'shipped', picked: ['a'] }),
      'lab/c-dropped/meta.json': makeMeta({ status: 'dropped' }),
    });
    expect(out).toEqual(['a-picked: meta.json: picked: status picked needs picked', 'b-shipped: meta.json: ref: status shipped needs ref', 'c-dropped: meta.json: reason: status dropped needs reason']);
  });

  it('fails a pick of a variant that the folder lacks', async () => {
    const out = await lines({ 'lab/screen/meta.json': { ...UI_META, status: 'picked', picked: ['z'] }, 'lab/screen/variants/a.tsx': '' });
    expect(out).toEqual(['screen: picked names unknown variant z']);
  });

  it('fails a choice answer that names an unknown variant', async () => {
    const out = await lines({ 'lab/pricing/meta.json': makeMeta(), 'lab/pricing/answers/ann/main.json': { ...ANSWER, value: 'z' } });
    expect(out).toEqual(['pricing: answers/ann/main.json names unknown variant z']);
  });

  it('fails an answer file that breaks the answer schema', async () => {
    const out = await lines({ 'lab/pricing/meta.json': makeMeta(), 'lab/pricing/answers/ann/main.json': { ...ANSWER, kind: 'rating', value: 9 } });
    expect(out).toEqual([expect.stringMatching(/^pricing: answers\/ann\/main.json breaks the answer schema: value: /)]);
  });

  it('fails an answer filed under another person', async () => {
    const out = await lines({ 'lab/pricing/meta.json': makeMeta(), 'lab/pricing/answers/bob/main.json': ANSWER });
    expect(out).toEqual(['pricing: answers/bob/main.json holds the answer of ann about main']);
  });

  it('fails a tracked file over the size cap', async () => {
    // A tracked path that the worktree deleted has no size, so it passes.
    const files = { 'lab/pricing/meta.json': makeMeta(), 'lab/pricing/input/rows.json': 'x'.repeat(500) };
    const git = fakeGit({ tracked: ['lab/pricing/meta.json', 'lab/pricing/input/rows.json', 'lab/pricing/input/deleted.json'] });
    const out = await check(files, { git, maxFileBytes: 400 });
    expect(out.failures.map((f) => `${f.slug}: ${f.message}`)).toEqual(['pricing: lab/pricing/input/rows.json is 500 bytes; the largest tracked file is 400 bytes (modules.lab.maxFileBytes)']);
  });

  it('fails an html file without custom and extend.tsx without extend', async () => {
    const out = await lines({ 'lab/pricing/meta.json': makeMeta(), 'lab/pricing/page/index.html': '<p>x</p>', 'lab/pricing/extend.tsx': '' });
    expect(out).toEqual(['pricing: holds page/index.html and meta.json has no custom', 'pricing: holds extend.tsx and meta.json has no extend']);
  });

  it('fails custom and extend without reason', async () => {
    const out = await lines({ 'lab/pricing/meta.json': makeMeta({ custom: { page: 'index.html' }, extend: {} }), 'lab/pricing/index.html': '', 'lab/pricing/extend.tsx': '' });
    expect(out).toEqual(['pricing: meta.json: custom.reason: Invalid input: expected string, received undefined', 'pricing: meta.json: extend.reason: Invalid input: expected string, received undefined']);
  });

  it('prints a notice for each custom page and extension', async () => {
    const report = await check({
      'lab/pricing/meta.json': makeMeta({ custom: { page: 'index.html', reason: 'adopted page' }, extend: { reason: 'price slider' } }),
      'lab/pricing/index.html': '',
      'lab/pricing/extend.tsx': '',
    });
    expect(report).toEqual({
      failures: [],
      notices: [
        { slug: 'pricing', kind: 'custom', reason: 'adopted page' },
        { slug: 'pricing', kind: 'extend', reason: 'price slider' },
      ],
    });
  });

  it('fails a data experiment that mixes TS and Python variants', async () => {
    const out = await lines({ 'lab/pricing/meta.json': makeMeta({ status: 'picked', picked: ['a'] }), 'lab/pricing/variants/current.mts': '', 'lab/pricing/variants/a.py': '' });
    expect(out).toEqual(['pricing: variants/ mixes .mts and .py files']);
  });

  it('fails a file outside lab that imports an experiment', async () => {
    const out = await lines({
      'lab/pricing/meta.json': makeMeta(),
      'apps/client/src/app.tsx': "import { a } from '../../../lab/pricing/variants/a.tsx';\nimport x from 'react';\n",
      'node_modules/pkg/index.js': "require('../../lab/pricing/x.js');\n",
    });
    expect(out).toEqual(['pricing: apps/client/src/app.tsx imports ../../../lab/pricing/variants/a.tsx, a file inside lab/']);
  });
});

describe('checkLab type check', () => {
  const tsProject = (status = 'open'): Files => ({
    'tsconfig.json': '{}',
    'node_modules/.bin/tsc': '',
    'lab/feed/meta.json': makeMeta({ status, ...(status === 'picked' ? { picked: ['a'] } : {}) }),
    'lab/feed/variants/current.mts': '',
    'lab/screen/meta.json': UI_META,
    'lab/screen/variants/a.tsx': '',
  });

  function fakeTsc(result: ProcessResult) {
    const calls: Array<{ args: string[]; config: unknown; files: string[] }> = [];
    const runTsc = async (_tsc: string, args: string[], cwd: string): Promise<ProcessResult> => {
      const config = JSON.parse(await readFile(args[1] as string, 'utf8')) as unknown;
      calls.push({ args: args.slice(2), config, files: await readdir(cwd) });
      return result;
    };
    return { calls, runTsc };
  }

  it('type-checks open ui and TS data experiments with the project tsconfig', async () => {
    const tsc = fakeTsc({ code: 0, stdout: '', stderr: '' });
    expect((await check(tsProject(), { runTsc: tsc.runTsc })).failures).toEqual([]);
    expect(tsc.calls.map((c) => [c.args, c.config])).toEqual([
      [
        ['--noEmit', '--pretty', 'false'],
        { extends: './tsconfig.json', compilerOptions: { noEmit: true }, include: ['lab/feed/**/*', 'lab/screen/**/*'], exclude: ['lab/feed/runs/**', 'lab/screen/runs/**'] },
      ],
    ]);
  });

  it('removes the temporary tsconfig after the run', async () => {
    const root = await labProject(tsProject());
    const tsc = fakeTsc({ code: 0, stdout: '', stderr: '' });
    await checkLab(root, { git: fakeGit(), runTsc: tsc.runTsc });
    expect(tsc.calls[0]?.files.some((f) => f.startsWith('.lw-lab-check-'))).toBe(true);
    expect((await readdir(root)).filter((f) => f.startsWith('.lw-lab-check-'))).toEqual([]);
  });

  it('gives each experiment its type errors', async () => {
    const stdout = ['lab/feed/variants/current.mts(1,7): error TS2322: Type of x.', 'apps/client/src/a.tsx(2,1): error TS2304: Cannot find name y.'].join('\n');
    const tsc = fakeTsc({ code: 2, stdout, stderr: '' });
    expect(await lines(tsProject(), { runTsc: tsc.runTsc })).toEqual([
      ': type check failed: apps/client/src/a.tsx(2,1): error TS2304: Cannot find name y.',
      'feed: type check failed: lab/feed/variants/current.mts(1,7): error TS2322: Type of x.',
    ]);
  });

  it('skips a closed experiment', async () => {
    const tsc = fakeTsc({ code: 0, stdout: '', stderr: '' });
    await check(tsProject('picked'), { runTsc: tsc.runTsc });
    expect((tsc.calls[0]?.config as { include: string[] }).include).toEqual(['lab/screen/**/*']);
  });

  it('gives a clear failure when tsc is missing', async () => {
    const files = tsProject();
    delete files['node_modules/.bin/tsc'];
    expect(await lines(files)).toEqual(['feed: type check skipped: node_modules/.bin/tsc is missing', 'screen: type check skipped: node_modules/.bin/tsc is missing']);
  });

  it('uses the tsconfig of the client for ui variants', async () => {
    const tsc = fakeTsc({ code: 0, stdout: '', stderr: '' });
    await check({ ...tsProject(), 'apps/client/tsconfig.json': '{}' }, { runTsc: tsc.runTsc });
    expect(tsc.calls.map((c) => (c.config as { include: string[] }).include)).toEqual([['lab/feed/**/*'], ['../../lab/screen/**/*']]);
  });
});
