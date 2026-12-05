// The child processes of the deploy steps: one call, its exit code and its output lines.
import { spawn } from 'node:child_process';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** One child process. `env` is the whole env of the child: a step passes the run key set. */
export interface ProcessCall {
  command: string;
  args: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string>>;
  /** Text for stdin, such as a password. Never put a secret in `args`. */
  stdin?: string;
}

export interface ProcessResult {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs one child process to its end. `line` gets each line of stdout and stderr as it comes. A
 * non-zero exit is a result. A process that cannot start throws `deploy.step.spawn`.
 */
export type ProcessRunner = (call: ProcessCall, line?: (text: string) => void) => Promise<ProcessResult>;

/** Splits a stream into lines: `push` gives each complete line to `line`, and `end` gives the last part. */
function lineSplitter(line: (text: string) => void): { push(chunk: string): void; end(): void } {
  let rest = '';
  return {
    push(chunk) {
      const parts = (rest + chunk).split('\n');
      rest = parts.pop() ?? '';
      for (const p of parts) line(p);
    },
    end() {
      if (rest !== '') line(rest);
      rest = '';
    },
  };
}

/** The real runner: `spawn` with no shell. */
export const spawnProcess: ProcessRunner = (call, line = () => undefined) =>
  new Promise((resolve, reject) => {
    const child = spawn(call.command, [...call.args], { cwd: call.cwd, env: { ...call.env }, stdio: ['pipe', 'pipe', 'pipe'] });
    const out: string[] = [];
    const err: string[] = [];
    const outLines = lineSplitter(line);
    const errLines = lineSplitter(line);
    child.stdout.setEncoding('utf8').on('data', (c: string) => {
      out.push(c);
      outLines.push(c);
    });
    child.stderr.setEncoding('utf8').on('data', (c: string) => {
      err.push(c);
      errLines.push(c);
    });
    child.on('error', (cause) => {
      reject(new LaunchwrightError('deploy.step.spawn', `cannot run ${call.command}: ${cause.message}`, { cause, context: { command: call.command, cwd: call.cwd } }));
    });
    child.on('close', (code, signal) => {
      outLines.end();
      errLines.end();
      resolve({ code: code ?? (signal ? 128 : 1), stdout: out.join(''), stderr: err.join('') });
    });
    child.stdin.end(call.stdin ?? '');
  });

/** The last line of a result that names why it failed: stderr first, else stdout. */
export function failureLine(r: ProcessResult): string {
  const lines = (r.stderr.trim() || r.stdout.trim()).split('\n');
  return lines.at(-1) ?? '';
}
