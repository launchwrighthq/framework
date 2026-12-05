import { execFile } from 'node:child_process';
import { LaunchwrightError } from '@launchwrighthq/kernel';

export interface ProcessResult {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs `command` with `args` in `cwd` and gives its exit code and output. A non-zero exit is a
 * result. A command that does not start throws `lab.process`.
 */
export function runProcess(command: string, args: string[], cwd: string): Promise<ProcessResult> {
  return new Promise((done, fail) => {
    execFile(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = (err as { code?: unknown } | null)?.code;
      if (err && typeof code !== 'number') {
        fail(new LaunchwrightError('lab.process', `Cannot run ${command} in ${cwd}`, { cause: err, context: { command, cwd } }));
        return;
      }
      done({ code: typeof code === 'number' ? code : 0, stdout, stderr });
    });
  });
}
