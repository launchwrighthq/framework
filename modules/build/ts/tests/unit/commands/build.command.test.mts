import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveApps } from '@launchwrighthq/kernel';
import { UsageError } from '@launchwrighthq/kernel/args';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import buildCommand, { appsToBuild, pageBudget, parseBuildArgs, reportLines } from '../../../src/commands/build.command.mts';
import { type DocumentMeasure, overBudget } from '../../../src/services/document-budget.mts';

const APPS = resolveApps({
  apps: {
    api: { runtime: 'node', path: 'apps/api' },
    client: { runtime: 'web', path: 'apps/client', servedBy: 'api' },
    console: { runtime: 'web', path: 'apps/console', servedBy: 'api', ssr: false },
    bot: { runtime: 'web', path: 'apps/bot', servedBy: 'api', ssr: false, miniApp: { mount: '/tg/' } },
    shop: { runtime: 'web', path: 'apps/shop', servedBy: 'api', ssr: false },
  },
});

/** A project root with the folders of `APPS`: `shop` on the generated entries (no index.html), `console` with its own module script. */
async function project(): Promise<string> {
  const root = await tmpDir();
  for (const app of ['client', 'console', 'bot', 'shop']) await mkdir(join(root, 'apps', app), { recursive: true });
  await writeFile(join(root, 'apps/console/index.html'), '<body><script type="module" src="/src/main.tsx"></script></body>');
  await writeFile(join(root, 'apps/bot/index.html'), '<body><script type="module" src="/src/main.tsx"></script></body>');
  return root;
}

function captured(): { out: string[]; err: string[]; opts: { cwd: string; out: (l: string) => void; err: (l: string) => void } } {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, opts: { cwd: '/project', out: (l) => out.push(l), err: (l) => err.push(l) } };
}

describe('parseBuildArgs', () => {
  it('reads the app and the mode', () => {
    expect(parseBuildArgs([])).toEqual({});
    expect(parseBuildArgs(['client', '--mode', 'staging'])).toEqual({ app: 'client', mode: 'staging' });
  });

  it('refuses a second app and an unknown flag', () => {
    expect(() => parseBuildArgs(['client', 'console'])).toThrow(UsageError);
    expect(() => parseBuildArgs(['--watch'])).toThrow(UsageError);
  });
});

describe('appsToBuild', () => {
  it('picks each web app with SSR on, a Mini App or SSR off on the generated entries', async () => {
    expect(appsToBuild(await project(), APPS, undefined).map((a) => a.name)).toEqual(['client', 'bot', 'shop']);
  });

  it('leaves out a web app with SSR off and its own module script', async () => {
    const root = await project();
    await writeFile(join(root, 'apps/shop/index.html'), '<body><script type="module" src="/src/main.tsx"></script></body>');
    expect(appsToBuild(root, APPS, undefined).map((a) => a.name)).toEqual(['client', 'bot']);
  });

  it('picks the named web app even with SSR off', async () => {
    expect(appsToBuild(await project(), APPS, 'console').map((a) => a.name)).toEqual(['console']);
  });

  it('refuses an unknown app and an app that is not a web app', async () => {
    const root = await project();
    expect(() => appsToBuild(root, APPS, 'cart')).toThrow(/no app cart; apps: api, client, console, bot, shop/);
    expect(() => appsToBuild(root, APPS, 'api')).toThrow(/api is a node app/);
  });
});

describe('reportLines', () => {
  it('names each output folder and each page over budget', () => {
    const lines = reportLines('/project', {
      app: 'client',
      outputs: [
        { target: 'web', client: '/project/dist/client/client', server: '/project/dist/client/server', pages: [] },
        { target: 'mini', client: '/project/dist/client/mini/client', server: null, pages: [] },
      ],
      overBudget: [
        {
          target: 'web',
          page: 'home',
          file: 'src/pages/home.page.tsx',
          breaches: ['6 modulepreload links, budget 5'],
          measure: { scripts: [], preloads: [], stylesheets: [], scriptBytes: 0, external: [] },
        },
      ],
    });
    expect(lines.out).toEqual(['built client web: dist/client/client and dist/client/server', 'built client mini: dist/client/mini/client']);
    expect(lines.err).toEqual(['client web page home (src/pages/home.page.tsx) is over budget: 6 modulepreload links, budget 5']);
  });
});

describe('pageBudget', () => {
  const sevenPreloads: DocumentMeasure = { scripts: [], preloads: [1, 2, 3, 4, 5, 6, 7].map((n) => `/assets/chunk-${n}.js`), stylesheets: [], scriptBytes: 0, external: [] };
  const breaches = (sections: Record<string, unknown>): string[] => overBudget(sevenPreloads, pageBudget(sections), () => null);

  it('gives the default limits to a project with no build section', () => {
    expect(pageBudget({})).toEqual({ scriptKbBrotli: 375, maxPreloads: 5, maxStylesheets: 2 });
  });

  it('gives the limits that config build.budget sets, without the payload cap', () => {
    expect(pageBudget({ build: { budget: { payloadKb: 96, scriptKbBrotli: 500, maxPreloads: 8, maxStylesheets: 3 } } })).toEqual({ scriptKbBrotli: 500, maxPreloads: 8, maxStylesheets: 3 });
  });

  it('passes a page with 7 preloads at maxPreloads 8 and fails it at the default', () => {
    expect(breaches({ build: { budget: { maxPreloads: 8 } } })).toEqual([]);
    expect(breaches({})).toEqual(['7 modulepreload links, budget 5']);
  });
});

describe('lw build', () => {
  it('returns 1 and names the section for a build section that is not valid', async () => {
    const c = captured();
    expect(await buildCommand.run([], { ...c.opts, config: { apps: APPS, build: { budget: { maxPreloads: -1 } } } })).toBe(1);
    expect(c.err[0]).toMatch(/^lw build: Config section build is not valid: /);
  });

  it('prints the usage and returns 2 for an unknown app', async () => {
    const c = captured();
    expect(await buildCommand.run(['cart'], { ...c.opts, config: { apps: APPS } })).toBe(2);
    expect(c.err[0]).toBe('lw build: the project has no app cart; apps: api, client, console, bot, shop');
    expect(c.err[1]).toBe('usage: lw build [APP] [--mode MODE]');
  });

  it('builds nothing when no web app renders on the server', async () => {
    const c = captured();
    const apps = resolveApps({ apps: { api: { runtime: 'node' }, console: { runtime: 'web', servedBy: 'api', ssr: false } } });
    expect(await buildCommand.run([], { ...c.opts, config: { apps } })).toBe(0);
    expect(c.out).toEqual(['no web app with SSR on, a Mini App or the generated entries; nothing to build']);
  });
});
