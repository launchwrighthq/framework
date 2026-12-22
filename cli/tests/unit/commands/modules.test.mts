// A module command gets project data through the needs of its spec. The
// fixture module `needs` declares them; the CLI knows it by no name. A project command declares
// needs the same way, and a command word clash fails every call.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { projectCommandFiles, runModuleCommand } from '../../../src/commands/modules.mts';
import { installedModules } from '../../../src/installed.mts';
import { setEnvFlag } from '../../../src/loader.mts';
import { main } from '../../../src/main.mts';
import { capture, modproject } from '../../support/cli.mts';

const fixture = fileURLToPath(new URL('../../../fixtures/needs-module', import.meta.url));

const dependentFixture = fileURLToPath(new URL('../../../fixtures/needs-user-module', import.meta.url));

/** Copies the fixture module `from` into the project as the dependency `name`. */
async function install(root: string, from: string, name: string): Promise<void> {
  await cp(from, join(root, 'node_modules', ...name.split('/')), { recursive: true });
  const file = join(root, 'package.json');
  const pkg = JSON.parse(await readFile(file, 'utf8')) as { dependencies: Record<string, string> };
  pkg.dependencies[name] = '0.1.0';
  await writeFile(file, `${JSON.stringify(pkg, null, 2)}\n`);
}

/** A copy of `fixtures/modproject` that also installs the fixture module `needs`. */
async function needsProject(): Promise<string> {
  const root = await modproject();
  await install(root, fixture, '@launchwrighthq/needs');
  return root;
}

/** The JSON line that the fixture command prints. */
function printed(out: string[]): Record<string, unknown> {
  return JSON.parse(out.join('')) as Record<string, unknown>;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  setEnvFlag(undefined);
  delete (globalThis as { __lwNeedsUserBooted?: boolean }).__lwNeedsUserBooted;
  delete (globalThis as { __lwNeedsProduct?: boolean }).__lwNeedsProduct;
});

/** `needsProject` whose first gate command is LW_TEST_GATE, with one value per env file, and the product command `gate`. */
async function envFileProject(): Promise<string> {
  // `lw --env <name>` sets LW_ENV for the process; the unstub in afterEach removes it.
  vi.stubEnv('LW_ENV', undefined);
  const root = await needsProject();
  const file = join(root, 'launchwright.config.ts');
  await writeFile(file, (await readFile(file, 'utf8')).replace("cmd: 'echo gate-ran-$((20 + 22))'", "cmd: process.env.LW_TEST_GATE ?? 'none'"));
  await put(root, {
    '.env.local': '# App\nLW_TEST_GATE=from-local\n',
    '.env.local-staging':'# App\nLW_TEST_GATE=from-staging\n',
    'apps/api/src/commands/gate.command.mts': [
      'export default {',
      "  name: 'gate',",
      "  summary: 'Print the first gate command',",
      '  async run(_args: string[], opts: { out(line: string): void; config: { ci: { gate: Array<{ cmd: string }> } } }): Promise<number> {',
      "    opts.out(opts.config.ci.gate[0]?.cmd ?? '');",
      '    return 0;',
      '  },',
      '};',
      '',
    ].join('\n'),
  });
  return root;
}

describe('the env file of lw --env', () => {
  it('reaches the config of a module command that declares no config need', async () => {
    const root = await envFileProject();
    const io = capture();
    expect(await main(['needs', 'config'], { cwd: root })).toBe(0);
    expect(await main(['--env', 'staging', 'needs', 'config'], { cwd: root })).toBe(0);
    expect(io.out).toEqual(['from-local\n', 'from-staging\n']);
  });

  it('reaches the config of a project command, and the shell wins', async () => {
    const root = await envFileProject();
    const io = capture();
    expect(await main(['--env', 'staging', 'gate'], { cwd: root })).toBe(0);
    vi.stubEnv('LW_TEST_GATE', 'from-shell');
    expect(await main(['--env', 'staging', 'gate'], { cwd: root })).toBe(0);
    expect(io.out).toEqual(['from-staging\n', 'from-shell\n']);
  });
});

describe('runModuleCommand', () => {
  it('gives a module command the data of each need that its spec declares, under the option it names', async () => {
    const root = await needsProject();
    const names = (await installedModules(root)).map((m) => m.name);
    const io = capture();
    expect(await runModuleCommand(root, 'needs', [])).toBe(0);
    const options = printed(io.out);
    expect(options.modules).toEqual(names);
    expect(options.installedModules).toBeUndefined();
    expect(options.schemaSources).toContain('@launchwrighthq/config/schema');
    expect(options.app).toBe(false);
  });

  it('boots the app and fills the needs of a subcommand entry in place of the needs of the spec', async () => {
    const root = await needsProject();
    const names = (await installedModules(root)).map((m) => m.name);
    const io = capture();
    expect(await runModuleCommand(root, 'needs', ['booted'])).toBe(0);
    expect(printed(io.out)).toEqual({ installedModules: names, app: true });
  });

  it('adds each installed module that requires the module for dependents, and none without it', async () => {
    const root = await needsProject();
    await install(root, dependentFixture, '@launchwrighthq/needs-user');
    const io = capture();
    expect(await runModuleCommand(root, 'needs', ['booted'])).toBe(0);
    expect((globalThis as { __lwNeedsUserBooted?: boolean }).__lwNeedsUserBooted).toBeUndefined();
    io.out.length = 0;
    expect(await runModuleCommand(root, 'needs', ['dependents'])).toBe(0);
    expect(printed(io.out)).toMatchObject({ app: true, dependentBooted: true });
  });

  it('boots a project provider with the modules it requires when the spec asks for all of them', async () => {
    const root = await modproject();
    await install(root, fixture, '@launchwrighthq/needs');
    // The fixture provider needs a migrated database; this case needs none.
    await rm(join(root, 'apps/api/src/providers/app.provider.mts'));
    await put(root, {
      'apps/api/src/providers/product.provider.mts':
        "import { provider } from '@launchwrighthq/kernel';\nexport default provider({ name: 'product', requires: ['db'], register() {}, boot() { (globalThis as { __lwNeedsProduct?: boolean }).__lwNeedsProduct = true; } });\n",
    });
    const booted = (): boolean | undefined => (globalThis as { __lwNeedsProduct?: boolean }).__lwNeedsProduct;
    capture();
    expect(await runModuleCommand(root, 'needs', ['booted'])).toBe(0);
    expect(booted()).toBeUndefined();
    expect(await runModuleCommand(root, 'needs', ['product'])).toBe(0);
    expect(booted()).toBe(true);
  });

  it('names the opt-in provider that a project provider requires and the project does not export', async () => {
    const root = await needsProject();
    await rm(join(root, 'apps/api/src/providers/app.provider.mts'));
    await put(root, {
      'apps/api/src/providers/product.provider.mts': "import { provider } from '@launchwrighthq/kernel';\nexport default provider({ name: 'product', requires: ['db.extra'], register() {} });\n",
    });
    capture();
    await expect(runModuleCommand(root, 'needs', ['product'])).rejects.toThrowError(
      'project provider product requires provider db.extra, an opt-in provider of module db; export it from a *.provider.mts file',
    );
  });

  it('refuses a need that lw does not provide and names the need', async () => {
    const root = await needsProject();
    capture();
    await expect(runModuleCommand(root, 'needs', ['unknown'])).rejects.toThrowError(/@launchwrighthq\/needs declares the need noSuchNeed, which lw does not provide/);
  });

  it('refuses a need of the app for a command that declares no app', async () => {
    const root = await needsProject();
    capture();
    await expect(runModuleCommand(root, 'needs', ['early'])).rejects.toThrowError(/declares the need configRegistry, which needs an app, for a command without app/);
  });
});

/** Writes `files` under `root`, each path relative to it. */
async function put(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/** The module notes of the node app: a token in its entry file and a provider that binds it. */
const NOTES = {
  'apps/api/src/modules/notes/domain.toml': 'name = "notes"\nuses = []\n',
  'apps/api/src/modules/notes/index.mts': "import { token } from '@launchwrighthq/kernel';\nexport const GREETING = token<string>('notes.greeting');\n",
  'apps/api/src/modules/notes/providers/notes.provider.mts':
    "import { provider } from '@launchwrighthq/kernel';\nimport { GREETING } from '../index.mts';\nexport default provider({ name: 'notes', requires: ['kernel'], register(app) { app.instance(GREETING, 'hello from notes'); } });\n",
};

const GREET = [
  "import { GREETING } from '../index.mts';",
  'export default {',
  "  name: 'greet',",
  "  summary: 'Print the greeting of the notes module',",
  "  needs: ['installedModules'],",
  '  async run(args: string[], opts: { out(line: string): void; app: { get(t: unknown): unknown }; installedModules: string[] }): Promise<number> {',
  "    opts.out(`${String(opts.app.get(GREETING))} ${args.join(' ')} ${opts.installedModules.includes('kernel')}`);",
  '    return 0;',
  '  },',
  '};',
  '',
].join('\n');

describe('project commands', () => {
  it('boots the app with the provider of a module for a command in the module that declares needs', async () => {
    const root = await modproject();
    // The fixture provider needs the config module and a migrated database; this case needs neither.
    await rm(join(root, 'apps/api/src/providers/app.provider.mts'));
    await put(root, { ...NOTES, 'apps/api/src/modules/notes/commands/greet.command.mts': GREET });
    const io = capture();
    expect(await main(['greet', 'a'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toBe('hello from notes a true\n');
  });

  it('fails every call with command.name.clash when two project commands have one word, and names both files', async () => {
    const root = await modproject();
    await put(root, { ...NOTES, 'apps/api/src/modules/notes/commands/hello.command.mts': "export default { name: 'hello', summary: 'x', run: async () => 0 };\n" });
    const io = capture();
    expect(await main(['check'], { cwd: root })).toBe(1);
    expect(io.err.join('')).toBe(
      'command.name.clash: lw hello is in apps/api/src/commands/hello.command.mts and in apps/api/src/modules/notes/commands/hello.command.mts; rename one of them\n',
    );
  });

  it('fails with command.name.clash when a project command has the word of a module command', async () => {
    const root = await modproject();
    await put(root, { 'apps/api/src/commands/ci.command.mts': "export default { name: 'ci', summary: 'x', run: async () => 0 };\n" });
    const io = capture();
    expect(await main(['hello'], { cwd: root })).toBe(1);
    expect(io.err.join('')).toMatch(/^command\.name\.clash: lw ci is in \S*module\.toml and in apps\/api\/src\/commands\/ci\.command\.mts; rename one of them\n$/);
  });

  it('finds the commands of a module of a TS package and skips a folder with no domain.toml', async () => {
    const root = await modproject();
    await put(root, {
      'packages/core/src/modules/billing/domain.toml': 'name = "billing"\n',
      'packages/core/src/modules/billing/commands/invoice.command.mts': "export default { name: 'invoice', summary: 'x', run: async () => 0 };\n",
      'apps/api/src/modules/loose/commands/stray.command.mts': "export default { name: 'stray', summary: 'x', run: async () => 0 };\n",
    });
    expect((await projectCommandFiles(root)).map((f) => f.file)).toEqual(['apps/api/src/commands/hello.command.mts', 'packages/core/src/modules/billing/commands/invoice.command.mts']);
  });
});
