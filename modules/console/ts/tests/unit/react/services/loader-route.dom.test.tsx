// The route load: a lazy page shows the loader ring in the content area of the shell until its
// chunk answers, then the page.
import { cleanup, render, screen, within } from '@testing-library/react';
import { type ComponentType, lazy } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleApp, consolePage, createMemoryHistory, type PageEntry } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(cleanup);

/** A lazy page whose chunk answers when the test calls `load`. */
function lazyPage(): { entry: PageEntry; load: () => void } {
  let load: () => void = () => undefined;
  const chunk = new Promise<{ default: ComponentType }>((resolve) => {
    load = () => resolve({ default: () => <p>slow page</p> });
  });
  const meta = consolePage({ path: '/', permission: null, nav: { group: 'overview', label: 'Overview' } });
  return { entry: { page: { meta, default: lazy(() => chunk) } }, load: () => load() };
}

describe('withRouteLoading', () => {
  it('shows the ring in the content area while a lazy page loads', async () => {
    const page = lazyPage();
    const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf([]) } : undefined), preferenceRoutes]);
    render(<ConsoleApp pages={[page.entry]} client={api.client} history={createMemoryHistory('/')} />);
    const loading = await screen.findByTestId('console-route-loading');
    expect(loading.closest('main')?.className).toBe('lw-console-page');
    expect(loading.getAttribute('role')).toBe('status');
    expect(loading.textContent).toBe('Loading the page');
    expect(loading.querySelector('.lw-console-loader-ring')?.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('navigation', { name: 'Console navigation' })).toBeTruthy();
    page.load();
    const content = await screen.findByText('slow page');
    expect(within(content.closest('main') as HTMLElement).queryByTestId('console-route-loading')).toBeNull();
  });
});
