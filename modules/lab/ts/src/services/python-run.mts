// A model run or a Python data run: `uv run lw-lab run <slug> <flags>` in the project root. The
// settings go to its stdin as JSON, so no key shows in the process list. Its output streams.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { RunFlags } from './cost.mts';

export type LineSink = (line: string) => void;

export interface SpawnLinesOptions {
  cwd: string;
  stdin: string;
  onLine: LineSink;
  onErrLine: LineSink;
}

/** Runs a command, writes `stdin` to it and gives each output line. Resolves with the exit code. */
export type LineSpawner = (command: string, args: string[], opts: SpawnLinesOptions) => Promise<number>;

export const spawnLines: LineSpawner = (command, args, opts) =>
  new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: opts.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    createInterface({ input: child.stdout }).on('line', opts.onLine);
    createInterface({ input: child.stderr }).on('line', opts.onErrLine);
    child.on('error', (cause) => fail(new LaunchwrightError('lab.process', `Cannot run ${command} in ${opts.cwd}`, { cause, context: { command, cwd: opts.cwd } })));
    child.on('close', (code) => done(code ?? 1));
    child.stdin.end(opts.stdin);
  });

/** The arguments of `uv` for `lw-lab run`. */
export function lwLabArgs(slug: string, flags: RunFlags, commit: string): string[] {
  return [
    'run',
    'lw-lab',
    'run',
    slug,
    '--commit',
    commit,
    '--settings',
    '-',
    ...(flags.dryRun ? ['--dry-run'] : []),
    ...(flags.allowNetwork ? ['--allow-network'] : []),
    ...(flags.rent ? ['--rent'] : []),
    ...(flags.maxUsd !== undefined ? ['--max-usd', String(flags.maxUsd)] : []),
    ...(flags.concurrency ? ['--concurrency', flags.concurrency.join(',')] : []),
    ...(flags.baseline !== undefined ? ['--baseline', flags.baseline] : []),
  ];
}

export interface PythonRunOptions {
  commit: string;
  /**
   * The sections `lab`, `llm` and `db`, `keys`: the API key of each `keyRef`, and `inputFiles`:
   * the file that holds each `input.json` key of a data run.
   */
  settings: Record<string, unknown>;
  spawn: LineSpawner;
  out: LineSink;
  err: LineSink;
}

/** Runs `lw-lab` and gives its exit code and the id of the run that it started or resumed. */
export async function runPython(root: string, slug: string, flags: RunFlags, opts: PythonRunOptions): Promise<{ code: number; runId: string | null }> {
  let runId: string | null = null;
  const onLine = (line: string): void => {
    runId = /^run (\S+) (?:started|resumed)$/.exec(line)?.[1] ?? runId;
    opts.out(line);
  };
  const code = await opts.spawn('uv', lwLabArgs(slug, flags, opts.commit), { cwd: root, stdin: JSON.stringify(opts.settings), onLine, onErrLine: opts.err });
  return { code, runId };
}
