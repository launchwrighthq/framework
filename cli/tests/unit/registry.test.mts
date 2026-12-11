import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { Command } from 'commander';
import { describe, expect, it } from 'vitest';
import { CliError, type CommandSpec, registerCommands, serverEntry } from '../../src/registry.mts';

interface Call {
  name: string;
  args: string[];
  opts: Record<string, unknown>;
}

/** `dev [surfaces...]` with `-e`, its subcommands `dev stop` and `dev services up`, and the hidden old name `stop`. */
function program(calls: Call[]): Command {
  const spec = (name: string, extra: Partial<CommandSpec> = {}): CommandSpec => ({
    name,
    summary: `summary of ${name}`,
    run: async (args, opts) => {
      calls.push({ name, args, opts });
      return 0;
    },
    ...extra,
  });
  const env = { flags: '-e, --env <name>', summary: 'env name' };
  const p = new Command('lw').exitOverride();
  p.configureOutput({ writeOut: () => undefined, writeErr: () => undefined });
  registerCommands(p, [
    spec('dev', { args: [{ name: 'surfaces', summary: 'surfaces', variadic: true }], options: [env, { flags: '--dry-run', summary: 'plan only' }] }),
    spec('dev stop', { options: [env] }),
    spec('dev services up', { args: [{ name: 'services', summary: 'services', variadic: true }] }),
    spec('stop', { options: [env], hidden: true }),
  ]);
  return p;
}

async function parse(argv: string[]): Promise<Call[]> {
  const calls: Call[] = [];
  await program(calls).parseAsync(argv, { from: 'user' });
  return calls;
}

describe('registerCommands', () => {
  it('runs the subcommand and gives it the options after its name', async () => {
    expect(await parse(['dev', 'stop', '-e', 'staging'])).toEqual([{ name: 'dev stop', args: [], opts: { env: 'staging' } }]);
  });

  it('runs a nested subcommand of a command that has an action', async () => {
    expect(await parse(['dev', 'services', 'up', 'postgres'])).toEqual([{ name: 'dev services up', args: ['postgres'], opts: {} }]);
  });

  it('runs the parent action when the first word names no subcommand', async () => {
    expect(await parse(['dev', 'api', 'stop', '-e', 'staging', '--dry-run'])).toEqual([{ name: 'dev', args: ['api', 'stop'], opts: { env: 'staging', dryRun: true } }]);
  });

  it('runs a hidden command by its name', async () => {
    expect(await parse(['stop', '--env', 'local'])).toEqual([{ name: 'stop', args: [], opts: { env: 'local' } }]);
  });

  it('leaves a hidden command out of the help and lists the subcommands', () => {
    const p = program([]);
    expect(p.helpInformation()).toMatch(/^ {2}dev /m);
    expect(p.helpInformation()).not.toMatch(/^ {2}stop /m);
    const dev = p.commands.find((c) => c.name() === 'dev');
    expect(dev?.helpInformation()).toMatch(/^ {2}stop /m);
    expect(dev?.helpInformation()).toMatch(/^ {2}services /m);
  });

  it('refuses two specs with the same name', () => {
    const run = async (): Promise<number> => 0;
    const twice = [
      { name: 'dev stop', summary: 'a', run },
      { name: 'dev stop', summary: 'b', run },
    ];
    expect(() => registerCommands(new Command('lw'), twice)).toThrow(CliError);
  });
});

describe('serverEntry', () => {
  const withExports = async (exports: unknown): Promise<string> => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: '@launchwrighthq/gpu', exports }));
    return dir;
  };

  it('finds a ./server export that is a plain path', async () => {
    const dir = await withExports({ '.': './src/index.mts', './server': './src/server.mts' });
    expect(await serverEntry(dir, '@launchwrighthq/gpu')).toEqual({ specifier: '@launchwrighthq/gpu/server', file: join(dir, 'src/server.mts') });
  });

  it('finds a ./server export of conditions, as the pack writes a compiled package', async () => {
    const dir = await withExports({
      './server': { source: './src/server.mts', import: { types: './dist/server.d.ts', default: './dist/server.mjs' }, require: { types: './dist/server.d.cts', default: './dist/server.cjs' } },
    });
    expect(await serverEntry(dir, '@launchwrighthq/gpu')).toEqual({ specifier: '@launchwrighthq/gpu/server', file: join(dir, 'src/server.mts') });
    const built = await withExports({ './server': { import: { types: './dist/server.d.ts', default: './dist/server.mjs' } } });
    expect(await serverEntry(built, '@launchwrighthq/gpu')).toEqual({ specifier: '@launchwrighthq/gpu/server', file: join(built, 'dist/server.mjs') });
  });

  it('gives null for a package with no ./server export', async () => {
    expect(await serverEntry(await withExports({ '.': './src/index.mts' }), '@launchwrighthq/gpu')).toBeNull();
  });
});
