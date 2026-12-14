/** @jsxImportSource react */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createPartnersClient, type PartnersFetch } from '../../../../src/client/index.mts';
import { useGoalPrompt, usePartnerConsoleLink, usePartnerMe, usePartnerPixels } from '../../../../src/client/services/react.mts';

afterEach(cleanup);

const BASE = 'https://api.example.com';
const ME = { partnerConsole: true, role: 'owner', slug: 'acme', name: 'Acme' };
const LINK = { url: 'https://partners.example.com/enter#t=abc', expiresAt: '2026-12-13T10:05:00.000Z', slug: 'acme', role: 'owner' };
const PIXELS = { pixels: [{ integrationId: 'i1', type: 'meta', ids: { pixelId: '111' }, pageview: null, events: [{ eventId: 'f1', name: 'Lead' }] }] };
const PROMPT = { prompt: { ask: 'email', perDay: 1, rank: 0, linkId: 'l1', gate: null } };

/** A fetch that answers each `<method> <path>` from `routes`, else 404, and keeps each call. */
function fakeFetch(routes: Record<string, unknown>): { fetch: PartnersFetch; calls: string[] } {
  const calls: string[] = [];
  const fetch: PartnersFetch = async (url, init) => {
    const key = `${init.method ?? 'GET'} ${new URL(url).pathname}`;
    calls.push(key);
    const body = routes[key];
    return body === undefined ? Response.json({ error: { code: 'partners.partner.none', message: 'No partner.' } }, { status: 404 }) : Response.json(body);
  };
  return { fetch, calls };
}

describe('usePartnerMe', () => {
  it('loads whether the user may open the partner console', async () => {
    const client = createPartnersClient({ baseUrl: BASE, fetch: fakeFetch({ 'GET /v1/partners/me': ME }).fetch });
    const { result } = renderHook(() => usePartnerMe(client));
    await waitFor(() => expect(result.current.data).toEqual(ME));
  });
});

describe('usePartnerConsoleLink', () => {
  it('mints the link only when the user asks for it', async () => {
    const f = fakeFetch({ 'POST /v1/partners/console-link': LINK });
    const client = createPartnersClient({ baseUrl: BASE, fetch: f.fetch, csrf: () => 'csrf-1' });
    const { result } = renderHook(() => usePartnerConsoleLink(client));
    expect(f.calls).toEqual([]);
    let opened: unknown;
    await act(async () => {
      opened = await result.current.open();
    });
    expect([opened, result.current.link, f.calls]).toEqual([LINK, LINK, ['POST /v1/partners/console-link']]);
  });

  it('keeps the refusal of a user of no partner', async () => {
    const client = createPartnersClient({ baseUrl: BASE, fetch: fakeFetch({}).fetch, csrf: () => 'csrf-1' });
    const { result } = renderHook(() => usePartnerConsoleLink(client));
    let refused: unknown;
    await act(async () => {
      refused = await result.current.open().catch((error: unknown) => error);
    });
    expect([(refused as { status: number }).status, (result.current.error as { status: number }).status]).toEqual([404, 404]);
  });
});

describe('useGoalPrompt', () => {
  it('loads the goal prompt that is due', async () => {
    const client = createPartnersClient({ baseUrl: BASE, fetch: fakeFetch({ 'GET /v1/partners/prompt': PROMPT }).fetch });
    const { result } = renderHook(() => useGoalPrompt(client));
    await waitFor(() => expect(result.current.data).toEqual(PROMPT));
  });
});

describe('usePartnerPixels', () => {
  it('fires the pending pixels on the tags of the page', async () => {
    const fired: unknown[][] = [];
    const client = createPartnersClient({ baseUrl: BASE, fetch: fakeFetch({ 'GET /v1/partners/pixels': PIXELS }).fetch });
    const fbq = (...args: unknown[]) => void fired.push(args);
    const { result } = renderHook(() => usePartnerPixels(client, { fbq }));
    await waitFor(() => expect(result.current.data).toEqual(PIXELS));
    expect(fired).toEqual([
      ['set', 'autoConfig', false, '111'],
      ['init', '111'],
      ['trackSingle', '111', 'Lead', {}, { eventID: 'f1' }],
    ]);
  });
});
