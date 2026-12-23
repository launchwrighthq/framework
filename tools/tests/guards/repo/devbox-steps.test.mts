// `lw test targets sync` writes .devbox/steps, and the `targets` step compares it. This guard reads
// the test folders on its own, so a fault of the generator that drops a folder or a check shows.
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

/** The step that holds each check of tools/repo/gate.sh. A name that ends in `:` has one step per package. */
const HOLDS: Record<string, readonly string[]> = {
  deps: ['deps'],
  cli: ['cli'],
  typecheck: ['typecheck:'],
  test: ['ts:', 'py:'],
  contracts: ['ts:'],
  ruff: ['ruff'],
  mypy: ['mypy'],
  lint: ['lint:', 'lint:playground', 'lint:python', 'lint:imports'],
  docs: ['docs'],
  'module-check': ['cli'],
  harness: ['cli'],
  targets: ['targets'],
  'consumer-types': ['consumer-types:'],
  examples: ['examples'],
  playground: ['playground', 'playground-check', 'playground-python'],
};

describe('.devbox/steps', () => {
  it('holds every step of tools/repo/gate.sh but install, which the devbox setup runs', () => {
    const gate = /^steps_all=\((.*)\)$/m.exec(readFileSync(join(ROOT, 'tools', 'repo', 'gate.sh'), 'utf8'))?.[1]?.split(' ') ?? [];
    expect(Object.keys(HOLDS).sort()).toEqual(gate.filter((name) => name !== 'install').sort());
    const names = [...steps().keys()];
    for (const [check, held] of Object.entries(HOLDS)) for (const step of held) expect(names.some((name) => (step.endsWith(':') ? name.startsWith(step) : name === step)), `${check} in ${step}`).toBe(true);
  });

  it('checks the types, the lint and the consumer types of every package in its own step', () => {
    const packages = [...folders('modules').filter((m) => packageName(`modules/${m}/ts`) !== ''), ...folders('themes').map((t) => `theme-${t}`)];
    const apps = folders('playground/apps').filter((app) => /"typecheck":/.test(existsSync(join(ROOT, 'playground/apps', app, 'package.json')) ? readFileSync(join(ROOT, 'playground/apps', app, 'package.json'), 'utf8') : ''));
    const named = (prefix: string): string[] => [...steps().keys()].filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length)).sort();
    expect(named('typecheck:')).toEqual([...packages, 'cli', ...apps.map((app) => `playground-${app}`)].sort());
    expect(named('lint:')).toEqual([...packages, 'cli', 'tools', 'playground', 'python', 'imports'].sort());
    expect(named('consumer-types:')).toEqual([...packages].sort());
  });

  it('gives every runner step one retry', () => {
    const runners = [...steps()].filter(([, line]) => / runner=/.test(line));
    expect(runners.filter(([, line]) => !line.includes(' retry=1 ')).map(([name]) => name)).toEqual([]);
  });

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
    expect(users.sort()).toEqual(['cli', 'playground', 'playground-check', 'ts:tools']);
    for (const name of users.filter((n) => n !== 'cli')) expect([...waitsFor(name, all)], name).toContain('cli');
  });

  it('runs the playground suite as a vitest step that takes its worker count from devbox', () => {
    // devbox appends the ledger reporter, --maxWorkers and the test files after the final `--`,
    // and gate.sh hands them to lw test. A worker count in the line would replace the runner's.
    const line = steps().get('playground') ?? '';
    for (const word of [' runner=vitest ', ' dir=playground/ ']) expect(line).toContain(word);
    expect(line.endsWith(' -- ../tools/repo/gate.sh --only cli,playground --')).toBe(true);
    expect(line).not.toMatch(/LW_TEST_WORKERS|--maxWorkers/);
    // narrow=failed would run the failed files alone also after a change of a file that all tests read.
    expect(line).not.toContain(' narrow=');
    // A partial test file runs only after a change of a step input, so each synced file is one. The
    // digest of a package.json leaves its scripts out, so the file of the CLI build counts whole.
    expect(line).toContain(' inputs=*,cli/package.json ');
  });

  it('never starts lw test through devbox inside a step', () => {
    const gate = readFileSync(join(ROOT, 'tools', 'repo', 'gate.sh'), 'utf8').split('\n');
    const calls = gate.filter((line) => !line.startsWith('#') && /(?:playground_lw|tools\/repo\/test\.mts|main\.mjs") test\b|tools\/repo\/test\.mts --/.test(line));
    expect(calls.length).toBeGreaterThan(3);
    expect(calls.filter((line) => !line.includes('--direct'))).toEqual([]);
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
