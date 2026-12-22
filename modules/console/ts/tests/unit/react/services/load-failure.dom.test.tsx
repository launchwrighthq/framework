// The failure banner of a table and the failure beside a field.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { clearPollCache, createMemoryHistory, DataGrid, english, type GridPage, LoadFailure, ReadFailure } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

afterEach(cleanup);
afterEach(clearPollCache);

interface Row {
  id: string;
}

/** A client whose `/users` answers 503 while `down` is true. */
function api(state: { down: boolean }) {
  return fakeApi([
    (c) => (c.path !== '/users' ? undefined : state.down ? { status: 503, body: { error: { code: 'db.read_only', message: 'the database is read only.' } } } : { body: { rows: [{ id: 'ada' }], total: 1 } }),
    preferenceRoutes,
  ]).client;
}

describe('LoadFailure', () => {
  it('names the status and the path of a refused read under the message', async () => {
    const error = (await api({ down: true })
      .get('/users', { page: 2 })
      .catch((err: unknown) => err)) as Error;
    render(<LoadFailure error={error} onRetry={() => undefined} t={english} />);
    expect(document.querySelector('.lw-alert__title')?.textContent).toBe('The rows could not load: the database is read only.');
    expect(document.querySelector('.lw-console-failure-detail')?.textContent).toBe('503 from /v1/console/users');
    expect(screen.getByRole('alert').querySelector('svg')).not.toBeNull();
  });

  it('shows no server line for an error that no server gave', () => {
    render(<LoadFailure error={new Error('timeout')} onRetry={() => undefined} t={english} />);
    expect(document.querySelector('.lw-console-failure-detail')).toBeNull();
  });

  it('keeps the old rows of a grid under a banner that names their time', async () => {
    const state = { down: false };
    const client = api(state);
    render(
      <WithConsole me={meOf(['console.enter'])} client={client} history={createMemoryHistory('/')}>
        <Grid read={(signal) => client.get<GridPage<Row>>('/users', {}, signal)} />
      </WithConsole>,
    );
    await screen.findByText('ada');
    state.down = true;
    fireEvent.click(screen.getByRole('button', { name: 'Id' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/You see the rows of \d{2}:\d{2}/);
    expect(alert.textContent).toContain('503 from /v1/console/users: the database is read only.');
    expect(screen.getByText('ada')).toBeTruthy();
    state.down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

function Grid({ read }: { read: (signal: AbortSignal) => Promise<GridPage<Row>> }) {
  return <DataGrid<Row> id="users" label="Users" rowKey={(r) => r.id} source={(_q, signal) => read(signal)} columns={[{ key: 'id', label: 'Id', sortable: true }]} />;
}

describe('ReadFailure', () => {
  it('says the failure politely and reads again', () => {
    let retries = 0;
    render(
      <ReadFailure
        message="The brands could not load."
        onRetry={() => {
          retries += 1;
        }}
      />,
    );
    expect(screen.getByText('The brands could not load.').closest('[aria-live="polite"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retries).toBe(1);
  });
});
