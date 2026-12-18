import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { clientRoutesOf, exampleClientRoutes, nameRoute, pageFiles, recorderPaths } from '../../../../src/example/services/routes.mts';

const ENTRY = { name: 'client', app: 'apps/client', kit: 'solid' as const, base: '/', apiPattern: '^/v1/' };

async function put(root: string, file: string, text = ''): Promise<void> {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), text);
}

/** A project with a client app of four pages and an API app whose table routes three of them. */
async function project(): Promise<string> {
  const root = await tmpDir();
  for (const page of ['home', 'discover', 'auth/sign-in', 'profile']) await put(root, `apps/client/src/pages/${page}.page.tsx`);
  await put(root, 'apps/client/src/root.tsx');
  const routes = [
    { kind: 'page', path: '/', page: 'home', locales: 'prefix' },
    { kind: 'page', path: '/sign-in', page: 'auth/sign-in', locales: 'none' },
    { kind: 'page', path: '/profile', page: 'profile', locales: 'none' },
    { kind: 'handler', path: '/me', locales: 'none' },
    { kind: 'page', path: '/admin', page: 'admin', locales: 'none' },
  ];
  await put(root, 'apps/api/src/routes.mts', `export default { routes: ${JSON.stringify(routes)} };\n`);
  return root;
}

describe('pageFiles', () => {
  it('names each page file by its path below the page folder', async () => {
    const root = await project();
    const files = await pageFiles(join(root, 'apps/client'));
    expect(Object.keys(files)).toEqual(['auth/sign-in', 'discover', 'home', 'profile']);
    expect(files['auth/sign-in']).toBe(join(root, 'apps/client/src/pages/auth/sign-in.page.tsx'));
  });
});

describe('exampleClientRoutes', () => {
  it('takes the page routes of the project tables and routes each other page by its name', async () => {
    expect(await exampleClientRoutes(await project(), ENTRY)).toEqual([
      { path: '/', page: 'home', locales: 'prefix' },
      { path: '/sign-in', page: 'auth/sign-in', locales: 'none' },
      { path: '/profile', page: 'profile', locales: 'none' },
      { path: '/discover', page: 'discover', locales: 'none' },
    ]);
  });

  it('refuses a client app with no page file', async () => {
    const root = await tmpDir();
    await expect(exampleClientRoutes(root, ENTRY)).rejects.toMatchObject({ code: 'client.example.pages' });
  });
});

describe('clientRoutesOf', () => {
  it('routes each page by its name when no table routes one', () => {
    expect(clientRoutesOf([], ['home', 'notes/list'])).toEqual([nameRoute('home'), { path: '/notes/list', page: 'notes/list', locales: 'none' }]);
    expect(nameRoute('home').path).toBe('/');
  });

  it('gives no name route at a path that a table route holds', () => {
    const entries = [{ kind: 'page', path: '/browse', page: 'catalogue', locales: 'none' as const }];
    expect(clientRoutesOf(entries, ['catalogue', 'browse', 'plans'])).toEqual([
      { path: '/browse', page: 'catalogue', locales: 'none' },
      { path: '/plans', page: 'plans', locales: 'none' },
    ]);
  });
});

describe('recorderPaths', () => {
  it('skips the sign-in flow and routes with parameters and adds the UI elements', () => {
    const routes = [
      { path: '/', page: 'home', locales: 'prefix' as const },
      { path: '/sign-in', page: 'auth/sign-in', locales: 'none' as const },
      { path: '/two-factor', page: 'auth/two-factor', locales: 'none' as const },
      { path: '/notes/:id', page: 'note', locales: 'none' as const },
      { path: '/security', page: 'auth/security', locales: 'none' as const },
    ];
    expect(recorderPaths(routes, {})).toEqual(['/', '/security', '/ui-elements']);
    expect(recorderPaths(routes, { signIn: '/security' })).toEqual(['/', '/ui-elements']);
  });
});
