// `lw --tenant <slug>` on a project with the real db, rbac and tenancy modules on a PGlite folder.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { domains, tenants } from '@launchwrighthq/tenancy/schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../../src/main.mts';
import { takeTenantOption } from '../../../src/services/command-tenant.mts';
import { capture, modproject } from '../../support/cli.mts';

const ACME = '0190f0f0-0000-7000-8000-00000000000a';
const NEEDS_MODULE = fileURLToPath(new URL('../../../fixtures/needs-module', import.meta.url));
const TELL = "import { currentTenant } from '@launchwrighthq/db';\n";

/** A command that prints its arguments, the ambient tenant and whether it has an app. */
const command = (name: string, fields: string) =>
  `${TELL}export default { name: '${name}', summary: 'x', ${fields} async run(args, opts) { opts.out([args.join(' '), currentTenant(), opts.app !== undefined].map(String).join(' | ')); return 0; } };\n`;

afterEach(() => {
  vi.restoreAllMocks();
});

/** A project with module tenancy, the tenant acme, three project commands and the fixture module `needs`. */
async function tenantProject(): Promise<string> {
  const root = await modproject();
  await rm(join(root, 'apps/api/src/providers/app.provider.mts'));
  const files: Record<string, string> = {
    'apps/api/src/commands/booted.command.mts': command('booted', "app: 'boot', withModules: ['db'],"),
    'apps/api/src/commands/registered.command.mts': command('registered', "app: 'register', withModules: ['db'],"),
    'apps/api/src/commands/plain.command.mts': command('plain', ''),
  };
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  await cp(NEEDS_MODULE, join(root, 'node_modules/@launchwrighthq/needs'), { recursive: true });
  const manifest = join(root, 'package.json');
  const pkg = JSON.parse(await readFile(manifest, 'utf8')) as { dependencies: Record<string, string> };
  for (const name of ['brand', 'client', 'http', 'i18n', 'needs', 'rbac', 'tenancy', 'ui']) pkg.dependencies[`@launchwrighthq/${name}`] = '0.1.0';
  await writeFile(manifest, JSON.stringify(pkg));
  const sections = "env: {}, i18n: { locales: ['en'] }, ui: { theme: 'default' },";
  const config = join(root, 'launchwright.config.ts');
  await writeFile(config, (await readFile(config, 'utf8')).replace('env: {},', sections));
  const db = await createDb({ driver: 'pglite', dataDir: join(root, '.lw', 'pg') });
  await createTables(db, [tenants, domains]);
  await db.insert(tenants).values({ id: ACME, slug: 'acme', name: 'Acme' });
  await db.close();
  return root;
}

describe('takeTenantOption', () => {
  it('takes a leading --tenant and leaves the one of the command', () => {
    expect(takeTenantOption(['--tenant', 'acme', 'db', 'seed'])).toEqual({ tenant: 'acme', argv: ['db', 'seed'] });
    expect(takeTenantOption(['--tenant=acme', 'db'])).toEqual({ tenant: 'acme', argv: ['db'] });
    expect(takeTenantOption(['edge', '--tenant', 'x'])).toEqual({ argv: ['edge', '--tenant', 'x'] });
    expect(() => takeTenantOption(['--tenant', '--env', 'x'])).toThrow('lw --tenant needs the slug of a tenant');
  });
});

describe('lw --tenant', () => {
  it('runs a project command as the tenant, with a booted, a registered or no app', async () => {
    const root = await tenantProject();
    const io = capture();
    for (const [word, app] of [['booted', true], ['registered', true], ['plain', false]] as const) {
      expect([await main(['--tenant', 'acme', word, 'a', '--tenant', 'b'], { cwd: root }), io.err.join('')]).toEqual([0, '']);
      expect(io.out.splice(0).join('')).toBe(`a --tenant b | ${ACME} | ${app}\n`);
    }
    expect(await main(['booted', 'a'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toBe('a | undefined | true\n');
  });

  it('gives a command without the flag the default tenant of a single-tenant app', async () => {
    const root = await tenantProject();
    const config = join(root, 'launchwright.config.ts');
    await writeFile(config, (await readFile(config, 'utf8')).replace("driver: 'pglite',", "driver: 'pglite', defaultTenant: true,"));
    const io = capture();
    expect([await main(['registered', 'a'], { cwd: root }), io.err.join('')]).toEqual([0, '']);
    expect(io.out.join('')).toBe(`a | ${DEFAULT_TENANT_ID} | true\n`);
  });

  it('runs a module command as the tenant, also after --env', async () => {
    const root = await tenantProject();
    const io = capture();
    expect(await main(['--env', 'test', '--tenant', 'acme', 'needs', 'tenant'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toBe(`${ACME}\n`);
  });

  it('refuses a slug that no tenant has', async () => {
    const root = await tenantProject();
    capture();
    await expect(main(['--tenant', 'nobody', 'booted'], { cwd: root })).rejects.toMatchObject({ code: 'tenancy.tenant.unknown', context: { slug: 'nobody' } });
  });

  it('names the missing module in a project without tenancy, and runs no command', async () => {
    const root = await modproject();
    const io = capture();
    expect(await main(['--tenant', 'acme', 'hello'], { cwd: root })).toBe(1);
    expect([io.out.join(''), io.err.join('')]).toEqual(['', 'lw --tenant needs module tenancy, which this project does not have; run lw add tenancy\n']);
  });

  it('refuses a command of lw itself, which runs in no tenant', async () => {
    const root = await modproject();
    const io = capture();
    expect(await main(['--tenant', 'acme', 'check'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toBe('lw check runs in no tenant; lw --tenant <slug> takes a command of a module or of the project\n');
  });
});
