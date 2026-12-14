/** @jsxImportSource react */
// The API and apps tab in jsdom: the addresses, a new key shown once, revoke of a key and of an
// app, the MCP steps of a client, the tab with the API switch off, and the switch of a person with
// integrations.write and of an operator.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountOperator, mountPartner, TENANT } from '../../../support/console.tsx';
import { API_ACCESS, APP, KEY } from '../../../support/console/integration-pages.mts';
import { ALL_LEAVES, makePartnerView } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const ANSWERS: Answers = {
  'GET /api-access': API_ACCESS,
  'GET /api-keys': { rows: [KEY], max: 10 },
  'GET /apps': { rows: [APP] },
  'POST /api-keys': { key: 'lwp_8fQ2mZr7Kx4vT9pLwN3cY6hB1sJdE5gA0uRqXo', row: { ...KEY, id: 'k-2', name: 'Looker Studio' } },
  [`DELETE /api-keys/${KEY.id}`]: { id: KEY.id },
  [`DELETE /apps/${APP.id}`]: { id: APP.id },
};
const API_ON = { features: ['api'] };

describe('API and apps page', () => {
  it('shows the base address, the header and the keys against the cap', async () => {
    mountPartner('/integrations/api', ALL_LEAVES, ANSWERS, API_ON);
    expect(await screen.findByText(API_ACCESS.baseUrl)).toBeTruthy();
    expect(screen.getByText(API_ACCESS.header)).toBeTruthy();
    expect(await screen.findByText('1 of 10')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'API' }).getAttribute('aria-checked')).toBe('true');
  });

  it('shows the state of the switch to a member who only reads integrations', async () => {
    mountPartner('/integrations/api', ['integrations.read'], ANSWERS, API_ON);
    expect(await screen.findByText('On')).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'API' })).toBeNull();
  });

  it('makes a key and shows it once with what it acts as', async () => {
    const calls = mountPartner('/integrations/api', ALL_LEAVES, ANSWERS, API_ON);
    fireEvent.click(await screen.findByRole('button', { name: 'Create key' }));
    const dialog = await screen.findByRole('dialog', { name: 'New API key' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Looker Studio' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Read and write' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create key' }));
    const shown = await screen.findByRole('dialog', { name: 'Your API key' });
    expect(within(shown).getByTestId('secret-value').textContent).toBe('lwp_8fQ2mZr7Kx4vT9pLwN3cY6hB1sJdE5gA0uRqXo');
    expect(calls.find((c) => c.method === 'POST' && c.path === '/api-keys')?.body).toEqual({ name: 'Looker Studio', access: 'write' });
  });

  it('revokes a key and a connected app after a confirm', async () => {
    const calls = mountPartner('/integrations/api', ALL_LEAVES, ANSWERS, API_ON);
    const keys = await screen.findByRole('table', { name: 'Keys' });
    fireEvent.click(await within(keys).findByRole('button', { name: 'Row actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Revoke' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === `/api-keys/${KEY.id}`)).toBe(true));
    const apps = screen.getByRole('table', { name: 'Connected apps' });
    fireEvent.click(await within(apps).findByRole('button', { name: 'Row actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Revoke' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === `/apps/${APP.id}`)).toBe(true));
  });

  it('gives the Claude Code command with the MCP address', async () => {
    mountPartner('/integrations/api', ALL_LEAVES, ANSWERS, API_ON);
    const steps = await screen.findByRole('list', { name: 'Steps for Claude Code' });
    expect(within(steps).getByText(`claude mcp add --transport http partners ${API_ACCESS.mcpUrl}`)).toBeTruthy();
  });

  it('keeps the tab with the API switch off, so a key still revokes and the partner turns the API on', async () => {
    const off = { ...ANSWERS, 'GET /api-access': { ...API_ACCESS, enabled: false }, 'PUT /api-access': { enabled: true, limits: API_ACCESS.limits } };
    const calls = mountPartner('/integrations/api', ALL_LEAVES, off);
    expect(await screen.findByText(/The API is off/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create key' })).toBeNull();
    const keys = await screen.findByRole('table', { name: 'Keys' });
    fireEvent.click(await within(keys).findByRole('button', { name: 'Row actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Revoke' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === `/api-keys/${KEY.id}`)).toBe(true));
    fireEvent.click(screen.getByRole('switch', { name: 'API' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/api-access')?.body).toEqual({ enabled: true }));
  });

  it('lets the operator turn the API off through the partner route', async () => {
    const base = '/partners/mila-reads';
    const twin = Object.fromEntries(Object.entries(ANSWERS).map(([k, v]) => [k.replace(' /', ` ${base}/`), v]));
    const calls = mountOperator(`${base}/integrations?view=api`, ['partners.read', 'partners.write'], { [`GET ${base}`]: makePartnerView({ tenantId: TENANT }), [`PUT ${base}/api-access`]: {}, ...twin });
    fireEvent.click(await screen.findByRole('switch', { name: 'API' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === `${base}/api-access`)?.body).toEqual({ enabled: false }));
    expect(screen.queryByRole('button', { name: 'Create key' })).toBeNull();
  });
});
