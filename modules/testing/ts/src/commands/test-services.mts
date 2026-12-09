// `lw test services up|down|status [service...]`: the machine-wide `lw-test` Compose project of the
// dev module. `lw test` loads this file by dynamic import.
import type { TestServiceKind } from '../services/dev-api.mts';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { checkoutOf, type ServicesOptions, startServices, TEST_SERVICE_KINDS as KINDS, testServices } from '../services/test-services.mts';
import { testingConfig } from '../config.mts';
import { sectionOf, type TestCommandOptions, type TestSubcommand } from './test.command.mts';

const USAGE = `usage: lw test services up|down|status [${KINDS.join('|')} ...]`;

/** The options of a test that builds the subcommand. They win over the options that `lw test` gives to `run`. */
export interface TestSubcommandOptions extends ServicesOptions {
  /** The checkout root. Default: the nearest folder with `.git` from `cwd` of `lw test`, else from the working folder. */
  root?: string;
  out?: (line: string) => void;
  err?: (line: string) => void;
}

/** The root, `out` and `err` of one run: the factory options, then the options of `lw test`, then the defaults. */
export function runIo(opts: TestSubcommandOptions, cmd: TestCommandOptions | undefined): { root: string; out: (line: string) => void; err: (line: string) => void } {
  return {
    root: opts.root ?? checkoutOf(cmd?.cwd),
    out: opts.out ?? cmd?.out ?? ((line: string) => process.stdout.write(`${line}\n`)),
    err: opts.err ?? cmd?.err ?? ((line: string) => process.stderr.write(`${line}\n`)),
  };
}

/** `testing.servicesWaitSeconds` and `testing.servicesLockWaitMs` of the project config of `lw test`. */
export function serviceWaits(cmd: TestCommandOptions | undefined): Pick<ServicesOptions, 'waitSeconds' | 'lockWaitMs'> {
  const cfg = testingConfig.parse(sectionOf(cmd?.config, 'testing') ?? {});
  return { waitSeconds: cfg.servicesWaitSeconds, lockWaitMs: cfg.servicesLockWaitMs };
}

/** Prints `lw test <name>: <code>: <message>` for a `LaunchwrightError` and gives exit code 2; other errors go up. */
export function reportError(name: string, cause: unknown, err: (line: string) => void): number {
  if (!(cause instanceof LaunchwrightError)) throw cause;
  err(`lw test ${name}: ${cause.code}: ${cause.message}`);
  return 2;
}

export function servicesCommand(opts: TestSubcommandOptions = {}): TestSubcommand {
  return {
    name: 'services',
    summary: 'Start, stop or show the lw-test services: Postgres 17, Redis 7 of this checkout, RabbitMQ 4, MinIO',
    async run(args, cmd) {
      const { root, out, err } = runIo(opts, cmd);
      const [sub, ...names] = args;
      const unknown = names.filter((n) => !KINDS.includes(n as TestServiceKind));
      if (!['up', 'down', 'status'].includes(sub ?? '') || unknown.length > 0 || (sub !== 'up' && names.length > 0)) {
        err(unknown.length > 0 ? `lw test services: unknown service ${unknown.join(', ')}` : `lw test services: unknown subcommand ${sub ?? '(none)'}`);
        err(USAGE);
        return 2;
      }
      try {
        const services = await testServices(root, { ...serviceWaits(cmd), ...opts });
        if (sub === 'up') {
          // KEY=value lines to read. A test run gets the env from lw test, never from the shell.
          const env = await startServices(services, names.length > 0 ? (names as TestServiceKind[]) : KINDS);
          for (const [key, value] of Object.entries(env)) out(`${key}=${value}`);
        } else if (sub === 'down') {
          await services.down();
          err('lw test services: stopped the lw-test services; their ports and the Postgres volume stay');
        } else {
          for (const line of (await services.status()).replace(/\n$/, '').split('\n')) out(line);
        }
        return 0;
      } catch (cause) {
        return reportError('services', cause, err);
      }
    },
  };
}

export default servicesCommand();
