import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { resolveApps } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkProject, releaseBranch, reportProject } from '../../../src/commands/check.mts';
import { isFile } from '../../../src/files.mts';
import { main } from '../../../src/main.mts';
import { writeAppsContract } from '../../../src/services/apps-contract.mts';
import { capture, temp } from '../../support/cli.mts';

async function put(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

describe('checkProject', () => {
  it('reports a test file beside the source', async () => {
    const root = await tmpDir();
    await put(root, { 'launchwright.config.ts': 'export default {};\n', 'packages/db/src/schema/orders.mts': '', 'packages/db/src/schema/orders.test.mts': '', 'apps/api/tests/unit/x.test.mts': '' });
    expect(await checkProject(root)).toEqual([
      {
        file: 'packages/db/src/schema/orders.test.mts',
        rule: 'tests.beside-source',
        message: 'tests sit in tests/, never beside the source; move it to packages/db/tests/unit/schema/orders.test.mts (spec 2.5)',
      },
    ]);
  });

  it('reports a test file in a kind folder of the api once', async () => {
    const root = await tmpDir();
    await put(root, { 'launchwright.config.ts': 'export default {};\n', 'apps/api/src/routes.mts': '', 'apps/api/src/routes.test.mts': '', 'apps/client/src/pages/home.test.tsx': '' });
    expect((await checkProject(root)).map((f) => [f.file, f.rule])).toEqual([
      ['apps/api/src/routes.test.mts', 'tests.beside-source'],
      ['apps/client/src/pages/home.test.tsx', 'tests.beside-source'],
    ]);
  });

  it('leaves out the folders and files of check.ignore', async () => {
    const files = {
      'apps/webmail/src/inbox.mts': '',
      'apps/webmail/src/inbox.test.ts': '',
      'apps/webmail/src/cards/mail.card.tsx': '',
      'packages/db/src/statements/locks.mts': '',
      'packages/db/src/migrate.mts': '',
      'packages/db/src/stray.mts': '',
    };
    const plain = await tmpDir();
    await put(plain, { 'launchwright.config.ts': 'export default {};\n', ...files });
    expect((await checkProject(plain)).map((f) => [f.file, f.rule])).toEqual([
      ['apps/webmail/src/cards/mail.card.tsx', 'anatomy.misplaced'],
      ['apps/webmail/src/inbox.test.ts', 'tests.beside-source'],
      ['packages/db/src/migrate.mts', 'anatomy.db'],
      ['packages/db/src/statements/locks.mts', 'anatomy.db'],
      ['packages/db/src/stray.mts', 'anatomy.db'],
    ]);
    const ignored = await tmpDir();
    const config = "export default { check: { ignore: ['apps/webmail', 'packages/db/src/statements/', 'packages/db/src/migrate.mts'] } };\n";
    await put(ignored, { 'launchwright.config.ts': config, ...files });
    expect((await checkProject(ignored)).map((f) => [f.file, f.rule])).toEqual([['packages/db/src/stray.mts', 'anatomy.db']]);
  });

  it.each([["'apps/webmail'"], ["['/srv/webmail']"], ["['../webmail']"], ["['']"]])('reports check.ignore %s as no list of project paths', async (value) => {
    const root = await tmpDir();
    await put(root, { 'launchwright.config.ts': `export default { check: { ignore: ${value} } };\n`, 'apps/webmail/src/inbox.test.ts': '' });
    expect((await checkProject(root)).map((f) => [f.file, f.rule])).toEqual([
      ['apps/webmail/src/inbox.test.ts', 'tests.beside-source'],
      ['launchwright.config.ts', 'check.ignore'],
    ]);
  });

  it('checks the files of a node app and a web app whose paths sit outside apps/', async () => {
    const root = await tmpDir();
    const job = "export default job({ kind: 'x', schema: z.void(), async handle() {} });\n";
    await put(root, {
      'launchwright.config.ts': "export default { modules: {}, apps: { api: { runtime: 'node', path: './services/api/' }, client: { runtime: 'web', path: 'web/client' } } };\n",
      'services/api/src/routes.mts': '',
      'services/api/src/jobs/render.job.mts': job,
      'services/api/src/stray.mts': '',
      'services/api/lib/sync.job.mts': job,
      'web/client/src/pages/home.page.tsx': 'export default function Home() {}',
      'web/client/src/pages/grid.tsx': '',
    });
    await writeAppsContract(root, resolveApps({ modules: {}, apps: { api: { runtime: 'node', path: './services/api/' }, client: { runtime: 'web', path: 'web/client' } } }));
    expect((await checkProject(root)).map((f) => [f.file, f.rule])).toEqual([
      ['services/api/lib/sync.job.mts', 'anatomy.misplaced'],
      ['services/api/src/stray.mts', 'anatomy.file'],
      ['web/client/src/pages/grid.tsx', 'anatomy.suffix'],
    ]);
  });
});

describe('reportProject', () => {
  it('prints no findings for the tier folders of tests/ at the project root', async () => {
    const repo = await tmpDir();
    await put(repo, {
      '.git/HEAD': '',
      'demo/launchwright.config.ts': 'export default {};\n',
      'demo/VERSION': '0.1.0\n',
      'demo/tests/integration/boot.test.mts': '',
    });
    const lines: string[] = [];
    expect(await reportProject(join(repo, 'demo'), (line) => lines.push(line))).toBe(0);
    expect(lines).toEqual(['project anatomy: no findings', 'version 0.1.0: 0 copies agree', 'link mode: off']);
  });

  it('reports link mode and fails it on the branch that release.base names', async () => {
    const root = await tmpDir();
    await put(root, {
      'launchwright.config.ts': "export default { modules: { release: { base: 'trunk' } } };\n",
      VERSION: '0.1.0\n',
      '.lw/link.json': '{ "framework": "/src/framework", "python": {} }\n',
    });
    const lines: string[] = [];
    expect(await reportProject(root, (line) => lines.push(line), { branch: 'feature' })).toBe(0);
    expect(lines.at(-1)).toBe('link mode: on, 0 npm and 0 Python packages from /src/framework');
    lines.length = 0;
    expect(await reportProject(root, (line) => lines.push(line), { branch: 'trunk' })).toBe(1);
    expect(lines[0]).toContain('.lw/link.json link.release-branch link mode is on in branch trunk, the release branch');
  });

  it('takes the release branch from release.base of the release module config, default main', async () => {
    const root = await tmpDir();
    await put(root, { 'launchwright.config.ts': 'export default { modules: {} };\n' });
    expect(await releaseBranch(root)).toBe('main');
    await put(root, { 'launchwright.config.ts': "export default { modules: { release: { base: 'trunk', verify: 'lw verify' } } };\n" });
    expect(await releaseBranch(root)).toBe('trunk');
    // The release schema is strict and has no key `branch`, so link mode does not read one.
    await put(root, { 'launchwright.config.ts': "export default { modules: { release: { branch: 'stable' } } };\n" });
    expect(await releaseBranch(root)).toBe('main');
  });

  it('reads only release.base, so the other release keys may hold code', async () => {
    const root = await tmpDir();
    await put(root, { 'launchwright.config.ts': "export default { modules: { release: { base: 'trunk', verify: process.env.VERIFY, timeoutMs: 60_000 } } };\n" });
    expect(await releaseBranch(root)).toBe('trunk');
  });

  it('refuses a release.base that is not a literal and names release.base', async () => {
    const root = await tmpDir();
    await put(root, { 'launchwright.config.ts': 'export default { modules: { release: { base: process.env.BASE } } };\n' });
    await expect(releaseBranch(root)).rejects.toThrow('launchwright.config.ts: release.base must be a literal');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function project(files: Record<string, string>): Promise<string> {
  const root = await temp();
  await writeFile(join(root, 'launchwright.config.ts'), "export default { modules: {} };\n");
  await writeFile(join(root, 'VERSION'), '0.1.0\n');
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

const job = "import { job } from '@launchwrighthq/queue';\nexport default job({ kind: 'x', schema: z.void(), async handle() {} });\n";

describe('lw check', () => {
  it('accepts every file of the anatomy', async () => {
    const root = await project({
      'apps/api/src/routes.mts': '',
      'apps/api/src/permissions.mts': '',
      'apps/api/src/providers/app.provider.mts': 'export default provider({});',
      'apps/api/src/http/notes.mts': '',
      'apps/api/src/middleware/pro-only.mts': '',
      'apps/api/src/domain/notes/service.mts': '',
      'apps/api/src/domain/notes/repo/sql.mts': '',
      'apps/api/src/derived/brand/acme/og-base.png': '',
      'apps/api/src/jobs/render.job.mts': job,
      'apps/api/src/telegram/start.feature.mts': 'export default {};',
      'apps/api/src/telegram/start.world.mts': 'export default defineWorld({ personas: [], facts: [] });',
      'apps/api/src/cards/share.card.tsx': 'export default function Card() {}',
      'apps/api/src/commands/seed.command.mts': 'export default {};',
      'apps/client/src/pages/home.page.tsx': 'export default function Home() {}',
      'apps/client/src/pages/notes/[id].page.tsx': 'export default function Note() {}',
      'apps/client/src/components/grid.tsx': '',
      'apps/console/src/pages/notes.page.tsx': 'export default function Notes() {}',
      'packages/db/src/schema/notes.mts': '',
      'packages/db/src/extend/auth.mts': '',
      'packages/db/src/index.mts': '',
      'packages/contract/src/api.gen.mts': '',
    });
    expect(await checkProject(root)).toEqual([]);
  });

  it('names every misplaced file with the folder where it belongs', async () => {
    const root = await project({
      'apps/api/src/domain/billing/charge.job.mts': job,
      'apps/api/src/helpers.mts': '',
      'apps/api/src/utils/format.mts': '',
      'apps/api/src/jobs/helpers.mts': '',
      'apps/api/src/commands/sub/seed.command.mts': 'export default {};',
      'apps/api/src/domain/loose.mts': '',
      'apps/api/src/http/v1/users.mts': '',
      'apps/api/src/middleware/auth/admin/guard.mts': '',
      'apps/client/src/components/home.page.tsx': 'export default function Home() {}',
      'apps/client/src/pages/grid.tsx': '',
      'packages/db/src/tables.mts': '',
      'packages/shared/src/start.feature.mts': 'export default {};',
    });
    const findings = await checkProject(root);
    const by = Object.fromEntries(findings.map((f) => [f.file, `${f.rule} ${f.message}`]));
    expect(Object.keys(by)).toHaveLength(12);
    expect(by['apps/api/src/domain/billing/charge.job.mts']).toBe('anatomy.misplaced a job file belongs in apps/api/src/jobs/; lw finds no job here');
    expect(by['apps/api/src/commands/sub/seed.command.mts']).toContain('belongs in apps/api/src/commands/');
    expect(by['apps/client/src/components/home.page.tsx']).toContain('belongs in apps/client/src/pages/ or apps/console/src/pages/');
    expect(by['packages/shared/src/start.feature.mts']).toContain('belongs in apps/api/src/telegram/');
    expect(by['apps/api/src/helpers.mts']).toContain('apps/api/src/domain/<area>/');
    expect(by['apps/api/src/utils/format.mts']).toMatch(/^anatomy\.folder folder apps\/api\/src\/utils\/ is not in the anatomy; use .*apps\/api\/src\/domain\//);
    expect(by['apps/api/src/jobs/helpers.mts']).toContain('apps/api/src/jobs/ holds only <name>.job.mts files');
    expect(by['apps/api/src/domain/loose.mts']).toContain('move it to apps/api/src/domain/<area>/');
    expect(by['apps/api/src/http/v1/users.mts']).toBe('anatomy.nested apps/api/src/http/ holds files only, no folders; move it to apps/api/src/http/v1-users.mts');
    expect(by['apps/api/src/middleware/auth/admin/guard.mts']).toBe('anatomy.nested apps/api/src/middleware/ holds files only, no folders; move it to apps/api/src/middleware/auth-admin-guard.mts');
    expect(by['apps/api/src/helpers.mts']).toContain('holds only routes.mts, permissions.mts, main.mts, <name>.main.mts;');
    expect(by['apps/client/src/pages/grid.tsx']).toContain('move other code to apps/client/src/components/');
    expect(by['packages/db/src/tables.mts']).toContain('packages/db/src/schema/<area>.mts');
  });

  it('accepts the entry file of one more process at the source root of the node app', async () => {
    const root = await project({ 'apps/api/src/main.mts': '', 'apps/api/src/bot.main.mts': '', 'apps/api/src/queue-worker2.main.mts': '' });
    expect(await checkProject(root)).toEqual([]);
  });

  it('refuses a process entry with another name shape, and one below the source root', async () => {
    const root = await project({ 'apps/api/src/Bot.main.mts': '', 'apps/api/src/bot_two.main.mts': '', 'apps/api/src/bot.main.ts': '', 'apps/api/src/domain/bot.main.mts': '' });
    expect((await checkProject(root)).map((f) => [f.file, f.rule])).toEqual([
      ['apps/api/src/Bot.main.mts', 'anatomy.file'],
      ['apps/api/src/bot.main.ts', 'anatomy.file'],
      ['apps/api/src/bot_two.main.mts', 'anatomy.file'],
      ['apps/api/src/domain/bot.main.mts', 'anatomy.file'],
    ]);
  });

  it('fails a world file that has no feature file beside it', async () => {
    const root = await project({
      'apps/api/src/telegram/start.feature.mts': 'export default {};',
      'apps/api/src/telegram/menu.world.mts': 'export default {};',
      'apps/api/src/domain/shop/shop.world.mts': 'export default {};',
    });
    const findings = await checkProject(root);
    expect(findings.map((f) => [f.file, f.rule])).toEqual([
      ['apps/api/src/domain/shop/shop.world.mts', 'anatomy.world'],
      ['apps/api/src/telegram/menu.world.mts', 'anatomy.world'],
    ]);
    expect(findings[1]?.message).toContain('apps/api/src/telegram/menu.feature.mts');
  });

  it('fails a suffixed file without the shape of its kind', async () => {
    const root = await project({
      'apps/api/src/jobs/render.job.mts': 'export const render = 1;\n',
      'apps/client/src/pages/home.page.tsx': 'export function Home() {}\n',
    });
    expect(await checkProject(root)).toEqual([
      { file: 'apps/api/src/jobs/render.job.mts', rule: 'anatomy.shape', message: 'a .job.mts file needs a default job() export' },
      { file: 'apps/client/src/pages/home.page.tsx', rule: 'anatomy.shape', message: 'a .page.tsx file needs a default export (the page component)' },
    ]);
  });

  it('prints one line per finding and exits 1', async () => {
    const root = await project({ 'apps/api/src/domain/x/send.job.mts': job });
    const io = capture();
    expect(await main(['check'], { cwd: join(root, 'apps') })).toBe(1);
    expect(io.out.join('')).toBe('apps/api/src/domain/x/send.job.mts anatomy.misplaced a job file belongs in apps/api/src/jobs/; lw finds no job here\nversion 0.1.0: 0 copies agree\nlink mode: off\n');
  });

  it('fails with release.version.copy and the path of a package.json at another version', async () => {
    const root = await project({ 'package.json': '{ "version": "0.1.0", "workspaces": ["apps/*"] }\n', 'apps/api/package.json': '{ "version": "0.2.0" }\n' });
    const io = capture();
    expect(await main(['check'], { cwd: root })).toBe(1);
    expect(io.out.join('')).toBe('apps/api/package.json release.version.copy holds version 0.2.0; VERSION holds 0.1.0\nproject anatomy: no findings\nlink mode: off\n');
  });

  it('fails with release.version.file when VERSION is missing', async () => {
    const root = await project({});
    await rm(join(root, 'VERSION'));
    const io = capture();
    expect(await main(['check'], { cwd: root })).toBe(1);
    expect(io.out.join('')).toBe('VERSION release.version.file VERSION is missing\nproject anatomy: no findings\nlink mode: off\n');
  });

  it('prints the modules.requires warning and exits 0', async () => {
    const root = await project({});
    await writeFile(join(root, 'launchwright.config.ts'), 'export default { modules: { db: {}, ratelimit: {} } };\n');
    const io = capture();
    expect(await main(['check'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toBe(
      'launchwright.config.ts modules.requires warning: module ratelimit requires http, cache, which the project does not list; apps that use them need lw add http and lw add cache\n' +
        'project anatomy: no errors, 1 warnings\nversion 0.1.0: 0 copies agree\nlink mode: off\n',
    );
  });

  it('prints the version and the number of copies that agree', async () => {
    const root = await project({ 'package.json': '{ "version": "0.1.0" }\n', 'CHANGELOG.md': '# Changelog\n\n## 0.1.0 (2026-11-20)\n' });
    const io = capture();
    expect(await main(['check'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toBe('project anatomy: no findings\nversion 0.1.0: 1 copy agrees\nlink mode: off\n');
  });
});

describe('lw check on domain modules', () => {
  const notes = 'apps/api/src/modules/notes';

  it('accepts the kind folders, services and root files of TS and Python modules', async () => {
    const root = await project({
      [`${notes}/domain.toml`]: 'name = "notes"\n',
      [`${notes}/index.mts`]: '',
      [`${notes}/routes.mts`]: '',
      [`${notes}/permissions.mts`]: '',
      [`${notes}/notes.world.mts`]: 'export default {};',
      [`${notes}/http/notes.mts`]: '',
      [`${notes}/jobs/send.job.mts`]: job,
      [`${notes}/commands/seed.command.mts`]: 'export default {};',
      [`${notes}/telegram/start.feature.mts`]: 'export default {};',
      [`${notes}/telegram/start.world.mts`]: 'export default {};',
      [`${notes}/cards/share.card.tsx`]: 'export default function Card() {}',
      [`${notes}/providers/notes.provider.mts`]: 'export default provider({});',
      [`${notes}/services/repo/sql.mts`]: '',
      'packages/core/src/modules/billing/domain.toml': 'name = "billing"\n',
      'packages/core/src/modules/billing/index.mts': '',
      'packages/core/src/modules/billing/jobs/invoice.job.mts': job,
      'apps/ai/src/my_ai/modules/digest/domain.toml': 'name = "digest"\n',
      'apps/ai/src/my_ai/modules/digest/__init__.py': '',
      'apps/ai/src/my_ai/modules/digest/jobs/summarize.py': '',
      'apps/ai/src/my_ai/modules/digest/__pycache__/x.pyc': '',
    });
    expect(await checkProject(root)).toEqual([]);
  });

  it('refuses another folder, a loose file, a file without its suffix and a misplaced kind in a module', async () => {
    const root = await project({
      [`${notes}/domain.toml`]: 'name = "notes"\n',
      [`${notes}/misc/x.mts`]: '',
      [`${notes}/helpers.mts`]: '',
      [`${notes}/jobs/helper.mts`]: '',
      [`${notes}/services/send.job.mts`]: job,
      [`${notes}/http/v1/users.mts`]: '',
      [`${notes}/home.page.tsx`]: 'export default function Home() {}',
      'apps/api/src/modules/loose/x.mts': '',
    });
    const findings = await checkProject(root);
    expect(findings.map((f) => [f.file, f.rule])).toEqual([
      ['apps/api/src/modules/loose/x.mts', 'anatomy.module'],
      [`${notes}/helpers.mts`, 'anatomy.module'],
      [`${notes}/home.page.tsx`, 'anatomy.misplaced'],
      [`${notes}/http/v1/users.mts`, 'anatomy.nested'],
      [`${notes}/jobs/helper.mts`, 'anatomy.suffix'],
      [`${notes}/misc/x.mts`, 'anatomy.module'],
      [`${notes}/services/send.job.mts`, 'anatomy.misplaced'],
    ]);
    const by = Object.fromEntries(findings.map((f) => [f.file, f.message]));
    expect(by[`${notes}/misc/x.mts`]).toBe(
      `folder ${notes}/misc/ is not in the anatomy of a domain module; use ${['http', 'jobs', 'commands', 'telegram', 'cards', 'providers', 'services'].map((f) => `${notes}/${f}/`).join(', ')}`,
    );
    expect(by[`${notes}/http/v1/users.mts`]).toBe(`${notes}/http/ holds files only, no folders; move it to ${notes}/http/v1-users.mts`);
    expect(by[`${notes}/services/send.job.mts`]).toBe(`a job file of a module belongs in ${notes}/jobs/; lw finds no job here`);
    expect(by['apps/api/src/modules/loose/x.mts']).toContain('run lw make:domain loose');
  });

  it('refuses a provider.mts at the module root, which the loader never imports', async () => {
    const root = await project({ [`${notes}/domain.toml`]: 'name = "notes"\n', [`${notes}/provider.mts`]: 'export default provider({});' });
    expect(await checkProject(root)).toEqual([
      {
        file: `${notes}/provider.mts`,
        rule: 'anatomy.module',
        message: `the loader finds a module provider only in ${notes}/providers/; move it to ${notes}/providers/notes.provider.mts`,
      },
    ]);
  });

  it('accepts the domain findings that lw check --baseline writes, and prints their count', async () => {
    // Module a imports module b with no uses entry: one domain.uses finding.
    const root = await project({
      'apps/api/src/modules/a/domain.toml': 'name = "a"\nuses = []\n',
      'apps/api/src/modules/a/index.mts': "export { b } from '../b/index.mts';\n",
      'apps/api/src/modules/b/domain.toml': 'name = "b"\nuses = []\n',
      'apps/api/src/modules/b/index.mts': 'export const b = 1;\n',
    });
    const before = capture();
    expect(await main(['check'], { cwd: root })).toBe(1);
    expect(before.out.join('')).toContain('domain.uses');
    vi.restoreAllMocks();
    capture();
    expect(await main(['check', '--baseline'], { cwd: root })).toBe(0);
    expect(await isFile(join(root, 'domains-baseline.json'))).toBe(true);
    vi.restoreAllMocks();
    const after = capture();
    expect(await main(['check'], { cwd: root })).toBe(0);
    expect(after.out.join('')).toBe('project anatomy: no findings\ndomains: 1 accepted finding in domains-baseline.json\nversion 0.1.0: 0 copies agree\nlink mode: off\n');
  });
});
