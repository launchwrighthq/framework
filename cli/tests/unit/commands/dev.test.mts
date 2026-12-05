import { mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FLEET_MODES } from '@launchwrighthq/dev';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { configDir, runsWithoutProject } from '../../../src/commands/dev.mts';
import { main } from '../../../src/main.mts';
import { writeCompletionData } from '../../../src/project-data.mts';


function capture() {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    out.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
    err.push(String(chunk));
    return true;
  });
  return { out, err };
}

afterEach(() => {
  vi.restoreAllMocks();
});

async function temp(): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), 'lw-cli-dev-')));
}

/** The words that `lw __complete` offers for `line` in `cwd`. */
async function completions(line: string[], cwd = '/'): Promise<string[]> {
  const io = capture();
  expect(await main(['__complete', '--', ...line], { cwd })).toBe(0);
  vi.restoreAllMocks();
  return io.out
    .join('')
    .split('\n')
    .map((l) => l.split('\t')[0] as string)
    .filter((w) => w !== '' && !w.startsWith(':'));
}

describe('configDir', () => {
  it('takes LW_CONFIG_DIR, then XDG_CONFIG_HOME, then ~/.config', () => {
    const ctx = { cwd: '/', home: '/home/u' };
    expect(configDir(ctx, { LW_CONFIG_DIR: '/x' })).toBe('/x');
    expect(configDir(ctx, { XDG_CONFIG_HOME: '/xdg' })).toBe('/xdg/launchwright');
    expect(configDir(ctx, {})).toBe('/home/u/.config/launchwright');
  });
});

describe('runsWithoutProject', () => {
  it('accepts lw ps and lw dev ps outside a project, and nothing else', () => {
    expect([['ps'], ['dev', 'ps'], ['dev'], ['dev', 'stop'], ['stop'], []].map(runsWithoutProject)).toEqual([true, true, false, false, false, false]);
  });
});

describe('lw dev commands', () => {
  it('runs lw dev ps and the old lw ps outside a project', async () => {
    const dir = await temp();
    for (const cmd of [['dev', 'ps'], ['ps']]) {
      const io = capture();
      expect(await main(cmd, { cwd: dir, configDir: join(dir, 'config') })).toBe(0);
      expect(io.out.join('')).toBe('no lw dev runs\n');
      vi.restoreAllMocks();
    }
  });

  it('needs a project for lw dev, its subcommands and the old names', async () => {
    const dir = await temp();
    for (const cmd of [['dev'], ['dev', 'status'], ['dev', 'services', 'up'], ['dev', 'tunnel', 'status'], ['dev', 'stop'], ['services', 'up'], ['tunnel', 'status'], ['stop']]) {
      const io = capture();
      expect(await main(cmd, { cwd: dir })).toBe(2);
      expect(io.err.join('')).toBe(`no launchwright.config.ts found from ${dir} upward\n`);
      vi.restoreAllMocks();
    }
  });

  it('lists lw dev in lw --help and hides the old names', async () => {
    const io = capture();
    expect(await main(['--help'], { cwd: '/' })).toBe(0);
    const commands = io.out
      .join('')
      .split('\n')
      .map((l) => /^ {2}([a-z:-]+)/.exec(l)?.[1])
      .filter((w) => w !== undefined);
    expect(commands).toContain('dev');
    expect(commands.filter((w) => ['ps', 'stop', 'services', 'tunnel'].includes(w))).toEqual([]);
  });

  it('completes lw dev at the top and its subcommands after dev', async () => {
    const top = await completions(['']);
    expect(top).toContain('dev');
    expect(top.filter((w) => ['ps', 'stop', 'services', 'tunnel'].includes(w))).toEqual([]);
    expect(await completions(['dev', ''])).toEqual(expect.arrayContaining(['ps', 'stop', 'status', 'services', 'tunnel']));
    expect(await completions(['dev', 'services', ''])).toEqual(['up', 'down', 'status', 'logs']);
  });

  it('completes the fleet modes and the rent pools of the project', async () => {
    const root = await temp();
    await writeFile(join(root, 'launchwright.config.ts'), 'export default {};\n');
    await writeCompletionData(root, { gpu: { plan: { pools: { speech: {}, vision: {} } } } });
    expect(await completions(['dev', '--fleet', ''], root)).toEqual([...FLEET_MODES]);
    expect(await completions(['dev', '--rent', ''], root)).toEqual(['speech=1', 'vision=1']);
  });
});
