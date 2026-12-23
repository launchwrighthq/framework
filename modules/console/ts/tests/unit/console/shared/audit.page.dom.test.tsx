// The audit page `/audit`: page numbers, sortable Time, Actor and Action, and
// select filters with the values of `GET /audit/filters`.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import * as auditPage from '../../../../src/console/shared/audit.page.tsx';
import { ConsoleApp, createMemoryHistory } from '../../../../src/react/index.mts';
import { type FakeCall, fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const VALUES: Record<string, string[]> = { actor: ['u-a', 'u-b'], action: ['articles.publish', 'roles.assign'], entity: ['articles'] };

function row(n: number) {
  return { id: `a-${n}`, at: '2026-11-21T09:00:00.000Z', actorId: 'u-a', impersonatorId: null, via: 'session', action: 'articles.publish', entity: 'articles', entityId: `p${n}`, before: null, after: { n }, meta: null };
}

function mount(path: string, pageRows: number) {
  const api = fakeApi([
    (c) => (c.path === '/me' ? { body: meOf(['console.enter', 'audit.read']) } : undefined),
    (c) => (c.path === '/audit/filters' ? { body: { values: VALUES[c.search.get('field') ?? ''] ?? [] } } : undefined),
    (c) => (c.path === '/audit' ? { body: { rows: Array.from({ length: pageRows }, (_, i) => row(i + 1)), nextCursor: null } } : undefined),
    preferenceRoutes,
  ]);
  const history = createMemoryHistory(path);
  render(<ConsoleApp pages={[{ module: 'audit', page: auditPage }]} client={api.client} history={history} staleBundle={false} />);
  return { api, history };
}

const auditReads = (calls: FakeCall[]): Record<string, string>[] => calls.filter((c) => c.path === '/audit').map((c) => Object.fromEntries(c.search));

describe('Audit page', () => {
  it('reads the first page newest first by offset', async () => {
    const { api } = mount('/audit', 50);
    await screen.findByText('p1');
    expect(auditReads(api.calls)).toEqual([{ limit: '50', offset: '0', order: '-at' }]);
    expect(screen.getByText('Page 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next page' }).hasAttribute('disabled')).toBe(false);
  });

  it('reads the page of the URL and turns off Next on a page that is not full', async () => {
    const { api } = mount('/audit?page=3', 2);
    await screen.findByText('p2');
    expect(auditReads(api.calls)).toEqual([{ limit: '50', offset: '100', order: '-at' }]);
    expect(screen.getByText('Page 3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next page' }).hasAttribute('disabled')).toBe(true);
  });

  it('sends the time filter as the from and to of the endpoint', async () => {
    const { api } = mount('/audit?atFrom=2026-12-01T00:00:00.000Z&atTo=2026-12-05T00:00:00.000Z', 1);
    await screen.findByText('p1');
    expect(auditReads(api.calls)).toEqual([{ limit: '50', offset: '0', order: '-at', from: '2026-12-01T00:00:00.000Z', to: '2026-12-05T00:00:00.000Z' }]);
  });

  it('sorts by actor ascending, then descending, on clicks of the header', async () => {
    const { api } = mount('/audit', 1);
    await screen.findByText('p1');
    const table = screen.getByRole('table', { name: 'Audit log' });
    fireEvent.click(within(table).getByRole('button', { name: 'Actor' }));
    await waitFor(() => expect(auditReads(api.calls).at(-1)).toEqual({ limit: '50', offset: '0', order: 'actor' }));
    fireEvent.click(within(table).getByRole('button', { name: /Actor/ }));
    await waitFor(() => expect(auditReads(api.calls).at(-1)).toEqual({ limit: '50', offset: '0', order: '-actor' }));
    expect(within(table).getByRole('button', { name: 'Action' })).toBeTruthy();
    expect(within(table).getByRole('button', { name: /Time/ })).toBeTruthy();
  });

  it('offers the distinct values as select filters with an Any choice', async () => {
    const { api } = mount('/audit', 1);
    await screen.findByText('p1');
    const action = await screen.findByLabelText<HTMLSelectElement>('Action');
    await waitFor(() => expect([...action.options].map((o) => o.textContent)).toEqual(['Any', 'articles.publish', 'roles.assign']));
    expect(action.tagName).toBe('SELECT');
    expect([...screen.getByLabelText<HTMLSelectElement>('Actor').options].map((o) => o.value)).toEqual(['', 'u-a', 'u-b']);
    expect(screen.getByLabelText('Entity id').tagName).toBe('INPUT');
    fireEvent.change(action, { target: { value: 'roles.assign' } });
    await waitFor(() => expect(auditReads(api.calls).at(-1)).toEqual({ limit: '50', offset: '0', order: '-at', action: 'roles.assign' }));
    expect(screen.getByLabelText('Entity id').closest('.lw-console-grid')?.getAttribute('data-fill')).toBe('true');
    expect(api.calls.filter((c) => c.path === '/audit/filters').map((c) => c.search.get('field'))).toEqual(['actor', 'action', 'entity']);
  });
});
