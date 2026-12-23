// `lw test exec [--local | --devbox | --target <name>] <command>`: one `bash -c` command on the test
// target. `lw verify` runs a `ci.gate` step with `on: 'target'` through it. The target is the one of
// the gate: the one a flag names, else `local` with `CI=true`, else `testing.targets.full`.
import { type CommandArgs, parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { testingConfig } from '../config.mts';
import { NO_TIMEOUT, runChild } from '../services/process.mts';
import { printable } from '../services/record.mts';
import { pickTarget } from '../services/targets.mts';
import { placeOf } from '../services/test-args.mts';
import { managerOf, sectionOf, type TestCommandOptions, type TestSubcommand } from './test.command.mts';

const USAGE = 'usage: lw test exec [--local | --devbox | --target <name>] <command>';

/** The target that a flag names, and the one command word, or the problem. */
function parseExecArgs(args: string[]): { target: string | undefined; command: string } | string {
  let parsed: CommandArgs<'target', 'local' | 'devbox', never>;
  let target: string | undefined;
  try {
    parsed = parseCommandArgs({ values: ['target'], switches: ['local', 'devbox'] }, args);
    target = placeOf({ local: parsed.switches.has('local'), devbox: parsed.switches.has('devbox'), target: parsed.values.target });
  } catch (error) {
    if (error instanceof UsageError) return error.message;
    throw error;
  }
  const words = parsed.positionals;
  if (words.length !== 1 || words[0] === '') return 'give the command as one word, for example lw test exec "pnpm -r typecheck"';
  return { target, command: words[0] as string };
}

async function runExec(args: string[], opts: TestCommandOptions): Promise<number> {
  const parsed = parseExecArgs(args);
  if (typeof parsed === 'string') {
    opts.err(`lw test exec: ${parsed}`);
    opts.err(USAGE);
    return 2;
  }
  const env = typeof opts.env === 'object' ? opts.env : process.env;
  const cfg = testingConfig.parse(sectionOf(opts.config, 'testing') ?? {});
  const name = pickTarget({ cfg, ci: env.CI === 'true', use: 'gate', flag: parsed.target });
  const onLine = (line: string): void => opts.out(printable(line));
  // No limit: the command is a gate step of the project, such as a full typecheck, and runs as long as its work.
  if (name === 'local') return (await runChild('bash', ['-c', parsed.command], { cwd: opts.cwd, onLine, timeoutMs: NO_TIMEOUT })).code;
  const target = managerOf(opts, cfg).driver(name);
  if (target.exec === undefined) {
    opts.err(`lw test exec: target ${name} cannot run a command (testing.target.exec). Use a devbox target or local.`);
    return 2;
  }
  const r = await target.exec(parsed.command, { cwd: opts.cwd, onLine });
  if (r.kind === 'infra') {
    opts.err(`lw test exec: target ${name} failed as infrastructure (${r.code}): ${printable(r.message)}`);
    return 2;
  }
  return r.code;
}

export const execCommand: TestSubcommand = {
  name: 'exec',
  summary: 'Run one bash -c command on the test target',
  run: (args, opts) => runExec(args, opts ?? { cwd: process.cwd(), out: console.log, err: console.error }),
};

export default execCommand;
