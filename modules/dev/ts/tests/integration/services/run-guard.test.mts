import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { guardArgs, startRunGuard } from '../../../src/services/run-guard.mts';
import { alive, until } from '../../support/process.mts';
import { tempDir } from '../../support/project.mts';

const IDLE = 'setInterval(() => {}, 1000)';
const IGNORES_TERM = `process.on('SIGTERM', () => {}); ${IDLE}`;

const children: ChildProcess[] = [];
afterEach(() => {
  for (const c of children.splice(0)) {
    if (c.pid !== undefined && alive(c.pid)) process.kill(-c.pid, 'SIGKILL');
  }
});

/** A detached process: the leader of its own process group, as a surface or a tunnel tool runs. */
function group(script = IDLE): number {
  const child = spawn(process.execPath, ['-e', script], { detached: true, stdio: 'ignore' });
  children.push(child);
  return child.pid!;
}

/** The guard script with its pipe in the hand of the test, which plays `lw dev`. Gives the guard and its exit. */
function guard(killAfterMs: number): { g: ChildProcess; exit: Promise<unknown[]> } {
  const g = spawn(process.execPath, guardArgs(killAfterMs), { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  children.push(g);
  return { g, exit: once(g, 'exit') };
}

describe('guardArgs', () => {
  it('ends every held group when the pipe of the run closes without exit', async () => {
    const a = group();
    const b = group();
    const { g, exit } = guard(60_000);
    g.stdin!.end(`+${a}\n+${b}\n`);
    expect(await exit).toEqual([0, null]);
    await until(() => (!alive(a) && !alive(b) ? true : undefined), 'the held groups to end');
    expect({ a: alive(a), b: alive(b) }).toEqual({ a: false, b: false });
  });

  it('sends SIGKILL to a group that ignores SIGTERM after the wait', async () => {
    const stubborn = group(IGNORES_TERM);
    const { g, exit } = guard(300);
    g.stdin!.end(`+${stubborn}\n`);
    expect(await exit).toEqual([0, null]);
    await until(() => (!alive(stubborn) ? true : undefined), 'the stubborn group to end');
    expect(alive(stubborn)).toBe(false);
  });

  it('leaves a group alone after the run removes it', async () => {
    const kept = group();
    const { g, exit } = guard(60_000);
    g.stdin!.end(`+${kept}\n-${kept}\n`);
    expect(await exit).toEqual([0, null]);
    expect(alive(kept)).toBe(true);
  });
});

/**
 * A stop step that stands for `taskkill`: it appends its stage to `log`. The request does
 * nothing more, as for a console program, and the forced stage ends the process group of `pid`.
 */
function recordedStep(log: string, stage: 'ask' | 'force', pid: number) {
  const script = "require('node:fs').appendFileSync(process.argv[1], process.argv[2] + '\\n'); if (process.argv[2] === 'force') process.kill(-Number(process.argv[3]), 'SIGKILL');";
  return { kind: 'run', file: process.execPath, args: ['-e', script, log, stage, String(pid)] };
}

describe('the guard script with the stop steps of a process tree', () => {
  it('runs the ask step of each tree when the run is gone, then the force step after the wait', async () => {
    const log = join(await tempDir(), 'steps.log');
    const tree = group(IGNORES_TERM);
    const { g, exit } = guard(300);
    g.stdin!.end(`+${tree} ${JSON.stringify({ ask: recordedStep(log, 'ask', tree), force: recordedStep(log, 'force', tree) })}\n`);
    expect(await exit).toEqual([0, null]);
    await until(() => (!alive(tree) ? true : undefined), 'the tree to end');
    expect(await readFile(log, 'utf8')).toBe('ask\nforce\n');
  });

  it('keeps a tree whose ask step fails, reports the error on stderr, and runs its force step', async () => {
    const log = join(await tempDir(), 'steps.log');
    const tree = group(IGNORES_TERM);
    const g = spawn(process.execPath, guardArgs(300), { detached: true, stdio: ['pipe', 'ignore', 'pipe'] });
    children.push(g);
    const exit = once(g, 'exit');
    let stderr = '';
    g.stderr!.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    // An unknown signal name makes process.kill throw ERR_UNKNOWN_SIGNAL, an error that is neither ESRCH nor EPERM.
    const ask = { kind: 'signal', pid: tree, signal: 'SIGNOPE' };
    g.stdin!.end(`+${tree} ${JSON.stringify({ ask, force: recordedStep(log, 'force', tree) })}\n`);
    expect(await exit).toEqual([0, null]);
    await until(() => (!alive(tree) ? true : undefined), 'the tree to end');
    expect(await readFile(log, 'utf8')).toBe('force\n');
    expect(stderr).toContain(`lw dev run guard: the ask step of ${tree} failed: `);
  });

  it('runs no step for a tree that the run removed', async () => {
    const log = join(await tempDir(), 'steps.log');
    const kept = group();
    const { g, exit } = guard(300);
    g.stdin!.end(`+${kept} ${JSON.stringify({ ask: recordedStep(log, 'ask', kept), force: recordedStep(log, 'force', kept) })}\n-${kept}\n`);
    expect(await exit).toEqual([0, null]);
    const text = await readFile(log, 'utf8').catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT') return '';
      throw cause;
    });
    expect({ text, kept: alive(kept) }).toEqual({ text: '', kept: true });
  });
});

describe('startRunGuard', () => {
  it('signals no group after close at the end of a teardown', async () => {
    const kept = group();
    const errors: string[] = [];
    const g = startRunGuard((line) => errors.push(line));
    g.add(kept);
    g.close();
    await until(() => (!alive(g.pid!) ? true : undefined), 'the guard to exit');
    expect({ kept: alive(kept), errors }).toEqual({ kept: true, errors: [] });
  });
});
