import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { camel as testingCamel, pascal as testingPascal } from '@launchwrighthq/testing/make';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkProject } from '../../../src/commands/check.mts';
import { checkModule } from '../../../src/commands/module-check.mts';
import { isFile } from '../../../src/files.mts';
import { main } from '../../../src/main.mts';
import { capture, temp } from '../../support/cli.mts';
import { camel, pascal } from '../../../src/commands/make.mts';

afterEach(() => {
  vi.restoreAllMocks();
});

/** A framework repo with only the kernel manifest. */
async function framework(): Promise<string> {
  const root = await tmpDir();
  await mkdir(join(root, 'modules', 'kernel'), { recursive: true });
  await writeFile(join(root, 'modules', 'kernel', 'module.toml'), 'name = "kernel"\n');
  return root;
}

describe('make:module', () => {
  it('writes the provider test in the unit tier through make:test', async () => {
    const root = await framework();
    const io = capture();
    expect(await main(['make:module', 'shop-feed'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('wrote modules/shop-feed/ts/tests/unit/provider.test.mts\n');
    expect(await isFile(join(root, 'modules/shop-feed/tests/unit/provider.test.mts'))).toBe(false);
    const test = await readFile(join(root, 'modules/shop-feed/ts/tests/unit/provider.test.mts'), 'utf8');
    expect(test).toContain("import { shopFeedProvider } from '../../src/provider.mts';");
    expect(test).toContain("it('states one behaviour of shopFeedProvider', () => {");
    const pkg = JSON.parse(await readFile(join(root, 'modules/shop-feed/ts/package.json'), 'utf8')) as { scripts: Record<string, string>; devDependencies: Record<string, string> };
    expect(pkg.scripts.test).toBe('node --import tsx ../../../tools/repo/test.mts .');
    expect(pkg.devDependencies['@launchwrighthq/testing']).toBe('workspace:*');
    expect(await checkModule(join(root, 'modules', 'shop-feed'))).toEqual([]);
  });
});

describe('make:driver', () => {
  it('writes the cases file and runs the fake and each driver in one contract test', async () => {
    const root = await framework();
    const io = capture();
    expect(await main(['make:module', 'feed'], { cwd: root })).toBe(0);
    expect(await main(['make:driver', 'feed', 'source', 'rss'], { cwd: root })).toBe(0);
    expect(await main(['make:driver', 'feed', 'source', 'atom'], { cwd: root })).toBe(0);
    const out = io.out.join('');
    expect(out).toContain('wrote modules/feed/fixtures/contract/source.cases.json\n');
    expect(out).toContain('wrote modules/feed/ts/src/testing/contract.mts\n');
    expect(out.match(/fixtures\/contract\/source\.cases\.json/g)).toHaveLength(1);
    const binding = await readFile(join(root, 'modules/feed/ts/tests/contract/source.test.mts'), 'utf8');
    for (const driver of ['FakeSourceDriver', 'RssSourceDriver', 'AtomSourceDriver']) expect(binding).toContain(`runContract(sourceContract, () => new ${driver}());`);
    const pkg = JSON.parse(await readFile(join(root, 'modules/feed/ts/package.json'), 'utf8')) as { launchwright?: { fixtures: string[] } };
    expect(pkg.launchwright).toEqual({ fixtures: ['contract'] });
    expect(await checkModule(join(root, 'modules', 'feed'))).toEqual([]);
  });
});

describe('make:test, make:contract and make:fixture', () => {
  it('run in the framework repo and in a project', async () => {
    const root = await framework();
    const io = capture();
    expect(await main(['make:module', 'feed'], { cwd: root })).toBe(0);
    expect(await main(['make:test', 'modules/feed/ts/src/config.mts'], { cwd: root })).toBe(0);
    expect(await main(['make:test', 'src/config.mts', '--tier', 'integration'], { cwd: join(root, 'modules/feed/ts') })).toBe(0);
    expect(await main(['make:contract', 'feed.item'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('wrote modules/feed/ts/tests/unit/config.test.mts\n');
    expect(io.out.join('')).toContain('wrote modules/feed/ts/tests/integration/config.test.mts\n');
    expect(io.out.join('')).toContain('wrote modules/feed/fixtures/contract/item.cases.json\n');

    const project = await tmpDir();
    await writeFile(join(project, 'launchwright.config.ts'), 'export default {};\n');
    expect(await main(['make:job', 'send-digest'], { cwd: project })).toBe(0);
    expect(await main(['make:test', 'apps/api/src/jobs/send-digest.job.mts'], { cwd: project })).toBe(0);
    expect(await main(['make:fixture', 'http', 'stripe', 'refund-partial'], { cwd: project })).toBe(0);
    expect(io.out.join('')).toContain('wrote apps/api/tests/unit/jobs/send-digest.test.mts\n');
    expect(io.out.join('')).toContain('wrote fixtures/http/stripe/refund-partial.json\n');
    expect(await checkProject(project)).toEqual([]);
  });

  it('prints the error and exits 2 for a source that does not exist', async () => {
    const root = await framework();
    const io = capture();
    expect(await main(['make:test', 'modules/feed/ts/src/nope.mts'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toBe('lw make:test: modules/feed/ts/src/nope.mts does not exist\n');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function project(): Promise<string> {
  const root = await temp();
  await writeFile(join(root, 'launchwright.config.ts'), 'export default {};\n');
  return root;
}

describe('project generators', () => {
  it('write each file in its folder with its suffix, and lw check passes', async () => {
    const root = await project();
    const io = capture();
    const runs: Array<[string[], string]> = [
      [['make:endpoint', 'user-roles'], 'apps/api/src/http/user-roles.mts'],
      [['make:page', 'notes/[id]'], 'apps/client/src/pages/notes/[id].page.tsx'],
      [['make:page', 'roles', '--console'], 'apps/console/src/pages/roles.page.tsx'],
      [['make:job', 'send-digest'], 'apps/api/src/jobs/send-digest.job.mts'],
      [['make:command', 'seed'], 'apps/api/src/commands/seed.command.mts'],
      [['make:table', 'notes'], 'packages/db/src/schema/notes.mts'],
      [['make:feature', 'start'], 'apps/api/src/telegram/start.feature.mts'],
    ];
    for (const [args, path] of runs) {
      expect(await main(args, { cwd: root })).toBe(0);
      expect(io.out.join('')).toContain(`wrote ${path}\n`);
    }
    expect(await checkProject(root)).toEqual([]);
    expect(await readFile(join(root, 'apps/api/src/http/user-roles.mts'), 'utf8')).toContain('export const listUserRoles = endpoint({');
    expect(await readFile(join(root, 'apps/client/src/pages/notes/[id].page.tsx'), 'utf8')).toContain('export default function NotesId()');
    expect(await readFile(join(root, 'apps/api/src/jobs/send-digest.job.mts'), 'utf8')).toContain("kind: 'app.send-digest'");
    expect(await readFile(join(root, 'packages/db/src/schema/notes.mts'), 'utf8')).toContain("export const notes = table('app', 'notes', {");
  });

  it('refuses a file that exists and a bad name, and writes nothing', async () => {
    const root = await project();
    const io = capture();
    expect(await main(['make:job', 'send'], { cwd: root })).toBe(0);
    await writeFile(join(root, 'apps/api/src/jobs/send.job.mts'), '// mine\n');
    expect(await main(['make:job', 'send'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('apps/api/src/jobs/send.job.mts exists; pick another name');
    expect(await readFile(join(root, 'apps/api/src/jobs/send.job.mts'), 'utf8')).toBe('// mine\n');
    expect(await main(['make:job', 'Send'], { cwd: root })).toBe(2);
    expect(await main(['make:page', '../x'], { cwd: root })).toBe(2);
  });

  it('writes into the folders of the apps section and runs the command from there', async () => {
    const root = await temp();
    await writeFile(join(root, 'launchwright.config.ts'), "export default { modules: {}, apps: { web: { runtime: 'node', path: 'apps/web' }, admin: { runtime: 'web', path: 'apps/admin' } } };\n");
    await mkdir(join(root, 'apps/web/src'), { recursive: true });
    await mkdir(join(root, 'apps/admin/src'), { recursive: true });
    const io = capture();
    expect(await main(['make:job', 'send'], { cwd: root })).toBe(0);
    expect(await main(['make:page', 'home'], { cwd: root })).toBe(0);
    expect(await main(['make:command', 'seed'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('wrote apps/web/src/jobs/send.job.mts\n');
    expect(io.out.join('')).toContain('wrote apps/admin/src/pages/home.page.tsx\n');
    expect(await main(['make:page', 'roles', '--console'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('the project has no console web app');
    expect(await main(['seed'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain(`seed in ${root} with 0 arguments`);
  });

  it('writes the tenant option of a table and requires one with module tenancy', async () => {
    const root = await temp();
    await writeFile(join(root, 'launchwright.config.ts'), 'export default { modules: { tenancy: {} } };\n');
    const io = capture();
    const schema = (name: string) => join(root, 'packages/db/src/schema', `${name}.mts`);
    expect(await main(['make:table', 'notes'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('a new table needs --tenant (its rows belong to tenants) or --shared (all tenants share it)');
    expect(await main(['make:table', 'notes', '--tenant', '--shared'], { cwd: root })).toBe(2);
    expect(await isFile(schema('notes'))).toBe(false);
    expect(await main(['make:table', 'notes', '--tenant'], { cwd: root })).toBe(0);
    expect(await main(['make:table', 'countries', '--shared'], { cwd: root })).toBe(0);
    expect(await main(['make:domain', 'billing'], { cwd: root })).toBe(2);
    expect(await main(['make:domain', 'billing', '--tenant'], { cwd: root })).toBe(0);
    expect(await readFile(schema('notes'), 'utf8')).toContain('}, { tenant: true });');
    expect(await readFile(schema('countries'), 'utf8')).toContain('}, { tenant: false });');
    expect(await readFile(schema('billing'), 'utf8')).toContain('}, { tenant: true });');
    expect((await checkProject(root)).filter((f) => f.level !== 'warning')).toEqual([]);
  });

  it('lets the new project command run as lw <name>', async () => {
    const root = await project();
    const io = capture();
    expect(await main(['make:command', 'seed'], { cwd: root })).toBe(0);
    expect(await main(['seed', 'a'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain(`seed in ${root} with 1 arguments`);
  });
});

describe('make:domain', () => {
  it('writes a module in the node app, then each kind generator writes into it with --domain, and lw check passes', async () => {
    const root = await project();
    const io = capture();
    expect(await main(['make:domain', 'billing'], { cwd: root })).toBe(0);
    const dir = 'apps/api/src/modules/billing';
    const runs: Array<[string[], string]> = [
      [['make:job', 'send', '--domain', 'billing'], `${dir}/jobs/send.job.mts`],
      [['make:command', 'invoice', '--domain', 'billing'], `${dir}/commands/invoice.command.mts`],
      [['make:endpoint', 'invoices', '--domain', 'billing'], `${dir}/http/invoices.mts`],
      [['make:feature', 'pay', '--domain', 'billing'], `${dir}/telegram/pay.feature.mts`],
    ];
    for (const [args] of runs) expect(await main(args, { cwd: root })).toBe(0);
    expect(io.out.join('')).toBe(
      [`${dir}/domain.toml`, `${dir}/index.mts`, `${dir}/services/.gitkeep`, ...runs.map(([, path]) => path)].map((p) => `wrote ${p}\n`).join(''),
    );
    expect(await readFile(join(root, dir, 'domain.toml'), 'utf8')).toBe('name = "billing"\nsummary = "Describe the business area of billing."\nuses = []\ntables = []\n');
    expect(await checkProject(root)).toEqual([]);
    await writeFile(join(root, 'VERSION'), '0.1.0\n');
    expect(await main(['check'], { cwd: root })).toBe(0);
  });

  it('owns the table of its name when the project has packages/db/src/schema', async () => {
    const root = await project();
    await mkdir(join(root, 'packages/db/src/schema'), { recursive: true });
    capture();
    expect(await main(['make:domain', 'billing'], { cwd: root })).toBe(0);
    expect(await readFile(join(root, 'apps/api/src/modules/billing/domain.toml'), 'utf8')).toContain('tables = ["billing"]\n');
    expect(await readFile(join(root, 'packages/db/src/schema/billing.mts'), 'utf8')).toContain("export const billing = table('app', 'billing', {");
  });

  it('owns no table with --no-table', async () => {
    const root = await project();
    await mkdir(join(root, 'packages/db/src/schema'), { recursive: true });
    capture();
    expect(await main(['make:domain', 'touch', '--no-table'], { cwd: root })).toBe(0);
    expect(await readFile(join(root, 'apps/api/src/modules/touch/domain.toml'), 'utf8')).toContain('tables = []\n');
    await expect(readFile(join(root, 'packages/db/src/schema/touch.mts'), 'utf8')).rejects.toThrow(/ENOENT/);
  });

  it('writes into a TS package and a Python app of --host', async () => {
    const root = await temp();
    await writeFile(join(root, 'launchwright.config.ts'), "export default { modules: {}, apps: { api: { runtime: 'node' }, ai: { runtime: 'python', path: 'apps/ai' } } };\n");
    await mkdir(join(root, 'packages/core'), { recursive: true });
    await writeFile(join(root, 'packages/core/package.json'), '{ "name": "core" }\n');
    await mkdir(join(root, 'apps/ai'), { recursive: true });
    await writeFile(join(root, 'apps/ai/pyproject.toml'), '[project]\nname = "ai"\n');
    await mkdir(join(root, 'apps/ai/src/my_ai'), { recursive: true });
    await writeFile(join(root, 'apps/ai/src/my_ai/__init__.py'), '');
    const io = capture();
    expect(await main(['make:domain', 'catalogue', '--host', 'packages/core'], { cwd: root })).toBe(0);
    expect(await main(['make:domain', 'digest', '--host', 'ai'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toBe(
      [
        'packages/core/src/modules/catalogue/domain.toml',
        'packages/core/src/modules/catalogue/index.mts',
        'packages/core/src/modules/catalogue/services/.gitkeep',
        'apps/ai/src/my_ai/modules/digest/domain.toml',
        'apps/ai/src/my_ai/modules/digest/__init__.py',
        'apps/ai/src/my_ai/modules/digest/services/__init__.py',
      ]
        .map((p) => `wrote ${p}\n`)
        .join(''),
    );
  });

  it('refuses a name that a module has in any host, and a --domain that names a Python module', async () => {
    const root = await temp();
    await writeFile(join(root, 'launchwright.config.ts'), "export default { modules: {}, apps: { api: { runtime: 'node' }, ai: { runtime: 'python', path: 'apps/ai' } } };\n");
    await mkdir(join(root, 'apps/ai/src/my_ai'), { recursive: true });
    await writeFile(join(root, 'apps/ai/pyproject.toml'), '[project]\nname = "ai"\n');
    await writeFile(join(root, 'apps/ai/src/my_ai/__init__.py'), '');
    const io = capture();
    expect(await main(['make:domain', 'digest', '--host', 'apps/ai'], { cwd: root })).toBe(0);
    expect(await main(['make:domain', 'digest'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('a domain module digest exists in apps/ai/src/my_ai/modules/digest/; a module name is unique in the project');
    expect(await isFile(join(root, 'apps/api/src/modules/digest/domain.toml'))).toBe(false);
    expect(await main(['make:job', 'send', '--domain', 'digest'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('domain module digest is a Python module in apps/ai/src/my_ai/modules/digest/; this generator writes TS files');
    expect(await main(['make:job', 'send', '--domain', 'nope'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('the project has no domain module nope; run lw make:domain nope first');
  });
});

describe('framework generators', () => {
  async function framework(): Promise<string> {
    const root = await temp();
    await mkdir(join(root, 'modules', 'kernel'), { recursive: true });
    await writeFile(join(root, 'modules', 'kernel', 'module.toml'), 'name = "kernel"\n');
    return root;
  }

  it('make:module writes a module that passes lw module check', async () => {
    const root = await framework();
    capture();
    expect(await main(['make:module', 'shop-feed'], { cwd: root })).toBe(0);
    expect(await checkModule(join(root, 'modules', 'shop-feed'))).toEqual([]);
    const provider = await readFile(join(root, 'modules/shop-feed/ts/src/provider.mts'), 'utf8');
    expect(provider).toContain("export const shopFeedProvider = provider({\n  name: 'shop-feed',");
    expect(await main(['make:module', 'shop-feed'], { cwd: root })).toBe(2);
  });

  it('make:driver writes the driver and a missing contract and fake, and passes lw module check', async () => {
    const root = await framework();
    const io = capture();
    expect(await main(['make:module', 'feed'], { cwd: root })).toBe(0);
    expect(await main(['make:driver', 'feed', 'source', 'rss'], { cwd: root })).toBe(0);
    expect(await main(['make:driver', 'feed', 'source', 'atom'], { cwd: root })).toBe(0);
    expect(io.out.join('').match(/drivers\/source\/contract\.mts/g)).toHaveLength(1);
    expect(await checkModule(join(root, 'modules', 'feed'))).toEqual([]);
    expect(await readFile(join(root, 'modules/feed/ts/src/drivers/source/atom.mts'), 'utf8')).toContain("super('atom', SPEC_VERSION, []);");
    expect(await readFile(join(root, 'modules/feed/ts/tests/contract/source.test.mts'), 'utf8')).toContain('runContract(sourceContract, () => new AtomSourceDriver());');
    expect(await main(['make:driver', 'nope', 'source', 'rss'], { cwd: root })).toBe(2);
  });

  it('make:module needs the framework repo', async () => {
    const root = await project();
    const io = capture();
    expect(await main(['make:module', 'x'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('make:module and make:driver work in the framework repo');
  });

  it('turns names into identifiers', () => {
    expect(camel('user-roles')).toBe('userRoles');
    expect(pascal('notes/[id]')).toBe('NotesId');
  });

  it('gives the identifiers that testing make gives for one name', () => {
    const name = 'a-b_c/d[e]';
    expect([camel(name), pascal(name)]).toEqual(['aBCDe', 'ABCDe']);
    expect([testingCamel(name), testingPascal(name)]).toEqual([camel(name), pascal(name)]);
  });
});
