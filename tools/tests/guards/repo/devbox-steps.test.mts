// .devbox/steps names one test step per test folder, because each= cannot name them (see the
// file's header). A module added without its line would pass every gate with its tests never run.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const TEST_FILE = /(?:\.test\.mts|\.dom\.test\.tsx|^test_.*\.py)$/;

/** True when `<dir>/tests` holds a test file. */
function hasTests(dir: string): boolean {
  const walk = (d: string): boolean =>
    readdirSync(d, { withFileTypes: true }).some((e) => (e.isDirectory() ? e.name !== 'node_modules' && walk(join(d, e.name)) : TEST_FILE.test(e.name)));
  return existsSync(join(ROOT, dir, 'tests')) && walk(join(ROOT, dir, 'tests'));
}

function folders(parent: string): string[] {
  return readdirSync(join(ROOT, parent), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

/** The npm name in `<dir>/package.json`, or an empty string when the folder has none. */
function packageName(dir: string): string {
  const file = join(ROOT, dir, 'package.json');
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { name: string }).name : '';
}

/** Each test step that the repo needs: its name, and the words its line must hold. */
function wanted(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const ts = (name: string, dir: string, pkg: string): void => {
    if (hasTests(dir)) out.set(name, [' runner=vitest ', ` dir=${dir}/ `, ` --project '${pkg}:*'`]);
  };
  for (const m of folders('modules')) {
    ts(`ts:${m}`, `modules/${m}/ts`, packageName(`modules/${m}/ts`));
    if (hasTests(`modules/${m}/py`)) out.set(`py:${m}`, [' runner=pytest ', ` dir=modules/${m}/py/ `]);
  }
  ts('ts:cli', 'cli', '@launchwrighthq/cli');
  ts('ts:tools', 'tools', '@launchwrighthq/tools');
  for (const t of folders('themes')) ts(`ts:theme-${t}`, `themes/${t}`, `@launchwrighthq/theme-${t}`);
  return out;
}

/** Every step of `.devbox/steps`, by name. */
function steps(): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of readFileSync(join(ROOT, '.devbox', 'steps'), 'utf8').split('\n')) {
    const name = /^([a-z0-9:-]+)\s/.exec(line)?.[1];
    if (name !== undefined) out.set(name, line);
  }
  return out;
}

/** The test steps of `.devbox/steps`: the `ts:` and `py:` lines, by name. */
function written(): Map<string, string> {
  return new Map([...steps()].filter(([name]) => /^(?:ts|py):/.test(name)));
}

/** The steps that `after=` of step `name` waits for, directly or through another step. */
function waitsFor(name: string, all: Map<string, string>): Set<string> {
  const out = new Set<string>();
  const visit = (step: string): void => {
    for (const before of /\safter=(\S+)/.exec(all.get(step) ?? '')?.[1].split(',') ?? []) {
      if (out.has(before)) continue;
      out.add(before);
      visit(before);
    }
  };
  visit(name);
  return out;
}

/** The modules whose `[testing] services` in module.toml name Redis. */
function redisModules(): Set<string> {
  const out = new Set<string>();
  for (const m of folders('modules')) {
    const file = join(ROOT, 'modules', m, 'module.toml');
    if (!existsSync(file)) continue;
    const testing = (parse(readFileSync(file, 'utf8')) as { testing?: { services?: string[] } }).testing;
    if (testing?.services?.includes('redis')) out.add(m);
  }
  return out;
}

describe('.devbox/steps', () => {
  it('names one test step per test folder, in that folder, and no other test step', () => {
    const want = wanted();
    const have = written();
    expect([...have.keys()].sort()).toEqual([...want.keys()].sort());
    for (const [name, words] of want) for (const word of words) expect(have.get(name), name).toContain(word);
  });

  it('builds the CLI only through cli-dist.sh, and runs its other users after the cli step', () => {
    const all = steps();
    expect([...all].filter(([, line]) => /\bcli build\b/.test(line)).map(([name]) => name)).toEqual([]);
    const users = [...all].filter(([, line]) => line.includes('cli-dist.sh') || /--only (?:\S+,)?cli[,\s]/.test(line)).map(([name]) => name);
    expect(users.sort()).toEqual(['cli', 'playground', 'ts:tools']);
    for (const name of users.filter((n) => n !== 'cli')) expect([...waitsFor(name, all)], name).toContain('cli');
  });

  it('runs the playground suite as a narrowed vitest step that takes its worker count from devbox', () => {
    // devbox appends the ledger reporter, --maxWorkers and the test files after the final `--`,
    // and gate.sh hands them to lw test. A worker count in the line would replace the runner's.
    const line = steps().get('playground') ?? '';
    for (const word of [' runner=vitest ', ' narrow=failed ', ' dir=playground/ ']) expect(line).toContain(word);
    expect(line.endsWith(' -- ../tools/repo/gate.sh --only cli,playground --')).toBe(true);
    expect(line).not.toMatch(/LW_TEST_WORKERS|--maxWorkers/);
  });

  it('gives the playground step a floor of more than one worker', () => {
    // Without workers=, the runner formula gave the playground 1 worker beside the other runner
    // steps of a full gate, and that run set the length of the whole gate.
    const floor = Number(/\sworkers=(\d+)\s/.exec(steps().get('playground') ?? '')?.[1] ?? 0);
    expect(floor).toBeGreaterThan(1);
  });

  it('runs the test steps of the Redis modules one after another', () => {
    const redis = redisModules();
    const chain = [...written()].filter(([name]) => redis.has(name.slice(3)));
    expect(chain.length).toBeGreaterThan(1);
    for (let i = 1; i < chain.length; i++) {
      const [name, line] = chain[i]!;
      const after = /\safter=(\S+)/.exec(line)?.[1].split(',') ?? [];
      expect(after, `${name} shares the workspace Redis with ${chain[i - 1]![0]}`).toContain(chain[i - 1]![0]);
    }
  });
});
