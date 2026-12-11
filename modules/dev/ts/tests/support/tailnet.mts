import { cpSync, mkdtempSync, realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { type AdminChanges, hostsPath, replaceHostsBlock, servicePaths, type TailnetTools } from '@launchwrighthq/tunnel';
import type { TailnetDeps, TailnetHost } from '../../src/index.mts';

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

/** Two binaries of a machine where no daemon answers, for a test that starts no process. */
export const NO_DAEMON: TailnetTools = {
  async cli(_endpoint, args) {
    throw new LaunchwrightError('tunnel.command.failed', `tailscale ${args.join(' ')} failed with code 1.`);
  },
  async daemon() {
    throw new LaunchwrightError('tunnel.exited', 'this test starts no daemon');
  },
};

export interface FakeTailnet {
  deps: TailnetDeps;
  /** The files that need the administrator, by path: the hosts file and the service files. Null means absent. */
  files: Record<string, string | null>;
  /** The changes of each administrator step that ran. */
  adminSteps: AdminChanges[];
  /** Each program call: the file, then its arguments. */
  runs: string[][];
  /** What the next administrator step and the next program call answer. */
  answers: { adminCode: number; run: (file: string, args: string[]) => Promise<{ code: number; output: string }> };
}

/**
 * The outside effects of the tailnet verbs with no administrator and no program. A passed
 * administrator step writes its changes into `files`, so the next sync sees them.
 */
export function fakeTailnet(machineDir: string, host: Partial<TailnetHost> = {}): FakeTailnet {
  const full: TailnetHost = { platform: 'linux', env: {}, home: machineDir, machineDir, hostName: 'bench.example.test', nodeBinary: process.execPath, user: 'dev', isTTY: true, ...host };
  const files: Record<string, string | null> = { [hostsPath(full.platform, full.env)]: '127.0.0.1 localhost\n' };
  for (const path of servicePaths(full.platform, machineDir)) files[path] = null;
  const adminSteps: AdminChanges[] = [];
  const runs: string[][] = [];
  const answers: FakeTailnet['answers'] = { adminCode: 0, run: async () => ({ code: 0, output: '1.90.0\n' }) };
  const deps: TailnetDeps = {
    host: full,
    async admin(_file, _args, changes) {
      adminSteps.push(changes);
      if (answers.adminCode !== 0) return answers.adminCode;
      if (changes.hosts !== undefined) files[changes.hosts.path] = replaceHostsBlock(files[changes.hosts.path] ?? '', changes.hosts.block);
      for (const part of changes.parts) files[part.path] = part.text ?? null;
      return 0;
    },
    run(file, args) {
      runs.push([file, ...args]);
      return answers.run(file, args);
    },
    probe: async () => ({ held: false }),
    exists: () => true,
    readText: async (path) => (path in files ? (files[path] ?? null) : readTextOrNull(path)),
  };
  return { deps, files, adminSteps, runs, answers };
}

/** Writes the machine file `tailnet.toml` of `machineDir`. */
export async function writeMachineFile(machineDir: string, text: string): Promise<string> {
  await mkdir(machineDir, { recursive: true });
  const file = join(machineDir, 'tailnet.toml');
  await writeFile(file, text);
  return file;
}
