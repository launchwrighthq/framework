// The lint configs that `lw new` writes reject `===` on a secret value, an empty
// `catch` and a swallowed Python error. They run here from the skeleton folder, which resolves
// eslint, typescript-eslint and ruff from the framework repo.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { isFile } from '../../src/files.mts';
import { main } from '../../src/main.mts';
import { capture, temp } from '../support/cli.mts';

const SKELETON = fileURLToPath(new URL('../../../skeleton/', import.meta.url));

describe('skeleton lint configs', () => {
  it('lw new writes eslint.config.mjs and ruff.toml', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'demo', '--modules', 'db', '--no-install'], { cwd: base })).toBe(0);
    const files = ['eslint.config.mjs', 'ruff.toml', '.npmrc'];
    const missing = [];
    for (const file of files) if (!(await isFile(join(base, 'demo', file)))) missing.push(file);
    expect(missing).toEqual([]);
  });

  it('eslint rejects === on a token and an empty catch, and passes safeEqual', async () => {
    const eslint = new ESLint({ cwd: SKELETON, overrideConfigFile: join(SKELETON, 'eslint.config.mjs') });
    const code = [
      "import { safeEqual } from '@launchwrighthq/kernel';",
      'export function check(req: { token: string }, expected: string): boolean {',
      '  try {',
      '    JSON.parse(expected);',
      '  } catch {}',
      '  if (req.token === undefined) return false;',
      '  return req.token === expected || safeEqual(req.token, expected);',
      '}',
      '',
    ].join('\n');
    const [result] = await eslint.lintText(code, { filePath: join(SKELETON, 'apps/api/src/http/check.mts') });
    const found = (result?.messages ?? []).map((m) => `${m.line} ${m.ruleId}`);
    // Line 5: no-empty, and the swallowed-catch rule, which also refuses a catch that holds only a comment.
    expect(found).toEqual(['5 no-empty', '5 no-restricted-syntax', '7 no-restricted-syntax']);
  });

  it('ruff rejects except Exception: pass', () => {
    const code = 'def f() -> None:\n    try:\n        print(1)\n    except Exception:\n        pass\n';
    const run = spawnSync('uv', ['run', 'ruff', 'check', '--config', join(SKELETON, 'ruff.toml'), '--stdin-filename', 'job.py', '-'], { input: code, encoding: 'utf8', cwd: SKELETON });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('S110');
    expect(run.stdout).toContain('BLE001');
  });
});
