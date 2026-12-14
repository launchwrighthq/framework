/** @jsxImportSource react */
// The OAuth consent screen in jsdom: the app and the person, what the app reads and changes for
// each access level, the decision sent with the request id, and the screen of a refused request.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONSENT_EXIT } from '../../../../src/partner/console/partner-consent.page.tsx';
import { type Answers, mountPartner } from '../../../support/console.tsx';
import { CONSENT } from '../../../support/console/integration-pages.mts';
import { ALL_LEAVES } from '../../../support/console/partner-pages.mts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const QUERY = '?response_type=code&client_id=client-1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb&code_challenge=abc&code_challenge_method=S256&state=s1';
const ANSWERS: Answers = {
  'GET /oauth/consent': CONSENT,
  [`POST /oauth/consent/${CONSENT.request}`]: { redirect: 'https://claude.ai/cb?code=c1&state=s1' },
};

describe('OAuth consent page', () => {
  it('passes the authorization request to the server as it came', async () => {
    const calls = mountPartner(`/oauth/authorize${QUERY}`, ALL_LEAVES, ANSWERS);
    await screen.findByText('Authorize Claude');
    expect(calls.find((c) => c.path === '/oauth/consent')?.query).toMatchObject({ client_id: 'client-1', code_challenge_method: 'S256', state: 's1' });
  });

  it('shows what the app changes only with Read and write', async () => {
    mountPartner(`/oauth/authorize${QUERY}`, ALL_LEAVES, ANSWERS);
    expect(await screen.findByRole('region', { name: 'It can change' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Read only' }));
    expect(screen.queryByRole('region', { name: 'It can change' })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'What it reads' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual(CONSENT.reads);
  });

  it('allows with the chosen access and follows the redirect of the server', async () => {
    const go = vi.spyOn(CONSENT_EXIT, 'go').mockImplementation(() => undefined);
    const calls = mountPartner(`/oauth/authorize${QUERY}`, ALL_LEAVES, ANSWERS);
    fireEvent.click(await screen.findByRole('button', { name: 'Allow as Mila Reyes' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://claude.ai/cb?code=c1&state=s1'));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ decision: 'allow', access: 'write' });
  });

  it('draws one refusal screen for a request that the server refuses', async () => {
    mountPartner(`/oauth/authorize${QUERY}`, ALL_LEAVES, { 'GET /oauth/consent': Response.json({ error: 'invalid_client', error_description: 'unknown client', redirect: null }, { status: 400 }) });
    expect(await screen.findByText('This request cannot be approved')).toBeTruthy();
    expect(screen.getByText('The app is not registered here.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Allow/ })).toBeNull();
  });
});
