import { cpSync, mkdtempSync, realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The stub binaries of the tunnel module. They print the output of the real tools and open no connection. */
const STUB_SOURCE = join(import.meta.dirname, '..', '..', '..', '..', 'tunnel', 'fixtures', 'bin');
let stubDir: string | undefined;

/**
 * A copy of the stub binaries in the temp folder of the test worker. The process guard of
 * `lw test` lets a test start a stub of its own module or of its temp folder, and no other file.
 */
export function tunnelBin(): string {
  if (stubDir === undefined) {
    stubDir = realpathSync(mkdtempSync(join(tmpdir(), 'lw-stub-bin-')));
    cpSync(STUB_SOURCE, stubDir, { recursive: true });
  }
  return stubDir;
}

/** The suffix that the stub `tailscale` gives each DNS name. */
export const STUB_SUFFIX = 'tail1234.ts.net';

/** Driver config `tunnel.drivers.tailscale` that runs the stub binaries with the instances in `tailnetDir`. */
export function stubTailscale(tailnetDir: string, env: Record<string, string> = {}): Record<string, unknown> {
  return { binary: join(tunnelBin(), 'tailscale'), daemonBinary: join(tunnelBin(), 'tailscaled'), tailnetDir, env };
}

/** The state folder of an instance, which the stub reads as a node that is logged in. */
export async function makeInstance(tailnetDir: string, name: string): Promise<string> {
  const dir = join(tailnetDir, name);
  await mkdir(dir, { recursive: true });
  return dir;
}

/** The lines of a stub args file, or none before the first call. */
export async function stubCalls(argsFile: string): Promise<string[]> {
  const text = await readFile(argsFile, 'utf8').catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return '';
    throw cause;
  });
  return text.split('\n').filter((line) => line !== '');
}

/** Writes the machine file `tailnet.toml` of `machineDir`. */
export async function writeMachineFile(machineDir: string, text: string): Promise<string> {
  await mkdir(machineDir, { recursive: true });
  const file = join(machineDir, 'tailnet.toml');
  await writeFile(file, text);
  return file;
}
