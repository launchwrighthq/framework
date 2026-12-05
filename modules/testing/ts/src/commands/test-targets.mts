// `lw test targets list | sync [--check]`: the test targets of the project, and
// the `.devbox/config.env` and `.devbox/exclude` that the devbox targets read, and the pin of the
// devbox client in `package.json`. The project writes its own `.devbox/steps`.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type CommandArgs, parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { type TestingConfig, testingConfig } from '../config.mts';
import { CLIENT_PACKAGE, clientSpec } from '../drivers/target/devbox-client.mts';
import {
  checkDependency,
  checkTargets,
  type ClientState,
  clientState,
  DEVBOX_CONFIG,
  DEVBOX_EXCLUDE,
  hasExclude,
  installCommand,
  pinOf,
  writeDependency,
  writeExclude,
  writeTargets,
} from '../services/targets-sync.mts';
import { managerOf, type TestCommandOptions, type TestSubcommand } from './test.command.mts';

const USAGE = 'usage: lw test targets list | sync [--check] [--no-client]';

function configOf(opts: TestCommandOptions): TestingConfig {
  const section = opts.config?.testing;
  return testingConfig.parse(typeof section === 'object' && section !== null ? section : {});
}

/** One line per target of the manager, a target that `extend()` added included. */
function list(cfg: TestingConfig, opts: TestCommandOptions): number {
  const out = opts.out;
  const manager = managerOf(opts, cfg);
  for (const name of manager.names()) {
    const target = manager.driver(name);
    const caps = [...target.capabilities].join(', ');
    const role = [cfg.targets.default === name ? 'default' : '', cfg.targets.full === name ? 'full' : ''].filter(Boolean).join('+');
    out(`${name.padEnd(15)}${caps.padEnd(39)}${role.padEnd(7)}${target.detail?.() ?? ''}`.trimEnd());
  }
  out(`devbox client: ${CLIENT_PACKAGE} ${clientSpec(pinOf(cfg))} at node_modules/.bin/devbox; DEVBOX_STRICT=1 on every call`);
  return 0;
}

interface SyncFlags {
  check: boolean;
  /** `--no-client`: leave the devbox client out of the work. */
  client: boolean;
}

/** The line that names the installed client when it is not the pin, with the install command. */
function clientProblem(now: ClientState, root: string): string {
  const where = now.state === 'missing' ? `no devbox client at ${now.client}` : `the devbox client at ${now.client} is ${now.have ?? 'of no known version'}`;
  return `${where}, and testing.targets.devbox.version is ${now.want}. Run ${installCommand(root)}.`;
}

/**
 * Writes `.devbox/config.env` and `.devbox/exclude`. For a project with `targets.devbox`, it also
 * pins the client in `package.json` and exits 1 when the installed client is not the pin. `--check`
 * writes nothing and exits 1 when a file, the pin or the installed client differs.
 */
async function sync(cfg: TestingConfig, root: string, flags: SyncFlags, out: (line: string) => void, err: (line: string) => void): Promise<number> {
  const client = flags.client && cfg.targets.devbox !== undefined;
  const spec = `"${CLIENT_PACKAGE}": "${clientSpec(pinOf(cfg))}"`;
  if (flags.check) {
    let code = 0;
    if (!(await checkTargets(root, cfg))) {
      err(`lw test targets sync --check: ${DEVBOX_CONFIG} differs from the config. Run lw test targets sync and commit the file.`);
      code = 1;
    }
    if (!hasExclude(root)) {
      err(`lw test targets sync --check: ${DEVBOX_EXCLUDE} is missing, and devbox refuses to sync without it. Run lw test targets sync and commit the file.`);
      code = 1;
    }
    if (client && !checkDependency(root, cfg)) {
      err(`lw test targets sync --check: package.json has no devDependency ${spec}. Run lw test targets sync, then ${installCommand(root)}.`);
      code = 1;
    }
    const now = client ? await clientState(root, cfg) : null;
    if (now !== null && now.state !== 'same') {
      err(`lw test targets sync --check: ${clientProblem(now, root)}`);
      code = 1;
    }
    return code;
  }
  const state = await writeTargets(root, cfg);
  out(state === 'written' ? `lw test targets: wrote ${DEVBOX_CONFIG}` : `lw test targets: ${DEVBOX_CONFIG} is up to date`);
  if ((await writeExclude(root)) === 'written') out(`lw test targets: wrote ${DEVBOX_EXCLUDE}`);
  if (!client) return 0;
  if ((await writeDependency(root, cfg)) === 'written') out(`lw test targets: wrote ${spec} in the devDependencies of package.json`);
  const now = await clientState(root, cfg);
  if (now.state !== 'same') {
    err(`lw test targets: ${clientProblem(now, root)}`);
    return 1;
  }
  out(`lw test targets: devbox client ${now.client} is ${now.want}`);
  return 0;
}

export const targetsCommand: TestSubcommand = {
  name: 'targets',
  summary: 'List the test targets, or write .devbox/config.env and .devbox/exclude and pin the devbox client in package.json (--check compares them and the installed client)',
  async run(args, opts) {
    const o: TestCommandOptions = opts ?? { cwd: process.cwd(), out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) };
    const [word, ...rest] = args;
    let parsed: CommandArgs<never, 'check' | 'no-client', never>;
    try {
      parsed = parseCommandArgs<never, 'check' | 'no-client'>({ switches: word === 'sync' ? (['check', 'no-client'] as const) : [] }, rest);
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      o.err(`lw test targets: ${error.message}`);
      o.err(USAGE);
      return 2;
    }
    if ((word !== 'list' && word !== 'sync') || parsed.positionals.length > 0) {
      o.err(word === undefined ? 'lw test targets: name list or sync' : `lw test targets: unknown word ${[word, ...parsed.positionals].join(' ')}`);
      o.err(USAGE);
      return 2;
    }
    const flags: SyncFlags = { check: parsed.switches.has('check'), client: !parsed.switches.has('no-client') };
    try {
      const cfg = configOf(o);
      return word === 'list' ? list(cfg, o) : await sync(cfg, o.cwd, flags, o.out, o.err);
    } catch (cause) {
      if (!(cause instanceof LaunchwrightError) || cause.code !== 'testing.targets') throw cause;
      o.err(`lw test targets: ${cause.message}`);
      return 2;
    }
  },
};

export default targetsCommand;
