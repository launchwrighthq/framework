import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { type AddressInfo, createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { schemaSources } from '../../src/command-needs.mts';
import { moduleCommandEntries } from '../../src/commands/modules.mts';
import { commandWords, installedModules } from '../../src/installed.mts';
import { main } from '../../src/main.mts';
import { capture, modproject, temp } from '../support/cli.mts';

const fixture = fileURLToPath(new URL('../../fixtures/modproject', import.meta.url));
const lwEnv = process.env['LW_ENV'];
let server: Server | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (server) await new Promise((done) => server!.close(done));
  server = undefined;
  // `lw --env <name>` sets LW_ENV for the process.
  if (lwEnv === undefined) delete process.env['LW_ENV'];
  else process.env['LW_ENV'] = lwEnv;
});

describe('installed modules', () => {
  it('reads the modules of package.json and their manifests as data', async () => {
    const mods = await installedModules(fixture);
    expect(mods.map((m) => m.name)).toEqual(['ci', 'config', 'db', 'dev', 'env', 'kernel', 'testing']);
    expect(commandWords(mods[0]!.manifest)).toEqual([['ci', 'workflows'], ['ci', 'run'], ['ci', 'prune'], ['ci', 'doctor'], ['verify']]);
  });

  it('groups the commands by first word and leaves out built-in words and the dev module', async () => {
    const entries = await moduleCommandEntries(fixture, new Set(['test']));
    expect(entries.map((e) => [e.word, e.module.name, e.subcommands])).toEqual([
      ['ci', 'ci', ['workflows', 'run', 'prune', 'doctor']],
      ['verify', 'ci', []],
      ['config', 'config', ['export', 'types', 'get', 'set', 'reset', 'list', 'history', 'import']],
      ['db', 'db', ['schema', 'diff', 'migrate', 'pending', 'create', 'reset', 'seed', 'adopt', 'import', 'tables']],
      ['env', 'env', ['check', 'template', 'keys', 'get', 'set', 'slice', 'diff', 'push', 'pull', 'where', 'status', 'copy', 'rename', 'unset', 'move', 'merge', 'layout', 'init']],
    ]);
  });
});

describe('module commands through lw', () => {
  it('runs lw env template with the project as cwd', async () => {
    const root = await modproject();
    const io = capture();
    expect(await main(['env', 'template'], { cwd: join(root, 'apps') })).toBe(0);
    expect(io.out.join('')).toContain('APP_URL=');
    expect(io.out.join('')).not.toContain('staging.example.test');
  });

  it('gives lw config the registry that a project provider binds, without a database boot', async () => {
    const root = await modproject();
    const dir = await temp();
    const io = capture();
    expect(await main(['config', 'export', '--out', join(dir, 'config.json')], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('(1 keys)');
    const doc = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8')) as { entries: Array<{ key: string }> };
    expect(doc.entries.map((e) => e.key)).toEqual(['app.banner']);
  });

  it('writes the typed accessors of the project registry with lw config types', async () => {
    const root = await modproject();
    const dir = await temp();
    const io = capture();
    expect(await main(['config', 'types', '--out', join(dir, 'config.gen.mts')], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('(1 keys)');
    expect(await readFile(join(dir, 'config.gen.mts'), 'utf8')).toContain('"app.banner": string;');
  });

  it('sets, reads, lists, resets and shows the history of a key with lw config on a migrated database', async () => {
    const root = await modproject();
    const run = async (args: string[]): Promise<{ code: number; out: string; err: string }> => {
      const io = capture();
      const code = await main(args, { cwd: root });
      vi.restoreAllMocks();
      return { code, out: io.out.join(''), err: io.err.join('') };
    };
    expect((await run(['db', 'diff', 'init'])).code).toBe(0);
    expect((await run(['db', 'migrate'])).code).toBe(0);

    const refused = await run(['config', 'set', 'app.banner', 'hi']);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain('--reason is required');
    expect(await run(['config', 'set', 'app.banner', 'hi', '--reason', 'spring campaign', '--actor', 'admin:ann'])).toMatchObject({ code: 0, out: 'set app.banner (global)\n' });
    expect(await run(['config', 'get', 'app.banner'])).toMatchObject({ code: 0, out: '"hi"\n' });
    expect((await run(['config', 'list'])).out).toBe('app.banner = "hi" (global)\n');
    expect(await run(['config', 'reset', 'app.banner', '--reason', 'campaign over', '--actor', 'admin:ann'])).toMatchObject({ code: 0, out: 'reset app.banner (global)\n' });
    expect((await run(['config', 'get', 'app.banner'])).out).toBe('"hello"\n');
    const history = (await run(['config', 'history', 'app.banner'])).out.trim().split('\n');
    expect(history).toHaveLength(2);
    expect(history[0]).toMatch(/global "hi" -> reset by admin:ann: campaign over$/);
    expect(history[1]).toMatch(/global \(none\) -> "hi" by admin:ann: spring campaign$/);
  });

  it('boots lw config get on the DATABASE_URL of the env file when the shell has none', async () => {
    const root = await modproject();
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    await writeFile(join(root, 'launchwright.config.ts'), config.replace(/db: \{ driver: 'pglite'[^}]*\}/, "db: { driver: 'pg' }").replace('  dev: {', "  dev: {\n    envFiles: { named: '.env.{name}' },"));
    let connections = 0;
    server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    await writeFile(join(root, '.env.staging'), `# Database\nDATABASE_URL=postgres://fake:fake-pass@127.0.0.1:${port}/fake\n`);
    const io = capture();
    const code = await main(['--env', 'staging', 'config', 'get', 'app.banner'], { cwd: root });
    expect({ code, connected: connections > 0 }).toEqual({ code: 1, connected: true });
    expect(io.text()).not.toContain('fake-pass');
  });

  it('runs a project command from apps/api/src/commands with the config', async () => {
    const root = await modproject();
    const io = capture();
    expect(await main(['hello', 'a', '--loud'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('hello a --loud from 1 gate step');
  });

  it('gives lw db the schema of every installed module that exports one, then the project tables', async () => {
    const root = await modproject();
    await mkdir(join(root, 'packages/db/src/schema'), { recursive: true });
    await writeFile(join(root, 'packages/db/src/schema/notes.mts'), "import { col, table } from '@launchwrighthq/db';\nexport const notes = table('app', 'notes', { id: col.id() });\n");
    const installed = await installedModules(root);
    expect(await schemaSources(root, installed)).toEqual(['@launchwrighthq/config/schema', join(root, 'packages/db/src/schema/notes.mts')]);
    const io = capture();
    expect(await main(['db', 'schema'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('wrote packages/db/.lw/schema.gen.mts (3 tables)');
    const snapshot = JSON.parse(await readFile(join(root, 'contracts/db/snapshot.json'), 'utf8')) as { tables: Array<{ name: string }> };
    expect(snapshot.tables.map((t) => t.name).sort()).toEqual(['config_audit', 'config_overrides', 'notes']);
  });

  it('prints the usage of a module for an unknown subcommand', async () => {
    const root = await modproject();
    const io = capture();
    expect(await main(['env', 'nope'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('usage: lw env check');
  });

  it('refuses lw env push without the secrets module', async () => {
    const root = await modproject();
    const io = capture();
    expect(await main(['env', 'push', '--env', 'production'], { cwd: root })).toBe(1);
    expect(io.err.join('')).toContain('requires module secrets, which is not installed; run lw add secrets');
  });

  it('runs lw env push, diff and pull through the secrets drivers and prints no value', async () => {
    const root = await modproject();
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    pkg.dependencies['@launchwrighthq/secrets'] = '0.1.0';
    await writeFile(join(root, 'package.json'), `${JSON.stringify(pkg)}\n`);
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    await writeFile(join(root, 'launchwright.config.ts'), config.replace('env: {},', "env: {},\n    secrets: { default: 'fake', drivers: { fake: { values: { API_TOKEN: 'stored-token-value' } } } },"));
    await writeFile(join(root, '.env.production'), '# App\nAPP_URL=https://shop.test\nAPI_TOKEN=local-token-value\n');
    const run = async (args: string[]): Promise<{ code: number; out: string; err: string }> => {
      const io = capture();
      const code = await main(args, { cwd: join(root, 'apps') });
      vi.restoreAllMocks();
      return { code, out: io.out.join(''), err: io.err.join('') };
    };

    const diff = await run(['env', 'diff', '--env', 'production']);
    expect(diff).toMatchObject({ code: 1, out: 'API_TOKEN: differs\n' });
    const push = await run(['env', 'push', '--env', 'production']);
    expect(push.code).toBe(0);
    expect(push.out).toContain('pushed API_TOKEN\n');
    expect(await readFile(join(root, '.env.production.pushed-secrets'), 'utf8')).toMatch(/^[0-9a-f]{64}\n$/);
    const pull = await run(['env', 'pull', '--env', 'staging']);
    expect(pull).toMatchObject({ code: 0, out: expect.stringContaining('pulled API_TOKEN\n') });
    expect(await readFile(join(root, '.env.staging'), 'utf8')).toBe('# App\nAPI_TOKEN=stored-token-value\n');
    for (const r of [diff, push, pull]) expect(r.out + r.err).not.toMatch(/token-value/);
  });

  it('gives lw secrets reseal --plan the env slice of a Python app of section apps', async () => {
    const root = await modproject();
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    pkg.dependencies['@launchwrighthq/secrets'] = '0.1.0';
    await writeFile(join(root, 'package.json'), `${JSON.stringify(pkg)}\n`);
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    await writeFile(join(root, 'launchwright.config.ts'), config.replace('env: {},', 'env: {},\n    secrets: {},').replace('  dev: {', "  apps: { api: { runtime: 'node' }, reports: { runtime: 'python' } },\n  dev: {"));
    const io = capture();
    expect(await main(['secrets', 'reseal', '--plan', 'core.sealed:RESEAL_PLAN', '--app', 'api', '--dry-run'], { cwd: root })).toBe(1);
    expect(io.err.join('')).toBe('--app api: app api is a node app; name a python app of section apps\n');
  });
});

/**
 * A modproject with module ops on a migrated database. The config lists one fake status probe
 * whose balance is OPS_FAKE_BALANCE, and one more gate step, only when that key is set. With
 * `optIn`, the project opts into the status submodule: it installs queue and secrets, sets the
 * section `opsStatus`, and re-exports `opsStatusProvider` from a project provider file. Every edit
 * comes before the first load, because the process keeps the first import of the config.
 */
async function opsProject(optIn = false): Promise<string> {
  const root = await modproject();
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
  for (const name of optIn ? ['ops', 'queue', 'secrets'] : ['ops']) pkg.dependencies[`@launchwrighthq/${name}`] = '0.1.0';
  await writeFile(join(root, 'package.json'), `${JSON.stringify(pkg)}\n`);
  const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
  const ops = 'ops: { status: { drivers: process.env.OPS_FAKE_BALANCE ? { fake: { balance: Number(process.env.OPS_FAKE_BALANCE) } } : {} } },';
  const extraStep = "}, ...(process.env.OPS_FAKE_BALANCE ? [{ name: 'extra', cmd: 'true' }] : [])] },";
  const status = "\n  opsStatus: { chatId: '-1001234567890', botToken: { secret: 'STATUS_BOT_TOKEN' } },";
  const modules = optIn ? `${ops}\n    queue: {},\n    secrets: {},` : ops;
  await writeFile(
    join(root, 'launchwright.config.ts'),
    config
      .replace('env: {},', `env: {},\n    ${modules}`)
      .replace('}] },', extraStep)
      .replace('  dev: {', "  dev: {\n    envFiles: { named: '.env.{name}' },")
      .replace("name: 'modproject',", `name: 'modproject',${optIn ? status : ''}`),
  );
  if (optIn) await writeFile(join(root, 'apps', 'api', 'src', 'providers', 'ops-status.provider.mts'), "export { opsStatusProvider } from '@launchwrighthq/ops/status';\n");
  for (const args of [['db', 'diff', 'init'], ['db', 'migrate']]) {
    capture();
    expect(await main(args, { cwd: root })).toBe(0);
    vi.restoreAllMocks();
  }
  return root;
}

/** The balance of each probe that `lw <args>` (an `ops status --json`) reports. */
async function balances(root: string, args: string[]): Promise<Array<[string, unknown]>> {
  const io = capture();
  const code = await main(args, { cwd: root });
  expect(code, io.err.join('')).toBe(0);
  return (JSON.parse(io.out.join('')) as Array<{ supplier: string; balance?: unknown }>).map((r) => [r.supplier, r.balance]);
}

describe('providers of an opt-in submodule', () => {
  it('boots lw ops without the provider of its opt-in status submodule', async () => {
    const root = await opsProject();
    const io = capture();
    const code = await main(['ops', 'status'], { cwd: root });
    expect({ code, out: io.out.join(''), err: io.err.join('') }).toEqual({ code: 0, out: 'no status probes configured under ops.status.drivers\n', err: '' });
  });

  it('runs lw ops cost without the provider of its opt-in status submodule', async () => {
    const root = await opsProject();
    const io = capture();
    const code = await main(['ops', 'cost', '--month', '2026-10', '--json'], { cwd: root });
    expect({ code, err: io.err.join('') }).toEqual({ code: 0, err: '' });
    expect(JSON.parse(io.out.join(''))).toMatchObject({ lines: [], totals: [], unpriced: [] });
  });

  it('keeps the status probes of lw ops when the project adds the status provider', async () => {
    const root = await opsProject(true);
    await writeFile(join(root, '.env.local'), '# Ops\nOPS_FAKE_BALANCE=40\n');
    expect(await balances(root, ['ops', 'status', '--json'])).toEqual([['fake', { minor: 4000, currency: 'USD', text: '40.00 USD' }]]);
    const io = capture();
    expect(await main(['ops', 'cost', '--month', '2026-10'], { cwd: root }), io.err.join('')).toBe(0);
  });

  it('registers the status provider of the project for lw config export', async () => {
    const root = await opsProject(true);
    const dir = await temp();
    const io = capture();
    expect(await main(['config', 'export', '--out', join(dir, 'config.json')], { cwd: root }), io.err.join('')).toBe(0);
    expect(io.out.join('')).toContain('(1 keys)');
  });
});

describe('the env file of lw deploy, lw monitoring and lw ops', () => {
  it('evaluates the config of lw ops with a key that only the env file sets', async () => {
    const root = await opsProject();
    await writeFile(join(root, '.env.local'), '# Ops\nOPS_FAKE_BALANCE=40\n');
    expect({ probes: await balances(root, ['ops', 'status', '--json']), shell: process.env['OPS_FAKE_BALANCE'] }).toEqual({
      probes: [['fake', { minor: 4000, currency: 'USD', text: '40.00 USD' }]],
      shell: undefined,
    });
  });

  it('keeps the shell value of a key over the env file', async () => {
    const root = await opsProject();
    await writeFile(join(root, '.env.local'), '# Ops\nOPS_FAKE_BALANCE=40\n');
    vi.stubEnv('OPS_FAKE_BALANCE', '70');
    expect(await balances(root, ['ops', 'status', '--json'])).toEqual([['fake', { minor: 7000, currency: 'USD', text: '70.00 USD' }]]);
  });

  it('reads the named env file of lw --env staging ops', async () => {
    const root = await opsProject();
    await writeFile(join(root, '.env.local'), '# Ops\nOPS_FAKE_BALANCE=40\n');
    await writeFile(join(root, '.env.staging'), '# Ops\nOPS_FAKE_BALANCE=55\n');
    expect(await balances(root, ['--env', 'staging', 'ops', 'status', '--json'])).toEqual([['fake', { minor: 5500, currency: 'USD', text: '55.00 USD' }]]);
  });

  it('leaves the config of other commands on the shell environment', async () => {
    const root = await opsProject();
    await writeFile(join(root, '.env.local'), '# Ops\nOPS_FAKE_BALANCE=40\n');
    const io = capture();
    expect(await main(['hello'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('hello  from 1 gate step');
  });
});

describe('completion of module commands', () => {
  it('lists module words, subcommands, surfaces and env names', async () => {
    const root = await modproject();
    let io = capture();
    await main(['__complete', '--', ''], { cwd: root });
    const words = io.out.join('').split('\n').map((l) => l.split('\t')[0]);
    expect(words).toEqual(expect.arrayContaining(['env', 'db', 'ci', 'verify', 'config', 'hello', 'dev']));
    vi.restoreAllMocks();

    io = capture();
    await main(['__complete', '--', 'db', ''], { cwd: root });
    expect(io.out.join('')).toMatch(/^schema\t/m);
    expect(io.out.join('')).toMatch(/^pending\t/m);
    vi.restoreAllMocks();

    // A run that loads the config writes the surface names that completion reads.
    capture();
    await main(['hello'], { cwd: root });
    vi.restoreAllMocks();
    io = capture();
    await main(['__complete', '--', 'dev', ''], { cwd: root });
    expect(io.out.join('')).toMatch(/^api\t/m);
    expect(io.out.join('')).toMatch(/^web\t/m);
    vi.restoreAllMocks();

    io = capture();
    await main(['__complete', '--', 'dev', '--env', ''], { cwd: root });
    expect(io.out.join('')).toMatch(/^local\t/m);
    expect(io.out.join('')).toMatch(/^staging\t/m);
  });
});
