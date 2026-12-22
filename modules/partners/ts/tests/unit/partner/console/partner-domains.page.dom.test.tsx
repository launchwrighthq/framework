/** @jsxImportSource react */
// The Domains page of the partner console in jsdom: the count against the cap, the state
// segments, the DNS dialog with its CNAME record, Check now, Delete refused while links use a
// domain, Add with a refusal under the field, and the cap.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountPartner, shownCells } from '../../../support/console.tsx';
import { DOMAINS, makeDomain } from '../../../support/console/landing-pages.mts';
import { ALL_LEAVES } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const WAITING = DOMAINS.rows[2] ?? makeDomain();
const ANSWERS: Answers = {
  'GET /domains': DOMAINS,
  [`POST /domains/${WAITING.id}/check`]: { ...WAITING, state: 'pending_cert' },
  [`DELETE /domains/${WAITING.id}`]: { removed: true },
  'POST /domains': Response.json({ error: { code: 'partners.domain.reserved', message: 'Reserved.' } }, { status: 409 }),
};

describe('Domains page', () => {
  it('shows the count against the cap and one row per domain with its state', async () => {
    mountPartner('/domains', ALL_LEAVES, ANSWERS);
    expect(await screen.findByText(`${DOMAINS.used} of ${DOMAINS.max}`)).toBeTruthy();
    const grid = await screen.findByRole('table', { name: 'Domains' });
    const row = (await within(grid).findByText('pods.milareads.net')).closest('tr');
    expect(shownCells(row).slice(0, 4)).toEqual(['pods.milareads.net', 'Waiting for DNS', '0', 'Nov 12, 2026, 10:00:00 AM UTC']);
  });

  it('keeps only the waiting domains in the Waiting segment', async () => {
    mountPartner('/domains', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Domains' });
    await within(grid).findByText('go.milareads.com');
    fireEvent.click(screen.getByRole('button', { name: /^Waiting/ }));
    await waitFor(() => expect(within(grid).queryByText('go.milareads.com')).toBeNull());
    expect(within(grid).getByText('listen.milareads.com')).toBeTruthy();
    expect(within(grid).getByText('pods.milareads.net')).toBeTruthy();
  });

  it('opens the DNS dialog with the CNAME record and the waiting alert, and checks now', async () => {
    const calls = mountPartner('/domains', ALL_LEAVES, ANSWERS);
    fireEvent.click(await screen.findByText('pods.milareads.net'));
    const dialog = await screen.findByRole('dialog', { name: 'pods.milareads.net' });
    const record = within(dialog).getByLabelText('CNAME record');
    expect(within(record).getByText(DOMAINS.cnameTarget ?? '')).toBeTruthy();
    expect(within(dialog).getByText('Waiting for DNS')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check now' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === `/domains/${WAITING.id}/check`)).toBe(true));
    expect(await within(dialog).findByText('DNS found. Issuing the certificate')).toBeTruthy();
  });

  it('refuses Delete of a domain that live links use and names the reason', async () => {
    mountPartner('/domains', ALL_LEAVES, ANSWERS);
    fireEvent.click(await screen.findByText('go.milareads.com'));
    const dialog = await screen.findByRole('dialog', { name: 'go.milareads.com' });
    const remove = within(dialog).getByRole('button', { name: 'Delete' });
    expect((remove as HTMLButtonElement).disabled).toBe(true);
    const reason = document.getElementById(remove.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toBe('4 live links use this domain. Move them to another domain first.');
  });

  it('removes a domain that no link uses from the DNS dialog', async () => {
    const calls = mountPartner('/domains', ALL_LEAVES, ANSWERS);
    fireEvent.click(await screen.findByText('pods.milareads.net'));
    const dialog = await screen.findByRole('dialog', { name: 'pods.milareads.net' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === `/domains/${WAITING.id}`)).toBe(true));
  });

  it('shows the refusal of a hostname under the field of the Add dialog', async () => {
    const calls = mountPartner('/domains', ALL_LEAVES, ANSWERS);
    fireEvent.click(await screen.findByRole('button', { name: 'Add domain' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add domain' });
    fireEvent.change(within(dialog).getByLabelText('Hostname'), { target: { value: 'WWW.Podcasts.example' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(await within(dialog).findByText('That hostname belongs to the brand.')).toBeTruthy();
    expect(calls.find((c) => c.method === 'POST' && c.path === '/domains')?.body).toEqual({ hostname: 'www.podcasts.example' });
  });

  it('turns Add domain off at the cap', async () => {
    mountPartner('/domains', ALL_LEAVES, { ...ANSWERS, 'GET /domains': { ...DOMAINS, used: DOMAINS.max } });
    const add = await screen.findByRole('button', { name: 'Add domain' });
    expect((add as HTMLButtonElement).disabled).toBe(true);
  });

  it('hides the writes from a member without domains.write', async () => {
    mountPartner('/domains', ['domains.read'], ANSWERS);
    await screen.findByRole('table', { name: 'Domains' });
    expect(screen.queryByRole('button', { name: 'Add domain' })).toBeNull();
  });
});
