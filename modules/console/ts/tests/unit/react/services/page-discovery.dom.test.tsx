// discoveredPages: the page files that the Vite plugin imports become entries, and a discovered page
// opens in the real shell with no catalogue line.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleApp, consolePage, createMemoryHistory, genericPages } from '../../../../src/react/index.mts';
import { discoveredPages, type PageFile, pageModuleOf } from '../../../../src/react/services/page-discovery.mts';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(cleanup);

function pageFile(file: string, path: string, label?: string): PageFile {
  const meta = consolePage({ path, permission: null, ...(label === undefined ? {} : { nav: { group: 'operations', label } }) });
  return [file, { meta, default: () => <p>{`page at ${path}`}</p> }];
}

describe('pageModuleOf', () => {
  it('refuses a file without meta and names the file', () => {
    expect(() => pageModuleOf('src/pages/a.page.tsx', { default: () => null })).toThrow(/src\/pages\/a\.page\.tsx has no "export const meta/);
  });

  it('refuses a file without a default component', () => {
    expect(() => pageModuleOf('src/pages/a.page.tsx', { meta: consolePage({ path: '/a', permission: null }) })).toThrow(/no default export component/);
  });
});

describe('discoveredPages', () => {
  it('gives one project entry per file in file order', () => {
    const entries = discoveredPages([pageFile('src/pages/z.page.tsx', '/z'), pageFile('src/pages/ops/queue.page.tsx', '/queue')]);
    expect(entries.map((e) => [e.page.meta.path, e.module ?? null])).toEqual([
      ['/queue', null],
      ['/z', null],
    ]);
  });

  it('refuses two files that declare one path', () => {
    expect(() => discoveredPages([pageFile('src/pages/a.page.tsx', '/same'), pageFile('src/pages/b.page.tsx', '/same')])).toThrow(
      /\/same is declared by src\/pages\/a\.page\.tsx and by src\/pages\/b\.page\.tsx/,
    );
  });

  it('shows a discovered page in the sidebar and opens it', async () => {
    const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(['console.enter']) } : undefined), preferenceRoutes]);
    const pages = [...(await genericPages()), ...discoveredPages([pageFile('src/pages/ops/queue.page.tsx', '/queue', 'Queue')])];
    render(<ConsoleApp pages={pages} client={api.client} history={createMemoryHistory('/queue')} />);
    const nav = await screen.findByRole('navigation', { name: 'Console navigation' });
    expect(within(nav).getByRole('link', { name: 'Queue' }).getAttribute('href')).toBe('/queue');
    expect(await screen.findByText('page at /queue')).toBeTruthy();
  });
});
