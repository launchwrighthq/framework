import { spawn } from 'node:child_process';
import { LaunchwrightError } from '@launchwrighthq/kernel';

export interface ProcessResult {
  /** The exit code, or null when a signal ended the process. */
  code: number | null;
  /** The last 4 KiB of standard error. */
  stderr: string;
}

export interface ProcessOptions {
  /** The bytes for standard input. */
  input: Uint8Array;
  timeoutMs: number;
  signal?: AbortSignal;
}

/**
 * Runs a program with arguments (no shell) and gives its exit code and the end of standard error.
 * The `ffmpeg` motion driver uses it. A test binds a fake runner in `PROCESS_RUNNER`.
 */
export type ProcessRunner = (command: string, args: readonly string[], opts: ProcessOptions) => Promise<ProcessResult>;

const STDERR_TAIL = 4096;

/** The default runner: `child_process.spawn` without a shell. A timeout or an abort kills the process. */
export const spawnRunner: ProcessRunner = (command, args, opts) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      stdio: ['pipe', 'ignore', 'pipe'],
      timeout: opts.timeoutMs,
      killSignal: 'SIGKILL',
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (s: string) => {
      stderr = (stderr + s).slice(-STDERR_TAIL);
    });
    child.once('error', (cause) => {
      reject(new LaunchwrightError('renderer.process.spawn', `Cannot run ${command}: ${cause.message}`, { cause, context: { command } }));
    });
    child.once('close', (code) => {
      resolve({ code, stderr });
    });
    // A process that exits before it reads all input closes the pipe. The exit code reports that case.
    child.stdin.once('error', () => child.stdin.destroy());
    child.stdin.end(opts.input);
  });
