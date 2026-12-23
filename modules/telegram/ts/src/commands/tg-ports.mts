// What `lw tg account` and `lw tg setup` need from outside: the env file, the terminal, the Telegram
// connection and the time. Tests pass fakes.
import { spawn } from 'node:child_process';
import { type Clock, jsonLogger, LaunchwrightError, type Logger, systemClock } from '@launchwrighthq/kernel';
import type { EnvValues } from '../bots/services/setup/accounts.mts';
import { probeVideo, type VideoProbe } from '../bots/services/setup/upload.mts';
import type { FetchFn } from '../engine/services/api.mts';
import { type ConnectLink, connectLink, type LoginOptions } from '../mtproto/index.mts';
import { type Prompts, terminalPrompts } from './terminal.mts';

/** Writes keys into an env file of the project. No error holds a value. */
export interface EnvWriter {
  set(file: string, key: string, value: string): Promise<void>;
  unset(file: string, key: string): Promise<void>;
}

/** The options that the CLI gives a `tg` command without an app. */
export interface TgProjectOptions {
  /** The project root. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The config sections. */
  config?: Record<string, unknown>;
  /** The environment of `lw --env`. */
  env?: string;
  /** The values of the env file of `--env`. */
  envValues?: EnvValues;
  /** The path of that file, relative to the project root. */
  envFile?: string;
  /** The key set of `.env.ci`, the CI secrets and the shell. */
  runKeys?: { values: EnvValues };
  ports?: Partial<TgPorts>;
}

export interface TgPorts {
  envWriter: EnvWriter;
  /** Throws when the command has no terminal. */
  prompts(): Prompts;
  connect: ConnectLink;
  /** The fake sign-in of a test. */
  login: Pick<LoginOptions, 'connect' | 'passwordProof'>;
  fetch?: FetchFn;
  probe: VideoProbe;
  clock: Clock;
  random(): number;
  logger: Logger;
}

/**
 * Runs `lw env <args>` with the `lw` of this process, so the env engine checks the key and the file.
 * The value goes on standard input, never in an argument. The Node flags go along, because an `lw`
 * that runs from source needs its TypeScript loader.
 */
function lwEnv(cwd: string, args: readonly string[], value?: string): Promise<void> {
  const script = process.argv[1];
  if (script === undefined) throw new LaunchwrightError('telegram.command.env', 'Cannot tell which lw runs this command: process.argv has no script.');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...process.execArgv, script, 'env', ...args], { cwd, stdio: ['pipe', 'ignore', 'pipe'] });
    let problem = '';
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (problem += chunk));
    child.on('error', (cause) => reject(new LaunchwrightError('telegram.command.env', `Cannot start lw env ${args[0]}.`, { cause })));
    child.on('close', (code) => {
      if (code === 0) return resolve();
      const text = value ? problem.replaceAll(value, '<value>') : problem;
      reject(new LaunchwrightError('telegram.command.env', `lw env ${args.slice(0, 2).join(' ')} failed: ${text.trim()}`));
    });
    child.stdin.end(value === undefined ? '' : `${value}\n`);
  });
}

export const lwEnvWriter = (cwd: string): EnvWriter => ({
  set: (file, key, value) => lwEnv(cwd, ['set', key, '--file', file], value),
  unset: (file, key) => lwEnv(cwd, ['unset', key, file]),
});

export function portsOf({ cwd, err, ports }: TgProjectOptions): TgPorts {
  return { envWriter: lwEnvWriter(cwd), prompts: terminalPrompts, connect: connectLink, login: {}, probe: probeVideo, clock: systemClock, random: Math.random, logger: jsonLogger({ write: err, level: 'warn' }), ...ports };
}

/** The env values of a command: the env file of `--env`, then the operator keys and the shell. An empty value sets nothing. */
export function valuesOf({ envValues = {}, runKeys }: TgProjectOptions): EnvValues {
  const set = Object.entries(runKeys?.values ?? {}).filter(([, value]) => value);
  return { ...envValues, ...Object.fromEntries(set) };
}
