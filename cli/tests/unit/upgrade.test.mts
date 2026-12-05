import { cp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codemodsBetween, compareParsedVersions, parseVersion } from '../../src/commands/upgrade.mts';
import { main } from '../../src/main.mts';
import { capture, modproject, recordIo, temp } from '../support/cli.mts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));

afterEach(() => {
  vi.restoreAllMocks();
});

/** A catalogue root with the real modules and skeleton, and test codemods. */
async function catalogue(): Promise<string> {
  const root = await temp('lw-catalogue-');
  await cp(join(repo, 'modules', 'kernel', 'module.toml'), join(root, 'modules', 'kernel', 'module.toml'));
  for (const [version, name] of [
    ['0.2.0', 'b-second.mjs'],
    ['0.2.0', 'a-first.mjs'],
    ['0.10.0', 'only.mjs'],
    ['0.1.5', 'old.mjs'],
    ['1.0.0', 'later.mjs'],
  ]) {
    await mkdir(join(root, 'codemods', version as string), { recursive: true });
    await writeFile(
      join(root, 'codemods', version as string, name as string),
      `import { appendFile } from 'node:fs/promises';\nexport default async function (ctx) { await appendFile(ctx.root + '/codemods.log', '${version}/${name} ' + ctx.from + '>' + ctx.to + '\\n'); }\n`,
    );
  }
  return root;
}

async function project(range: string): Promise<string> {
  const root = await temp();
  await writeFile(join(root, 'launchwright.config.ts'), 'export default {};\n');
  const pkg = { name: 'p', dependencies: { '@launchwrighthq/kernel': range, '@launchwrighthq/db': range, other: '^1.0.0' }, devDependencies: { '@launchwrighthq/cli': range } };
  await writeFile(join(root, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  return root;
}

describe('lw upgrade', () => {
  it('bumps every @launchwrighthq range and runs the codemods after the current version up to the target, in order', async () => {
    const frameworkRoot = await catalogue();
    const root = await project('^0.1.5');
    const io = recordIo();
    expect(await main(['upgrade', '--to', 'v0.10.0', '--no-install'], { cwd: root, frameworkRoot, io: io.sink })).toBe(0);
    expect(await readFile(join(root, 'codemods.log'), 'utf8')).toBe('0.2.0/a-first.mjs 0.1.5>0.10.0\n0.2.0/b-second.mjs 0.1.5>0.10.0\n0.10.0/only.mjs 0.1.5>0.10.0\n');
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    expect(pkg.dependencies).toEqual({ '@launchwrighthq/kernel': '^0.10.0', '@launchwrighthq/db': '^0.10.0', other: '^1.0.0' });
    expect(pkg.devDependencies['@launchwrighthq/cli']).toBe('^0.10.0');
    expect(io.out.join('')).toContain('bumped 3 packages from 0.1.5 to ^0.10.0');
    expect(io.out.join('')).toContain('3 codemods ran');
  });

  it('copies the job kind contracts of the modules of the config after the bump', async () => {
    const frameworkRoot = await catalogue();
    const kinds = join(frameworkRoot, 'modules', 'queue', 'contracts', 'jobs', 'kinds');
    const text = `${JSON.stringify({ kind: 'queue.demo', owner: 'ai', payload: { type: 'object' } })}\n`;
    await cp(join(repo, 'modules', 'queue', 'module.toml'), join(frameworkRoot, 'modules', 'queue', 'module.toml'));
    await mkdir(kinds, { recursive: true });
    await writeFile(join(kinds, 'queue.demo.json'), text);
    const root = await project('^0.1.5');
    await writeFile(join(root, 'launchwright.config.ts'), 'export default { modules: { queue: {} } };\n');
    const io = recordIo();
    expect(await main(['upgrade', '--to', 'v0.10.0', '--no-install', '--no-backfill'], { cwd: root, frameworkRoot, io: io.sink })).toBe(0);
    expect(io.out.join('')).toContain('wrote    contracts/jobs/kinds/queue.demo.json (job kind contract of module queue)');
    expect(await readFile(join(root, 'contracts', 'jobs', 'kinds', 'queue.demo.json'), 'utf8')).toBe(text);
  });

  it('refuses a downgrade and a bad version', async () => {
    const frameworkRoot = await catalogue();
    const root = await project('^0.2.0');
    const io = capture();
    expect(await main(['upgrade', '--to', '0.1.0', '--no-install'], { cwd: root, frameworkRoot })).toBe(2);
    expect(io.err.join('')).toContain('does not go back to 0.1.0');
    expect(await main(['upgrade', '--to', 'latest', '--no-install'], { cwd: root, frameworkRoot })).toBe(2);
    expect(await main(['upgrade', '--to', '0.2.0', '--no-install'], { cwd: root, frameworkRoot })).toBe(0);
    expect(io.out.join('')).toContain('are at 0.2.0 already');
  });

  it('runs the sample codemod of the framework, which changes nothing', async () => {
    const root = await project('^0.0.1');
    const io = recordIo();
    expect(await main(['upgrade', '--to', '0.1.0', '--no-install'], { cwd: root, io: io.sink })).toBe(0);
    expect(io.out.join('')).toContain('codemod  0.1.0/000-sample.mjs');
    expect(io.out.join('')).toContain(`0.1.0 sample: no change in ${root}`);
  });

  it('runs the module backfills after the current version up to the target once per database, in version order', async () => {
    const copy = await modproject();
    const pkg = JSON.parse(await readFile(join(copy, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    pkg.dependencies['@launchwrighthq/backfill-demo'] = '0.1.0';
    await writeFile(join(copy, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
    await symlink(join(repo, 'cli', 'fixtures', 'backfill-demo'), join(copy, 'node_modules', '@launchwrighthq', 'backfill-demo'));
    const run = async (args: string[]): Promise<{ code: number; lines: string[] }> => {
      const io = recordIo();
      const code = await main(args, { cwd: copy, io: io.sink });
      return { code, lines: io.out.join('').split('\n').filter((l) => l.includes('backfill') || l.startsWith('demo')) };
    };

    expect(await run(['upgrade', '--to', '0.2.0', '--no-install'])).toEqual({
      code: 0,
      lines: ['demo backfill-demo 0.1.5 rows=1', 'backfill backfill-demo 0.1.5', 'demo backfill-demo 0.2.0 rows=2', 'backfill backfill-demo 0.2.0', '2 backfills ran'],
    });
    // Another database, or a second try: the recorded backfills are skipped, the rest run.
    expect(await run(['upgrade', '--backfills-from', '0.0.1'])).toEqual({
      code: 0,
      lines: [
        'demo backfill-demo 0.1.0 rows=3',
        'backfill backfill-demo 0.1.0',
        'backfill backfill-demo 0.1.5 ran before; skipped',
        'backfill backfill-demo 0.2.0 ran before; skipped',
        '1 backfills ran',
      ],
    });
    expect(await run(['upgrade', '--to', '0.3.0', '--no-install', '--no-backfill'])).toEqual({ code: 0, lines: ['backfills skipped; run lw upgrade --backfills-from 0.2.0 later'] });
  });

  it('lists no backfill of a module that is not installed', async () => {
    const root = await project('^0.1.0');
    const io = recordIo();
    expect(await main(['upgrade', '--to', '0.2.0', '--no-install'], { cwd: root, io: io.sink })).toBe(0);
    expect(io.out.join('')).toContain('0 backfills ran');
  });

  it('compares versions as numbers', async () => {
    expect(compareParsedVersions(parseVersion('0.10.0')!, parseVersion('v0.9.9')!)).toBeGreaterThan(0);
    expect(parseVersion('workspace:*')).toBeNull();
    expect(await codemodsBetween(join(repo, 'codemods'), [0, 1, 0], [0, 1, 0])).toEqual([]);
  });
});
