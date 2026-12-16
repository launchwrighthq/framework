// The routes of a console app in Node: the entry script of `index.html`, the props of the rendered
// element, and a real Vite load of the console app in `support/example-app`.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { consolePreset } from '@launchwrighthq/build';
import { systemClock } from '@launchwrighthq/kernel/clock';
import { tmpDir } from '@launchwrighthq/testing';
import { mergeConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import { appPropsOf, appRoutes, entryScript } from '../../../../src/example/index.mts';

const APP = join(import.meta.dirname, '..', '..', '..', 'support', 'example-app');

describe('entryScript', () => {
  it('gives the module script of the page as a path from the Vite root', () => {
    expect(entryScript('<script src="/x.js"></script><script type="module" src="/src/main.tsx"></script>')).toBe('/src/main.tsx');
    expect(entryScript("<script src='./main.tsx' type='module'></script>")).toBe('/main.tsx');
  });

  it('gives null for a page with no module script', () => {
    expect(entryScript('<script src="/x.js"></script>')).toBeNull();
  });
});

describe('appPropsOf', () => {
  it('finds the props with a pages list in the children of a wrapper', () => {
    const app = { props: { pages: [], kind: 'operator' } };
    expect(appPropsOf({ props: { children: [{ props: {} }, app] } })).toBe(app.props);
  });

  it('gives null for an element tree with no pages list', () => {
    expect(appPropsOf({ props: { children: 'text' } })).toBeNull();
  });
});

describe('appRoutes', () => {
  it('loads a console app in Node and gives its sidebar links and its UI elements pages', async () => {
    const config = mergeConfig(consolePreset({ budget: false }), { configFile: false, logLevel: 'silent', cacheDir: await tmpDir() });
    const routes = await appRoutes({ appDir: APP, config });
    expect(routes).toEqual(expect.arrayContaining(['/', '/users', '/roles', '/audit', '/ui-elements/controls', '/ui-elements/overlays']));
    expect(routes.filter((r) => r.includes(':'))).toEqual([]);
    expect(routes.indexOf('/ui-elements/controls')).toBeGreaterThan(routes.indexOf('/users'));
    expect(new Set(routes).size).toBe(routes.length);
  });

  it('refuses an app that renders nothing once the wait ends', async () => {
    const appDir = await tmpDir();
    await writeFile(join(appDir, 'index.html'), '<script type="module" src="/main.mts"></script>');
    await writeFile(join(appDir, 'main.mts'), 'export const quiet = true;\n');
    const clock = { ...systemClock, sleep: () => Promise.resolve() };
    await expect(appRoutes({ appDir, clock, config: { configFile: false, logLevel: 'silent', cacheDir: await tmpDir() } })).rejects.toMatchObject({ code: 'console.example.app' });
  });

  it('wraps an app folder with no index.html in a console.example.routes error', async () => {
    const appDir = await tmpDir();
    await expect(appRoutes({ appDir, config: { configFile: false, logLevel: 'silent', cacheDir: await tmpDir() } })).rejects.toMatchObject({ code: 'console.example.routes' });
  });
});
