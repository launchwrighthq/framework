import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runCommand } from '@launchwrighthq/kernel/args';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { MACHINE_DEFAULTS, type Tailnet, type TailnetInstance, type TailnetVerbs, tailnetVerbs } from '../../src/index.mts';
import { type FakeTailnetDeps, fakeTailnetDeps } from '../../src/testing/index.mts';
import { BIN } from './stubs.mts';

/** The command that the verbs of a bench name. */
export const COMMAND = 'lw-tailnet';
/** The machine part of each node name: the host name of the fake machine to its first dot. */
export const MACHINE = 'bench';
/** The suffix that the stub `tailscale` gives each DNS name. */
export const STUB_SUFFIX = 'tail1234.ts.net';
/** An address and an allowed entry of the documentation ranges. */
export const LAN = { address: '192.0.2.10', allow: '192.0.2.20' };
export const HOOK = '/opt/hooks/dns-record';

export const dns = (instance: string): string => `${instance}-${MACHINE}.${STUB_SUFFIX}`;

/** The `tailscale up` line of one instance, without the socket argument. */
export const up = (instance: string, tags: readonly string[], keyFile?: string): string =>
  [`up --login-server=${MACHINE_DEFAULTS.loginServer}`, `--hostname=${instance}-${MACHINE}`, `--advertise-tags=${tags.join(',')}`, ...(keyFile === undefined ? [] : [`--auth-key=file:${keyFile}`])].join(' ');

/** The lines of a stub args file, or none before the first call. */
export async function stubCalls(argsFile: string): Promise<string[]> {
  const text = await readFile(argsFile, 'utf8').catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return '';
    throw cause;
  });
  return text.split('\n').filter((line) => line !== '');
}

/** The suffix of another tailnet than the one of the stub. */
export const OTHER_SUFFIX = 'example-tailnet.ts.net';

/**
 * A state folder under `tailnetDir` whose daemon answers, with the running node `<instance>-<machine>`
 * on the tailnet `suffix`, as an older tool leaves an instance.
 */
export async function runningInstance(tailnetDir: string, name: string, suffix: string, machine = 'laptop'): Promise<void> {
  const state = join(tailnetDir, name);
  await mkdir(state, { recursive: true });
  await writeFile(join(state, 'tailscaled.sock'), 'external');
  await writeFile(join(state, 'hostname'), `${name}-${machine}`);
  await writeFile(join(state, 'backend-state'), 'Running');
  await writeFile(join(state, 'suffix'), suffix);
}

/** Writes the machine file `tailnet.toml` of `machineDir`. */
export async function writeMachineFile(machineDir: string, text: string): Promise<string> {
  await mkdir(machineDir, { recursive: true });
  const file = join(machineDir, 'tailnet.toml');
  await writeFile(file, text);
  return file;
}

export interface Bench {
  fake: FakeTailnetDeps;
  tailnetDir: string;
  machineDir: string;
  argsFile: string;
  out: string[];
  err: string[];
  /** Runs one verb as a command does: a `UsageError` gives 2, another `LaunchwrightError` prints `<command> <verb>: <code>: <message>` and gives 1. */
  run(verb: keyof TailnetVerbs, call: (v: TailnetVerbs, t: Tailnet) => Promise<number>): Promise<number>;
  /** The `tailscale up` calls so far, without the socket argument. */
  ups(): Promise<string[]>;
}

/** The surface instance `web` and the broker instance `broker`. */
export const PROJECT: readonly TailnetInstance[] = [
  { name: 'web', broker: false },
  { name: 'broker', broker: true },
];

/**
 * The verbs on the stub binaries, with a new machine folder and instance root. A new node of the
 * stub has no login until `up`. `instances` undefined is the scope of the machine.
 */
export async function tailnetBench(o: { driver?: Record<string, unknown>; instances?: readonly TailnetInstance[]; env?: Record<string, string> } = { instances: PROJECT }): Promise<Bench> {
  const scratch = await tmpDir();
  const tailnetDir = join(scratch, 'tailnet');
  const machineDir = join(scratch, 'machine');
  const argsFile = join(scratch, 'args');
  const env = { STUB_MODE: 'needs-login', STUB_ARGS_FILE: argsFile, ...o.env };
  const driver = { binary: join(BIN, 'tailscale'), daemonBinary: join(BIN, 'tailscaled'), tailnetDir, env, ...o.driver };
  const fake = fakeTailnetDeps(machineDir);
  const out: string[] = [];
  const err: string[] = [];
  return {
    fake,
    tailnetDir,
    machineDir,
    argsFile,
    out,
    err,
    run(verb, call) {
      const t: Tailnet = { ...fake.deps, command: COMMAND, driver, ...(o.instances === undefined ? {} : { instances: o.instances }), out: (l) => out.push(l), err: (l) => err.push(l) };
      return runCommand(() => call(tailnetVerbs, t), { err: (l) => err.push(l), prefix: `${COMMAND} ${verb}: ` });
    },
    ups: async () => (await stubCalls(argsFile)).filter((line) => / up /.test(line)).map((line) => line.slice(line.indexOf(' up ') + 1)),
  };
}
