// `lw-tailnet <verb>`: the dev tailnet of this machine in any folder, with no Launchwright project.
// The verbs work on the instances of the machine. Each entry parses its words and calls a verb.
import { homedir, hostname } from 'node:os';
import { type CommandArgs, parseCommandArgs, runCommand, UsageError } from '@launchwrighthq/kernel/args';
import { platformOf } from '../services/platform.mts';
import type { Tailnet, TailnetDeps } from '../services/tailnet.mts';
import { defaultMachineDir, tailnetHostOf } from '../services/tailnet-host.mts';
import { systemTailnetDeps } from '../services/tailnet-runners.mts';
import { tailnetVerbs } from '../services/tailnet-verbs.mts';
import { policyCommand } from './lw-tailnet-policy.mts';
import { serveCommand } from './lw-tailnet-serve.mts';
import { skillCommand } from './lw-tailnet-skill.mts';

/** The command that each message names. */
export const LW_TAILNET = 'lw-tailnet';

/** The parsed words of one verb: positionals, the values of `values` flags and the set `switches`. */
export type VerbArgs = CommandArgs<string, string, never>;

/** One verb of `lw-tailnet`. A verb of another file adds one entry of this shape to `TAILNET_COMMANDS`. */
export interface TailnetCommand {
  /** The words after the verb, for the help and the usage error, such as `<instance> [--json]`. */
  usage: string;
  summary: string;
  /** The flags without `--`: `values` take one value, `switches` take none. */
  values?: readonly string[];
  switches?: readonly string[];
  /** Runs the verb. A `UsageError` exits 2, another `LaunchwrightError` exits 1. */
  run(t: Tailnet, args: VerbArgs): Promise<number>;
}

/** One positional, or a `UsageError` that names the form. */
function one(args: VerbArgs, verb: string, usage: string): string {
  if (args.positionals.length !== 1) throw new UsageError(`usage: ${LW_TAILNET} ${verb} ${usage}`);
  return args.positionals[0]!;
}

/** At most one positional. */
function optional(args: VerbArgs, verb: string, usage: string): string | undefined {
  return args.positionals.length === 0 ? undefined : one(args, verb, usage);
}

/** The verbs of `lw-tailnet`, in help order. */
export const TAILNET_COMMANDS: Record<string, TailnetCommand> = {
  setup: {
    usage: '[<instance> ...] [--local] [--retarget]',
    summary: 'Set the dev tailnet up on this machine: the checks, the machine file tailnet.toml (adopted from the instances that run), the tailnet policy, add for each named instance, then the tailnet of the instances. --retarget moves a recorded tailnet',
    switches: ['local', 'retarget'],
    run: (t, a) => tailnetVerbs.setup(t, { local: a.switches.has('local') ? 'on' : 'keep', instances: a.positionals, tailnet: a.switches.has('retarget') ? 'retarget' : 'keep' }),
  },
  add: {
    usage: '<instance> [<instance> ...]',
    summary: 'Join dev tailnet instances and print the DNS name of each',
    run: (t, a) => tailnetVerbs.add(t, a.positionals),
  },
  remove: {
    usage: '<instance>',
    summary: 'Log the node of a dev tailnet instance out and delete its state folder',
    run: (t, a) => tailnetVerbs.remove(t, one(a, 'remove', '<instance>')),
  },
  status: {
    usage: '[<instance>] [--json]',
    summary: 'Print the machine keys, local access, LAN access and each dev tailnet instance of the machine',
    switches: ['json'],
    run: (t, a) => tailnetVerbs.status(t, optional(a, 'status', '[<instance>] [--json]'), a.switches.has('json') ? 'json' : 'text'),
  },
  doctor: {
    usage: '',
    summary: 'Check the platform, the tailscale binaries, the machine file and each instance of the machine, and name each fix',
    run: (t) => tailnetVerbs.doctor(t),
  },
  local: {
    usage: 'on|off',
    summary: 'Turn local access on or off: this machine opens the address of each instance in its own browser',
    run: (t, a) => tailnetVerbs.local(t, one(a, 'local', 'on|off')),
  },
  lan: {
    usage: 'on <address> <allow> ... | off',
    summary: 'Turn LAN access on for listed devices of the network, or off',
    run: (t, a) => tailnetVerbs.lan(t, a.positionals[0], a.positionals.slice(1)),
  },
  serve: serveCommand(),
  policy: policyCommand(),
  skill: skillCommand,
};

/** The help text: one line per verb. */
export function tailnetHelp(commands: Readonly<Record<string, TailnetCommand>> = TAILNET_COMMANDS): string[] {
  const lines = [`usage: ${LW_TAILNET} <verb> [arguments]`, '', 'The dev tailnet of this machine, in any project.', '', 'verbs:'];
  for (const [verb, c] of Object.entries(commands)) lines.push(`  ${`${verb} ${c.usage}`.trimEnd()}`, `      ${c.summary}`);
  return lines;
}

/** Where `lw-tailnet` prints, its outside effects, and its verbs. Tests give their own. */
export interface TailnetMainOptions {
  out: (line: string) => void;
  err: (line: string) => void;
  deps: TailnetDeps;
  commands?: Readonly<Record<string, TailnetCommand>>;
}

/** The options of this process: stdout, stderr and the machine of `env`. */
export function systemMainOptions(env: Record<string, string | undefined> = process.env): TailnetMainOptions {
  const platform = platformOf(process.platform);
  const host = tailnetHostOf({ platform, env, machineDir: defaultMachineDir(env, homedir(), platform), hostName: hostname() });
  return { out: (line) => process.stdout.write(`${line}\n`), err: (line) => process.stderr.write(`${line}\n`), deps: systemTailnetDeps(host) };
}

/** Runs `lw-tailnet` with `argv`, the words after the command, and gives the exit code. */
export async function lwTailnet(argv: readonly string[], o: TailnetMainOptions = systemMainOptions()): Promise<number> {
  const commands = o.commands ?? TAILNET_COMMANDS;
  const [verb, ...rest] = argv;
  if (verb === undefined || verb === 'help' || verb === '--help' || verb === '-h') {
    for (const line of tailnetHelp(commands)) (verb === undefined ? o.err : o.out)(line);
    return verb === undefined ? 2 : 0;
  }
  const command = commands[verb];
  if (command === undefined) {
    o.err(`${LW_TAILNET}: unknown verb ${verb}. Verbs: ${Object.keys(commands).join(', ')}.`);
    return 2;
  }
  const t: Tailnet = { ...o.deps, command: LW_TAILNET, out: o.out, err: o.err };
  return runCommand(async () => command.run(t, parseVerb(verb, command, rest)), { err: o.err, prefix: `${LW_TAILNET} ${verb}: ` });
}

/** The words of `verb`. A wrong flag throws a `UsageError` that also names the form of the verb. */
function parseVerb(verb: string, command: TailnetCommand, words: readonly string[]): VerbArgs {
  try {
    return parseCommandArgs({ values: command.values ?? [], switches: command.switches ?? [] }, words);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    throw new UsageError(`${error.message} usage: ${`${LW_TAILNET} ${verb} ${command.usage}`.trimEnd()}`, { cause: error });
  }
}
