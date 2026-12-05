import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../src/main.mts';

const framework = fileURLToPath(new URL('../../fixtures/framework', import.meta.url));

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

const values = (text: string) =>
  text
    .split('\n')
    .filter((l) => l !== '' && !l.startsWith(':'))
    .map((l) => l.split('\t')[0]);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('lw __complete', () => {
  // The 100 ms limit of completion is a property of the built lw process. The playground test
  // tests/timing/completion.test.mts checks it, so this test checks the answer only.
  it('returns check for "module"', async () => {
    const io = capture();
    const code = await main(['__complete', '--', 'module', ''], { cwd: framework });
    expect(code).toBe(0);
    expect(values(io.out.join(''))).toEqual(['check']);
  });

  it('lists the top-level commands and hides __complete', async () => {
    const io = capture();
    await main(['__complete', '--', ''], { cwd: framework });
    const got = values(io.out.join(''));
    expect(got).toEqual(expect.arrayContaining(['module', 'doctor', 'completion']));
    expect(got).not.toContain('__complete');
  });

  it('completes module names from the module manifests', async () => {
    const io = capture();
    await main(['__complete', '--', 'module', 'check', 'no-'], { cwd: framework });
    expect(values(io.out.join(''))).toEqual(
      expect.arrayContaining(['no-contract', 'no-fake', 'no-provider', 'no-settings']),
    );
    expect(values(io.out.join(''))).not.toContain('good');
  });

  it('completes shell names for completion print', async () => {
    const io = capture();
    await main(['__complete', '--', 'completion', 'print', ''], { cwd: framework });
    expect(values(io.out.join(''))).toEqual(['bash', 'zsh', 'fish']);
  });
});

describe('lw completion', () => {
  it('prints a bash script that calls lw __complete', async () => {
    const io = capture();
    const code = await main(['completion', 'print', 'bash'], { cwd: framework });
    expect(code).toBe(0);
    const text = io.out.join('');
    expect(text).toContain('lw __complete --');
    expect(text).not.toMatch(/lw complete --/);
  });

  it('rejects an unknown shell with exit 2', async () => {
    const io = capture();
    const code = await main(['completion', 'print', 'tcsh'], { cwd: framework });
    expect(code).toBe(2);
    expect(io.err.join('')).toContain('tcsh');
  });

  it('installs the fish script under the home folder', async () => {
    const home = await mkdtemp(join(tmpdir(), 'lw-home-'));
    const io = capture();
    const code = await main(['completion', 'install', 'fish'], { cwd: framework, home });
    expect(code).toBe(0);
    const path = join(home, '.config', 'fish', 'completions', 'lw.fish');
    expect(await readFile(path, 'utf8')).toContain('lw __complete --');
    expect(io.out.join('')).toContain(path);
  });
});
