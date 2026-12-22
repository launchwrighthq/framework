// `lw test targets list | sync [--check]`: the test targets of the project, and
// the `.devbox/config.env`, `.devbox/steps` and `.devbox/exclude` that the devbox targets read, and
// the pin of the devbox client in `package.json`.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type CommandArgs, parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { type TestingConfig, testingConfig } from '../config.mts';
import { CLIENT_PACKAGE, clientSpec } from '../drivers/target/devbox-client.mts';
import { DEVBOX_STEPS } from '../services/devbox-selection.mts';
import { compareSteps, type GateStepInput, gateStepsOf, writeSteps } from '../services/steps-sync.mts';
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

/** The line about a `.devbox/steps` that a person wrote whole. */
const OWN_STEPS = `lw test targets: the project wrote ${DEVBOX_STEPS}, so sync leaves it. To get the generated steps, move the file away, run lw test targets sync, then add your own lines below # devbox:custom.`;

/** The parts of a sync: the project root, its config, its `ci.gate` steps and the two outputs. */
interface SyncRun {
  root: string;
  cfg: TestingConfig;
  gate: readonly GateStepInput[];
  out: (line: string) => void;
  err: (line: string) => void;
}

/** Compares the two generated files. Returns 1 when one differs. */
async function checkFiles({ root, cfg, gate, out, err }: SyncRun): Promise<number> {
  let code = 0;
  if (!(await checkTargets(root, cfg))) {
    err(`lw test targets sync --check: ${DEVBOX_CONFIG} differs from the config. Run lw test targets sync and commit the file.`);
    code = 1;
  }
  const steps = await compareSteps(root, cfg, gate);
  if (steps === 'custom') out(OWN_STEPS);
  if (steps === 'differs') {
    err(`lw test targets sync --check: ${DEVBOX_STEPS} differs from the test folders, the manifests or the config. Run lw test targets sync and commit the file.`);
    code = 1;
  }
  return code;
}

/** Writes the two generated files, and prints one line per file. */
async function writeFiles({ root, cfg, gate, out }: SyncRun): Promise<void> {
  const state = await writeTargets(root, cfg);
  out(state === 'written' ? `lw test targets: wrote ${DEVBOX_CONFIG}` : `lw test targets: ${DEVBOX_CONFIG} is up to date`);
  const steps = await writeSteps(root, cfg, gate);
  if (steps === 'custom') out(OWN_STEPS);
  else out(steps === 'written' ? `lw test targets: wrote ${DEVBOX_STEPS}` : `lw test targets: ${DEVBOX_STEPS} is up to date`);
}

/**
 * Writes `.devbox/config.env`, `.devbox/steps` and `.devbox/exclude`, pins the client in
 * `package.json`, and exits 1 when the installed client is not the pin. `--no-client` leaves the
 * client out. The reach map `.devbox/reach.json` belongs to devbox, and sync never reads it. `--check`
 * writes nothing and exits 1 when a file, the pin or the installed client differs.
 */
async function sync(run: SyncRun, flags: SyncFlags): Promise<number> {
  const { root, cfg, out, err } = run;
  // A project of Python alone has no package.json to pin the client in. targets.devbox asks for the pin all the same.
  const client = flags.client && (cfg.targets.devbox !== undefined || existsSync(join(root, 'package.json')));
  const spec = `"${CLIENT_PACKAGE}": "${clientSpec(pinOf(cfg))}"`;
  if (flags.check) {
    let code = await checkFiles(run);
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
  await writeFiles(run);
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
  summary: 'List the test targets, or write .devbox/config.env, .devbox/steps and .devbox/exclude and pin the devbox client in package.json (--check compares them and the installed client)',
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
      return word === 'list' ? list(cfg, o) : await sync({ root: o.cwd, cfg, gate: gateStepsOf(o.config?.ci), out: o.out, err: o.err }, flags);
    } catch (cause) {
      if (!(cause instanceof LaunchwrightError) || cause.code !== 'testing.targets') throw cause;
      o.err(`lw test targets: ${cause.message}`);
      return 2;
    }
  },
};

export default targetsCommand;
