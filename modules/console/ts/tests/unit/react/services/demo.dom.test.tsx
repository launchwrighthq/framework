// The demo console of a static example build: recorded fixtures, a base path, no sign-in, the banner
// and the UI elements pages.
import type { DemoFixture } from '@launchwrighthq/http/demo';
import { defineStory, text } from '@launchwrighthq/ui/stories';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConsoleApp, consolePage, createMemoryHistory, type PageEntry, useConsole } from '../../../../src/react/index.mts';
import { ConsoleRoot } from '../../../../src/react/services/app.tsx';
import { DEMO_DOCS_URL, DemoConsole } from '../../../../src/react/services/demo.tsx';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

const BASE = '/framework/examples/admin/';

interface Thing {
  id: string;
  name: string;
}

function Things(): ReactNode {
  const { client } = useConsole();
  const [rows, setRows] = useState<Thing[]>([]);
  const load = useCallback(() => client.get<{ rows: Thing[] }>('/things').then((page) => setRows(page.rows)), [client]);
  useEffect(() => void load(), [load]);
  const rename = (): void => void client.request('PATCH', '/things/t1', { body: { name: 'Grace' } }).then(load);
  return (
    <div>
      <ul>
        {rows.map((r) => (
          <li key={r.id}>{r.name}</li>
        ))}
      </ul>
      <button onClick={rename}>Rename</button>
    </div>
  );
}

const PAGES: PageEntry[] = [
  { page: { meta: consolePage({ path: '/', permission: null, nav: { group: 'overview', label: 'Home' } }), default: () => <p>home page</p> } },
  { page: { meta: consolePage({ path: '/things', permission: null, nav: { group: 'content', label: 'Things' } }), default: Things } },
];

const FIXTURES: DemoFixture[] = [
  { method: 'GET', path: '/v1/console/me', query: '', status: 200, body: meOf(['console.enter']) },
  { method: 'GET', path: '/v1/console/things', query: '', status: 200, body: { rows: [{ id: 't1', name: 'Ada' }], total: 1 } },
];

const STORIES = [defineStory({ id: 'shout', group: 'Controls', component: (p: { label: string }) => <span>{p.label}</span>, controls: { label: text('Hello') } })];

function renderDemo(): void {
  render(<DemoConsole app={{ pages: PAGES }} root={ConsoleRoot} data={{ base: BASE, fixtures: FIXTURES }} stories={STORIES} />);
}

beforeEach(() => window.history.replaceState(null, '', `${BASE}things`));
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('DemoConsole', () => {
  it('opens the page of the URL under the base path with no sign-in screen', async () => {
    renderDemo();
    expect(await screen.findByText('Ada')).toBeTruthy();
    expect(screen.queryByTestId('console-sign-in')).toBeNull();
    expect(screen.queryByTestId('console-signed-out')).toBeNull();
  });

  it('shows the banner with the sample data sentence and the docs link', async () => {
    renderDemo();
    const banner = await screen.findByTestId('console-demo-banner');
    expect(banner.textContent).toContain('Example with sample data. Changes stay until you reload.');
    expect(screen.getByRole('link', { name: 'Read the docs' }).getAttribute('href')).toBe(DEMO_DOCS_URL);
  });

  it('keeps a write in memory, and a new demo starts from the fixtures again', async () => {
    renderDemo();
    await screen.findByText('Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByText('Grace')).toBeTruthy();
    cleanup();
    renderDemo();
    expect(await screen.findByText('Ada')).toBeTruthy();
  });

  it('links the sidebar entries and the UI elements pages under the base path', async () => {
    renderDemo();
    await screen.findByText('Ada');
    expect(screen.getByRole('link', { name: 'Home' }).getAttribute('href')).toBe(BASE);
    expect(screen.getByRole('link', { name: 'Controls' }).getAttribute('href')).toBe(`${BASE}ui-elements/controls`);
    fireEvent.click(screen.getByRole('link', { name: 'Controls' }));
    expect(await screen.findByText('Hello')).toBeTruthy();
    expect(window.location.pathname).toBe(`${BASE}ui-elements/controls`);
  });

  it('opens the first page after a sign-out', async () => {
    renderDemo();
    await screen.findByText('Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('home page')).toBeTruthy();
    expect(window.location.pathname).toBe(BASE);
  });
});

describe('ConsoleApp outside a demo build', () => {
  it('renders the console with no demo banner', async () => {
    const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(['console.enter']) } : undefined), preferenceRoutes]);
    render(<ConsoleApp pages={PAGES} client={api.client} history={createMemoryHistory('/')} staleBundle={false} />);
    await screen.findByText('home page');
    await waitFor(() => expect(screen.queryByTestId('console-demo-banner')).toBeNull());
  });
});
