// `lw harness sync|check|lint|selftest|comments`: writes `.agents/harness.toml` from the Launchwright config,
// then runs the agent-harness installer, check, linter, self-test and comment budget.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { readTextOrNullSync } from '@launchwrighthq/kernel/fs';
import { type HarnessConfig, harnessConfig } from '../config.mts';
import { CONFIG_FILE, type ConfigInput, type DeployWorkflow, type EnvStoreTable, buildConfig, readDeployFacts, renderConfig, withVerifySkill } from '../services/config-file.mts';
import { type EngineRun, removeLegacyInstall, runEngine } from '../services/engine.mts';
import { GITIGNORE_FILE, withRunOutputIgnored } from '../services/gitignore.mts';
import { type ModuleManifest, type ModuleSource, type SectionLoader, readModuleManifests, stageManifest, templateSections, templateValues } from '../services/manifests.mts';
import { AGENT_HARNESS_DIR } from '../services/module-dir.mts';

const CI_PEER = '@launchwrighthq/ci';

/** The part of `@launchwrighthq/ci` that the command reads. */
interface CiPeer {
  DEPLOY_WORKFLOW: DeployWorkflow;
}

export interface HarnessCommandOptions {
  /** The project root. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The `harness` section of the project config. Defaults apply when it is absent. */
  config?: unknown;
  /** The installed modules. Each one with a `harness.toml` installs as an extra manifest; the harness module itself never does. */
  modules?: ModuleSource[];
  /** Gives a config section of another module with its defaults: `env`, `deploy`, and each section a `{{lw:<section>.<key>}}` names. */
  section?: SectionLoader;
  /** The agent-harness package folder. Default: the copy of this package, else `<root>/agent-harness/` of the framework repo. */
  packageDir?: string;
  /** The Python interpreter that runs the engine. Default `python3`. */
  python?: string;
}

const USAGE = [
  'usage: lw harness sync              write .agents/harness.toml, then install agent-harness and the module manifests',
  '       lw harness check             exit 1 when .agents/harness.toml or an installed file differs',
  '       lw harness lint <path ...>   banned words, fillers and em dashes in Markdown, code comments and docstrings',
  '       lw harness lint --changed    also spec references in comments, on the lines new since the base branch',
  '       lw harness lint --refs <path ...>  spec references in comments, on every line',
  '       lw harness selftest          run each hook fixture for Claude Code and Codex, and the portability checks',
  '       lw harness comments [path ...]  the comment budget: block length and comment share per file',
];

function usage(opts: HarnessCommandOptions, problem?: string): number {
  if (problem) opts.err(problem);
  for (const line of USAGE) opts.err(line);
  return 2;
}

function parseConfig(raw: unknown): HarnessConfig {
  const result = harnessConfig.safeParse(raw ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    const key = ['harness', ...(issue?.path.map(String) ?? [])].join('.');
    throw new LaunchwrightError('harness.config.invalid', `config key ${key}: ${issue?.message ?? 'invalid'}`, { cause: result.error, context: { key } });
  }
  return result.data;
}

/** The modules other than `harness`. */
function modulesOf(opts: HarnessCommandOptions): ModuleSource[] {
  return (opts.modules ?? []).filter((m) => m.name !== 'harness');
}

function engine(opts: HarnessCommandOptions, config: HarnessConfig): EngineRun {
  return {
    packageDir: opts.packageDir ?? AGENT_HARNESS_DIR,
    root: opts.cwd,
    timeoutMs: config.engineTimeoutMs,
    // The installer's summary line names the harness, so `lw new` can show it.
    out: (line) => opts.out(line.startsWith('ah install: ') ? `harness: ${line.slice('ah install: '.length)}` : line),
    err: opts.err,
    ...(opts.python === undefined ? {} : { python: opts.python }),
  };
}

interface Prepared {
  manifests: ModuleManifest[];
  sections: Record<string, unknown>;
  text: string;
}

/** The module manifests, the config sections they and the config file need, and the config file text. */
async function prepare(opts: HarnessCommandOptions, config: HarnessConfig): Promise<Prepared> {
  const modules = modulesOf(opts);
  const names = new Set(modules.map((m) => m.name));
  const manifests = readModuleManifests(modules);
  const wanted = new Set(templateSections(manifests));
  if (names.has('env')) wanted.add('env');
  if (names.has('deploy')) wanted.add('deploy');
  const sections: Record<string, unknown> = {};
  for (const name of [...wanted].sort()) {
    const value = opts.section === undefined ? undefined : await opts.section(name);
    if (value !== undefined) sections[name] = value;
  }
  const input: ConfigInput = { harness: config };
  if (names.has('env')) {
    const { files, publicKeys, store, stores } = (sections.env ?? {}) as { files?: unknown; publicKeys?: unknown; store?: EnvStoreTable; stores?: EnvStoreTable[] };
    input.env = { files: Array.isArray(files) ? files.map(String) : ['env.toml'] };
    if (Array.isArray(publicKeys)) input.env.publicKeys = publicKeys.map(String);
    if (store !== undefined) input.env.store = store;
    if (stores !== undefined) input.env.stores = stores;
  }
  if (names.has('ci') && names.has('deploy')) {
    // `ci` is an optional peer: it loads only for a project that has it.
    const { DEPLOY_WORKFLOW }: CiPeer = await import(/* @vite-ignore */ CI_PEER);
    input.deploy = readDeployFacts(opts.cwd, (sections.deploy ?? {}) as { root?: string; file?: string }, DEPLOY_WORKFLOW);
  }
  return { manifests, sections, text: renderConfig(buildConfig(input)) };
}

async function sync(opts: HarnessCommandOptions, config: HarnessConfig): Promise<number> {
  const { manifests, sections, text } = await prepare(opts, config);
  const values = templateValues(config, sections);
  const configPath = join(opts.cwd, CONFIG_FILE);
  if (readTextOrNullSync(configPath) !== text) {
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, text);
    opts.out(`wrote ${CONFIG_FILE}`);
  }
  const ignorePath = join(opts.cwd, GITIGNORE_FILE);
  const ignore = readTextOrNullSync(ignorePath);
  if (withRunOutputIgnored(ignore) !== ignore) {
    writeFileSync(ignorePath, withRunOutputIgnored(ignore));
    opts.out(`wrote ${GITIGNORE_FILE}`);
  }
  for (const path of removeLegacyInstall(opts.cwd)) opts.out(`removed ${path}`);
  const stage = mkdtempSync(join(tmpdir(), 'lw-harness-'));
  try {
    const files = [...manifests.map((m) => stageManifest(m, values, stage)), ...config.extra.map((p) => (isAbsolute(p) ? p : join(opts.cwd, p)))];
    const run = engine(opts, config);
    return runEngine(run, ['install', '--project', '--from', run.packageDir, ...files.flatMap((f) => ['--manifest', f])]);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

async function check(opts: HarnessCommandOptions, config: HarnessConfig): Promise<number> {
  const { text } = await prepare(opts, config);
  const current = readTextOrNullSync(join(opts.cwd, CONFIG_FILE));
  const configOk = current === text;
  if (!configOk) opts.out(`${CONFIG_FILE} ${current === null ? 'missing' : 'differs'}`);
  const ignore = readTextOrNullSync(join(opts.cwd, GITIGNORE_FILE));
  const ignoreOk = withRunOutputIgnored(ignore) === ignore;
  if (!ignoreOk) opts.out(`${GITIGNORE_FILE} differs`);
  const code = runEngine(engine(opts, config), ['check']);
  if (!configOk) opts.err(`harness: ${CONFIG_FILE} differs from the Launchwright config; run lw harness sync`);
  if (!ignoreOk) opts.err(`harness: ${GITIGNORE_FILE} does not ignore the devbox output folder; run lw harness sync`);
  return configOk && ignoreOk && code === 0 ? 0 : 1;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const harnessCommand = {
  name: 'harness',
  summary: 'Write the agent-harness config, install the harness, lint prose, and self-test the hooks',
  needs: [{ need: 'moduleSection', as: 'config' }, { need: 'harnessSources', as: 'modules' }, { need: 'sectionLoader', as: 'section' }],
  async run(args: string[], opts: HarnessCommandOptions): Promise<number> {
    const [subcommand, ...rest] = args;
    let config: HarnessConfig;
    try {
      config = withVerifySkill(parseConfig(opts.config), modulesOf(opts).map((m) => m.name));
    } catch (e) {
      if (!(e instanceof LaunchwrightError)) throw e;
      opts.err(e.message);
      return 2;
    }
    try {
      if (subcommand === 'sync' && rest.length === 0) return await sync(opts, config);
      if (subcommand === 'check' && rest.length === 0) return await check(opts, config);
      if (subcommand === 'selftest' && rest.length === 0) return runEngine(engine(opts, config), ['selftest']);
      if (subcommand === 'comments') return runEngine(engine(opts, config), ['comments', ...rest]);
      if (subcommand === 'lint') {
        if (rest.length === 0) return usage(opts, 'lw harness lint needs at least one file or folder');
        return runEngine(engine(opts, config), ['lint', ...rest]);
      }
    } catch (e) {
      if (!(e instanceof LaunchwrightError)) throw e;
      opts.err(`harness: ${e.message}`);
      return 1;
    }
    return usage(opts);
  },
};

export default harnessCommand;
