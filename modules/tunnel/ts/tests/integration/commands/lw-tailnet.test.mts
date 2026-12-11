import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { BIN } from '../../support/stubs.mts';
import { STUB_SUFFIX, stubCalls, writeMachineFile } from '../../support/tailnet-bench.mts';

/** The launcher that the package `bin` names. */
const LAUNCHER = join(import.meta.dirname, '..', '..', '..', 'bin', 'lw-tailnet.mjs');

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs `lw-tailnet` in `cwd` with Node, and the stub binaries first on PATH. */
function lwTailnet(cwd: string, env: Record<string, string>, args: string[]): Promise<Result> {
  return new Promise((resolve) => {
    execFile(process.execPath, [LAUNCHER, ...args], { cwd, env: { ...process.env, ...env, PATH: `${BIN}:${process.env.PATH ?? ''}` } }, (error, stdout, stderr) => {
      resolve({ code: error === null ? 0 : typeof error.code === 'number' ? error.code : 1, stdout, stderr });
    });
  });
}

describe('lw-tailnet', () => {
  it('sets up two instances and prints their status in a folder with no project', async () => {
    const dir = await tmpDir();
    const folder = join(dir, 'folder');
    const machineDir = join(dir, 'machine');
    const tailnetDir = join(dir, 'tailnet');
    const argsFile = join(dir, 'args');
    // The machine name of each node comes from the machine file, so the host name of the test machine plays no part.
    await writeMachineFile(machineDir, 'machine = "bench"\n');
    await mkdir(folder);
    const env = { LW_CONFIG_DIR: machineDir, DEV_TAILNET_DIR: tailnetDir, STUB_MODE: 'needs-login', STUB_ARGS_FILE: argsFile };

    const setup = await lwTailnet(folder, env, ['setup', 'a', 'b']);
    expect(setup.code).toBe(0);
    expect(setup.stdout.trimEnd().split('\n').slice(-2)).toEqual([`a\ta-bench.${STUB_SUFFIX}`, `b\tb-bench.${STUB_SUFFIX}`]);
    expect((await stubCalls(argsFile)).filter((line) => / up /.test(line))).toHaveLength(2);

    const status = await lwTailnet(folder, env, ['status']);
    expect(status.code).toBe(0);
    const lines = status.stdout.trimEnd().split('\n');
    expect(lines[0]).toBe(`machine file ${join(machineDir, 'tailnet.toml')}`);
    expect(lines.slice(-2).map((line) => line.split('\t').slice(0, 4))).toEqual([
      ['a', 'stopped', '-', '-'],
      ['b', 'stopped', '-', '-'],
    ]);
  });
});
