import { join } from 'node:path';
import { resolveApps } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import ssrCommand, { parseSsrArgs } from '../../../../src/ssr/services/command.mts';

const apps = resolveApps({ apps: { api: { runtime: 'node' }, web: { runtime: 'web', path: 'apps/web', servedBy: 'api' } } });

async function run(args: string[]): Promise<{ code: number; err: string[]; root: string }> {
  const root = await tmpDir();
  const err: string[] = [];
  const code = await ssrCommand.run(args, { cwd: root, env: 'local', config: { apps }, out: () => undefined, err: (l) => void err.push(l) });
  return { code, err, root };
}

describe('parseSsrArgs', () => {
  it('takes the widths 390 and 1440 when none are given', () => {
    expect(parseSsrArgs([])).toEqual({ widths: [390, 1440], mini: false });
  });

  it('reads the app, the origin, the widths, the persona and the folder', () => {
    expect(parseSsrArgs(['web', '--url', 'http://127.0.0.1:3000', '--widths', '320, 800', '--mini', '--persona', 'reader', '--out', 'r'])).toEqual({
      app: 'web',
      url: 'http://127.0.0.1:3000',
      widths: [320, 800],
      mini: true,
      persona: 'reader',
      out: 'r',
    });
  });

  it('refuses a width that is not a positive whole number', () => {
    expect(() => parseSsrArgs(['--widths', '390,wide'])).toThrow('--widths takes positive whole numbers');
  });

  it('refuses a url with a path after the origin', () => {
    expect(() => parseSsrArgs(['--url', 'http://127.0.0.1:3000/home'])).toThrow('--url takes an origin');
  });
});

describe('lw qa ssr', () => {
  it('exits 2 and names lw build when the server bundle is missing', async () => {
    const { code, err, root } = await run(['web']);
    expect(code).toBe(2);
    expect(err).toEqual([`lw qa ssr: ${join(root, 'dist/web/server/entry-server.mjs')} is missing. Run lw build web first.`]);
  });

  it('exits 2 for an app that is not a web app of the project', async () => {
    const { code, err } = await run(['shop']);
    expect(code).toBe(2);
    expect(err).toEqual(['lw qa ssr: no web app named shop; web apps: web']);
  });

  it('exits 2 for a Mini App run of an app without miniApp', async () => {
    const { code, err } = await run(['web', '--mini']);
    expect(code).toBe(2);
    expect(err[0]).toBe('lw qa ssr: web app web has no miniApp. Set apps.web.miniApp, or run without --mini.');
  });

  it('prints the usage and exits 2 on an unknown flag', async () => {
    const { code, err } = await run(['--fast']);
    expect(code).toBe(2);
    expect(err[1]).toMatch(/^usage: lw qa ssr/);
  });
});
