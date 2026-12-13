// `lw console build --kind <kind>`: the command line and the call of the kind build.
import { describe, expect, it } from 'vitest';
import consoleCommand, { parseConsoleArgs } from '../../../src/commands/console.command.mts';
import type { KindBuildOptions } from '../../../src/vite/services/kind-build.mts';

function io() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, opts: { cwd: '/project', out: (l: string) => out.push(l), err: (l: string) => err.push(l) } };
}

describe('parseConsoleArgs', () => {
  it('reads the kind, the app folder and the output folder', () => {
    expect(parseConsoleArgs(['build', '--kind', 'partner'])).toEqual({ kind: 'partner', app: 'apps/console' });
    expect(parseConsoleArgs(['build', '--kind', 'partner', '--app', 'web/admin', '--out', 'out'])).toEqual({ kind: 'partner', app: 'web/admin', out: 'out' });
  });
});

describe('lw console build', () => {
  it('builds the kind bundle of the console app and names the output folder', async () => {
    const calls: KindBuildOptions[] = [];
    const { out, opts } = io();
    const code = await consoleCommand.run(['build', '--kind', 'partner'], {
      ...opts,
      build: async (o) => {
        calls.push(o);
        return '/project/apps/console/dist-partner';
      },
    });
    expect(code).toBe(0);
    expect(calls).toEqual([{ root: '/project/apps/console', kind: 'partner' }]);
    expect(out).toEqual(['built console partner: apps/console/dist-partner']);
  });

  it('exits 2 with the usage when the kind is missing', async () => {
    const { err, opts } = io();
    expect(await consoleCommand.run(['build'], opts)).toBe(2);
    expect(err[0]).toBe('lw console: lw console build needs --kind.');
  });

  it('exits 1 with console.build.failed when the bundle holds a page of another kind', async () => {
    const { err, opts } = io();
    const code = await consoleCommand.run(['build', '--kind', 'partner'], {
      ...opts,
      build: () => Promise.reject(new Error('The partner console carries 1 page(s) of another console kind')),
    });
    expect(code).toBe(1);
    expect(err).toEqual(['console.build.failed: The partner console in apps/console did not build: The partner console carries 1 page(s) of another console kind']);
  });
});
