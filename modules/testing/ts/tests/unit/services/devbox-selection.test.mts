import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseSteps, verifyWords } from '../../../src/services/devbox-selection.mts';
import { parseTestArgs } from '../../../src/services/test-args.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

const UNIT = 'modules/queue/ts/tests/unit/lease.test.mts';

const FILES: Record<string, string> = {
  'pnpm-workspace.yaml': 'packages:\n  - modules/*/ts\n  - apps/*\n  - docs\n',
  'pyproject.toml': '[tool.uv.workspace]\nmembers = ["modules/*/py"]\n',
  'modules/queue/module.toml': 'name = "queue"\n',
  'modules/queue/README.md': '# queue\n',
  'modules/queue/ts/package.json': '{ "name": "@x/queue" }\n',
  'modules/queue/ts/src/lease.mts': 'export const l = 1;\n',
  'modules/queue/ts/tests/live/pay.test.mts': '',
  'modules/queue/py/pyproject.toml': '[project]\nname = "x-queue"\n',
  'apps/web/package.json': '{ "name": "@x/web" }\n',
  'apps/web/tests/e2e/pay.e2e.mts': '',
  'docs/package.json': '{ "name": "@x/docs" }\n',
  [UNIT]: '',
  '.devbox/steps': [
    '# a comment',
    'lint -- eslint .',
    'ts:queue runner=vitest retry=1 dir=modules/queue/ts/ -- vitest run',
    'py:queue runner=pytest dir=modules/queue/py/ -- pytest',
    'app:{name} each=apps/*/ runner=vitest dir={dir} -- vitest run',
    '',
  ].join('\n'),
};

let root = '';
beforeEach(async () => {
  root = await tmpDir();
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
});

const words = (...args: string[]): string[] | null => verifyWords(root, parseTestArgs(args));
const steps = (...names: string[]): string[] => names.flatMap((name) => ['--step', name]);

describe('parseSteps', () => {
  it('reads the name, the runner and the folder of each step, and makes one step per each= folder', () => {
    expect(parseSteps(root, FILES['.devbox/steps'] as string)).toEqual([
      { name: 'lint', runner: false, dir: '' },
      { name: 'ts:queue', runner: true, dir: 'modules/queue/ts' },
      { name: 'py:queue', runner: true, dir: 'modules/queue/py' },
      { name: 'app:web', runner: true, dir: 'apps/web' },
    ]);
  });
});

describe('verifyWords', () => {
  it('asks for every step with no word, --all, --gate and the root folder', () => {
    for (const args of [[], ['--all'], ['--gate', '--base', 'main'], ['.']]) expect(words(...args), args.join(' ')).toEqual([]);
  });

  it('asks for the runner steps in the folder of a package, a module name or a wider folder', () => {
    expect(words('queue')).toEqual(steps('ts:queue', 'py:queue'));
    expect(words('modules')).toEqual(steps('ts:queue', 'py:queue'));
    expect(words('@x/web', 'modules/queue/ts')).toEqual(steps('app:web', 'ts:queue'));
  });

  it('asks for the nearest step above a source path, and for the steps of the package beside them', () => {
    expect(words('modules/queue/ts/src/lease.mts')).toEqual(steps('ts:queue'));
    expect(words('modules/queue/README.md')).toEqual(steps('ts:queue', 'py:queue'));
  });

  it('gives a test file as --file next to the steps of a package, and --failed as it is', () => {
    expect(words(UNIT)).toEqual(['--file', UNIT]);
    expect(words(UNIT, 'apps/web')).toEqual(['--step', 'app:web', '--file', UNIT]);
    expect(words('--failed')).toEqual(['--failed']);
  });

  it('gives null for a runner flag, which devbox verify does not know', () => {
    for (const args of [['--tier', 'unit'], ['queue', '--repeat', '3'], ['--stress'], ['--shard', '1/2'], ['--live', 'pay']]) expect(words(...args), args.join(' ')).toBeNull();
  });

  it('refuses words that no gate step runs, and names the fix', () => {
    expect(() => words('nosuch')).toThrow('nosuch is no package, module, app or path');
    expect(() => words('docs')).toThrow('no test step of .devbox/steps covers docs');
    expect(() => words('apps/web/tests/e2e/pay.e2e.mts')).toThrow('Add --tier e2e.');
    expect(() => words('modules/queue/ts/tests/live/pay.test.mts')).toThrow('Add --live <provider>.');
    expect(() => words('apps/web/tests/e2e')).toThrow('apps/web/tests/e2e holds e2e tests');
    expect(() => words('modules/queue/ts/tests/live')).toThrow('Add --live <provider>.');
    expect(() => words('queue', '--failed')).toThrow('it takes no path and no name');
  });
});
