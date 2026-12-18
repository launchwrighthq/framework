import { CLIENT_ENTRY_URL } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { DEMO_ENTRY_URL, type DemoEntryOptions, demoEntrySource, demoHtml } from '../../../../src/example/services/entry.mts';

const OPTIONS: DemoEntryOptions = {
  kit: 'solid',
  pages: { home: '/p/apps/client/src/pages/home.page.tsx', 'auth/sign-in': '/p/apps/client/src/pages/auth/sign-in.page.tsx' },
  rootFile: '/p/apps/client/src/root.tsx',
  routes: [{ path: '/', page: 'home', locales: 'none' }],
  fixtures: [{ method: 'GET', path: '/me', query: '', status: 200, body: { displayName: 'Demo Member' } }],
  apiPattern: '^/(v1|me)(/|$)',
  platforms: ['web', 'telegram', 'pwa'],
  stories: '/p/ui/src/solid/services/stories/index.mts',
  css: ['/p/theme-default/css/theme.css'],
};

describe('demoEntrySource', () => {
  it('imports the theme, the kit, the stories, the root and each page', () => {
    const source = demoEntrySource(OPTIONS);
    expect(source).toContain('import "/p/theme-default/css/theme.css";');
    expect(source).toContain("import { startClient } from '@launchwrighthq/client/solid';");
    expect(source).toContain('import { stories } from "/p/ui/src/solid/services/stories/index.mts";');
    expect(source).toContain('import * as root from "/p/apps/client/src/root.tsx";');
    expect(source).toContain('  "auth/sign-in": () => import("/p/apps/client/src/pages/auth/sign-in.page.tsx"),');
  });

  it('starts the demo with the recorded answers before the client', () => {
    const source = demoEntrySource(OPTIONS);
    const demo = source.indexOf(
      `startDemo({ fixtures: ${JSON.stringify(OPTIONS.fixtures)}, routes: ${JSON.stringify(OPTIONS.routes)}, base: import.meta.env.BASE_URL, apiPattern: ${JSON.stringify(OPTIONS.apiPattern)}, platforms: ["web","telegram","pwa"], uiElements: { stories, el } });`,
    );
    expect(demo).toBeGreaterThan(0);
    expect(source.indexOf('void startClient({ pages: { ...pages, ...demo.pages }, root, mini: false, notice: false });')).toBeGreaterThan(demo);
  });

  it('uses the React adapter and no root for a React app with none', () => {
    const source = demoEntrySource({ ...OPTIONS, kit: 'react', rootFile: null });
    expect(source).toContain("import { startClient } from '@launchwrighthq/client/react';");
    expect(source).toContain('const root = undefined;');
    expect(source).not.toContain('solid-js');
  });
});

describe('demoHtml', () => {
  it('puts the page element and the demo entry at the render markers', () => {
    const html = '<html><head><!--ssr-head--></head><body><!--ssr-body--><!--ssr-scripts--></body></html>';
    expect(demoHtml(html)).toBe(`<html><head></head><body><div id="app"></div><script type="module" src="${DEMO_ENTRY_URL}"></script></body></html>`);
  });

  it('replaces the generated client entry of a document with no markers', () => {
    const html = `<html><body><script type="module" src="${CLIENT_ENTRY_URL}"></script></body></html>`;
    expect(demoHtml(html)).toBe(`<html><body><div id="app"></div><script type="module" src="${DEMO_ENTRY_URL}"></script></body></html>`);
  });

  it('replaces the own entry of an app and keeps a script of another origin', () => {
    const other = '<script type="module" src="https://cdn.example.com/x.js"></script>';
    const html = `<html><body>${other}<script type="module" src="/src/main.tsx"></script></body></html>`;
    expect(demoHtml(html)).toBe(`<html><body>${other}<div id="app"></div><script type="module" src="${DEMO_ENTRY_URL}"></script></body></html>`);
  });
});
