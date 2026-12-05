// A Python runner on the interpreter of the workspace `.venv`, which `uv sync` fills with every
// `launchwright-*` package. An integration test may start `python`; it may not start `uv`.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { PythonRunner } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';

export const VENV_PYTHON = join(import.meta.dirname, '../../../../../.venv/bin/python');

export const venvPython: PythonRunner = (code, input, cwd) =>
  new Promise((resolve, reject) => {
    const child = spawn(VENV_PYTHON, ['-I', '-c', code], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (b: Buffer) => out.push(b));
    child.stderr.on('data', (b: Buffer) => err.push(b));
    child.once('error', (cause) => reject(new LaunchwrightError('test.python', `Cannot start ${VENV_PYTHON}. Run uv sync.`, { cause })));
    child.once('close', (status) => {
      if (status === 0) resolve(Buffer.concat(out).toString('utf8'));
      else reject(new LaunchwrightError('test.python', `python exited with ${status}: ${Buffer.concat(err).toString('utf8').trim()}`));
    });
    child.stdin.end(input);
  });
