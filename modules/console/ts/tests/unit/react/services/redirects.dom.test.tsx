// Path redirects: the target rules, and an old path in the real shell.
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleApp, consolePage, createMemoryHistory, type PageEntry, useParams } from '../../../../src/react/index.mts';
import { consoleRedirects, redirectTarget } from '../../../../src/react/services/redirects.tsx';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(cleanup);

describe('redirectTarget', () => {
  it('fills the params and keeps the query of the old URL', () => {
    expect(redirectTarget('/customers/groups/:id', { id: 'g1' }, '?search=bob')).toBe('/customers/groups/g1?search=bob');
  });

  it('lets a query key of the target win over the old URL', () => {
    expect(redirectTarget('/queue?workers=1', {}, '?x=1&workers=0')).toBe('/queue?x=1&workers=1');
  });
});

describe('consoleRedirects', () => {
  it('gives one page entry per old path with no leaf and no sidebar entry', () => {
    const entries = consoleRedirects({ '/groups': '/customers/groups', '/groups/:id': '/customers/groups/:id' });
    expect(entries.map((e) => [e.page.meta.path, e.page.meta.permission, e.page.meta.nav ?? null, e.module ?? null])).toEqual([
      ['/groups', null, null, null],
      ['/groups/:id', null, null, null],
    ]);
  });

  it('refuses a target that is not a path', () => {
    expect(() => consoleRedirects({ '/old': 'new' })).toThrow(/does not start with "\/"/);
  });

  it('refuses a target that is the old path', () => {
    expect(() => consoleRedirects({ '/old': '/old' })).toThrow(/same path/);
  });

  it('refuses a target param that the old path lacks', () => {
    expect(() => consoleRedirects({ '/old': '/new/:id' })).toThrow(/uses :id/);
  });

  it('refuses a target that another redirect moves again', () => {
    expect(() => consoleRedirects({ '/a': '/b', '/b': '/c' })).toThrow(/itself redirected by \/b/);
  });

  it('refuses an old path that is not a page path', () => {
    expect(() => consoleRedirects({ 'Old Path': '/new' })).toThrow(/is not valid/);
  });
});

function groupPage(): PageEntry {
  return {
    page: {
      meta: consolePage({ path: '/customers/groups/:id', permission: null }),
      default: function Group() {
        return <p>{`group ${useParams().id ?? ''}`}</p>;
      },
    },
  };
}

describe('redirect in the shell', () => {
  it('replaces an old path with the new one and opens the moved page', async () => {
    const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(['console.enter']) } : undefined), preferenceRoutes]);
    const history = createMemoryHistory('/groups/g7?tab=limits');
    const pages = [groupPage(), ...consoleRedirects({ '/groups/:id': '/customers/groups/:id' })];
    render(<ConsoleApp pages={pages} client={api.client} history={history} />);
    expect(await screen.findByText('group g7')).toBeTruthy();
    await waitFor(() => expect(history.location()).toEqual({ pathname: '/customers/groups/g7', search: '?tab=limits' }));
    expect(history.entries).toHaveLength(1);
  });
});
