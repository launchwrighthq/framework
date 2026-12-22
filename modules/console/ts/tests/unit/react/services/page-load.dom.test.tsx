// The pages that load by route: the facts are there at once, the component loads when it opens.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleApp, consolePage, createMemoryHistory, lazyPage, modulePage } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(cleanup);

const meta = (path: string) => consolePage({ path, permission: null, nav: { group: 'operations', label: `page ${path}` } });
const me = (modules: string[]) => fakeApi([(c) => (c.path === '/me' ? { body: { ...meOf([]), modules } } : undefined), preferenceRoutes]);

describe('lazyPage', () => {
  it('loads the component of the open route only', async () => {
    const loaded: string[] = [];
    const page = (path: string) => ({
      page: lazyPage(meta(path), () => {
        loaded.push(path);
        return Promise.resolve({ default: () => <p>{`body ${path}`}</p> });
      }),
    });
    render(<ConsoleApp pages={[page('/a'), page('/b')]} client={me([]).client} history={createMemoryHistory('/a')} />);
    expect(await screen.findByText('body /a')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'page /b' })).toBeTruthy();
    expect(loaded).toEqual(['/a']);
  });
});

describe('modulePage', () => {
  it('names the module and the fix when the build left the page out', async () => {
    render(<ConsoleApp pages={[modulePage('webhooks', meta('/webhooks'), null)]} client={me(['webhooks']).client} history={createMemoryHistory('/webhooks')} staleBundle={false} />);
    const crash = await screen.findByTestId('console-crash');
    expect(crash.textContent).toContain('does not enable the module "webhooks"');
  });
});
