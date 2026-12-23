/** @jsxImportSource react */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createReferralsClient } from '../../../../src/client/index.mts';
import { useClaimRewards, useInvite, useReferralPerson, useReferralRates, useReferrals, useReferralTree, useRewards } from '../../../../src/client/services/react.mts';
import { CLAIMED, fakeFetch, INVITE, LINE, PAGE_ONE, PAGE_TWO, PERSON, PERSON_ANSWER, RATES, REWARDS, TREE, TREE_PEOPLE } from '../../../support/client.mts';

afterEach(cleanup);

const BASE = 'https://api.example.com';

describe('useInvite', () => {
  it('loads the invite answer and loads it again on reload', async () => {
    const f = fakeFetch({ 'GET /v1/referrals/invite': INVITE });
    const client = createReferralsClient({ baseUrl: BASE, fetch: f.fetch });
    const { result } = renderHook(() => useInvite(client));
    await waitFor(() => expect(result.current.data).toEqual(INVITE));
    act(() => result.current.reload());
    await waitFor(() => expect(f.calls).toHaveLength(2));
  });

  it('keeps the error of a refused load', async () => {
    const client = createReferralsClient({ baseUrl: BASE, fetch: fakeFetch({}).fetch });
    const { result } = renderHook(() => useInvite(client));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect([result.current.data, (result.current.error as { status: number }).status]).toEqual([undefined, 404]);
  });
});

describe('useReferralTree', () => {
  it('loads the levels of the network', async () => {
    const client = createReferralsClient({ baseUrl: BASE, fetch: fakeFetch({ 'GET /v1/referrals/tree': TREE }).fetch });
    const { result } = renderHook(() => useReferralTree(client));
    await waitFor(() => expect(result.current.data).toEqual(TREE));
  });

  it('loads the people of the tree when the screen asks for them', async () => {
    const client = createReferralsClient({ baseUrl: BASE, fetch: fakeFetch({ 'GET /v1/referrals/tree?people=1': TREE_PEOPLE }).fetch });
    const { result } = renderHook(() => useReferralTree(client, { people: true }));
    await waitFor(() => expect(result.current.data).toEqual(TREE_PEOPLE));
  });
});

describe('useReferrals', () => {
  it('adds the next page to the people on loadMore and stops at the last page', async () => {
    const f = fakeFetch({ 'GET /v1/referrals?depth=1': PAGE_ONE, 'GET /v1/referrals?depth=1&cursor=c1': PAGE_TWO });
    const client = createReferralsClient({ baseUrl: BASE, fetch: f.fetch });
    const { result } = renderHook(() => useReferrals(client));
    await waitFor(() => expect(result.current.items).toEqual(PAGE_ONE.people));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.items).toEqual([...PAGE_ONE.people, ...PAGE_TWO.people]));
    expect([result.current.more, result.current.total, result.current.currency]).toEqual([false, PAGE_TWO.total, 'USD']);
  });

  it('starts over at the first page when the depth changes', async () => {
    const pageTwo = { ...PAGE_ONE, depth: 2, cursor: null };
    const f = fakeFetch({ 'GET /v1/referrals?depth=1': PAGE_ONE, 'GET /v1/referrals?depth=2': pageTwo });
    const client = createReferralsClient({ baseUrl: BASE, fetch: f.fetch });
    const { result, rerender } = renderHook(({ depth }) => useReferrals(client, { depth }), { initialProps: { depth: 1 } });
    await waitFor(() => expect(result.current.more).toBe(true));
    rerender({ depth: 2 });
    await waitFor(() => expect(result.current.more).toBe(false));
    expect(f.calls.map((c) => c.url)).toEqual([`${BASE}/v1/referrals?depth=1`, `${BASE}/v1/referrals?depth=2`]);
  });
});

describe('useReferralPerson', () => {
  const OTHER = '00000000-0000-4000-8000-000000000009';
  const next = { ...LINE, id: '00000000-0000-4000-8000-0000000000a2' };

  it('loads one person and adds the next page of reward lines on loadMore', async () => {
    const f = fakeFetch({ [`GET /v1/referrals/people/${PERSON.id}`]: { ...PERSON_ANSWER, cursor: 'c1' }, [`GET /v1/referrals/people/${PERSON.id}?cursor=c1`]: { ...PERSON_ANSWER, history: [next] } });
    const client = createReferralsClient({ baseUrl: BASE, fetch: f.fetch });
    const { result } = renderHook(() => useReferralPerson(client, PERSON.id));
    await waitFor(() => expect([result.current.person, result.current.items]).toEqual([PERSON, [LINE]]));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.items).toEqual([LINE, next]));
    expect([result.current.more, result.current.currency]).toEqual([false, 'USD']);
  });

  it('shows nothing of the first person while a second one loads', async () => {
    const client = createReferralsClient({ baseUrl: BASE, fetch: fakeFetch({ [`GET /v1/referrals/people/${PERSON.id}`]: PERSON_ANSWER }).fetch });
    const { result, rerender } = renderHook(({ id }) => useReferralPerson(client, id), { initialProps: { id: PERSON.id } });
    await waitFor(() => expect(result.current.person).toEqual(PERSON));
    rerender({ id: OTHER });
    expect([result.current.person, result.current.items]).toEqual([undefined, []]);
    await waitFor(() => expect((result.current.error as { status: number }).status).toBe(404));
  });
});

describe('useRewards', () => {
  it('loads the totals, the reward lines and the value of every live reward', async () => {
    const client = createReferralsClient({ baseUrl: BASE, fetch: fakeFetch({ 'GET /v1/referrals/rewards': REWARDS }).fetch });
    const { result } = renderHook(() => useRewards(client));
    await waitFor(() => expect([result.current.totals, result.current.items]).toEqual([REWARDS.totals, REWARDS.history]));
    expect([result.current.valueMinor, result.current.currency]).toEqual([REWARDS.valueMinor, REWARDS.currency]);
  });
});

describe('useReferralRates', () => {
  it('loads the rates of the levels', async () => {
    const client = createReferralsClient({ baseUrl: BASE, fetch: fakeFetch({ 'GET /v1/referrals/rates': RATES }).fetch });
    const { result } = renderHook(() => useReferralRates(client));
    await waitFor(() => expect(result.current.data).toEqual(RATES));
  });
});

describe('useClaimRewards', () => {
  it('sends the same key again after a failed claim', async () => {
    let fail = true;
    const keys: unknown[] = [];
    const client = createReferralsClient({
      baseUrl: BASE,
      fetch: async (_url, init) => {
        keys.push(JSON.parse(String(init.body)));
        if (fail) return Response.json({ error: { code: 'http.unavailable', message: 'down' } }, { status: 503 });
        return Response.json(CLAIMED);
      },
    });
    let n = 0;
    const { result } = renderHook(() => useClaimRewards(client, { newKey: () => `key-${++n}` }));
    await act(async () => {
      await expect(result.current.claim()).rejects.toMatchObject({ status: 503 });
    });
    expect((result.current.error as { code: string }).code).toBe('http.unavailable');
    fail = false;
    await act(async () => void (await result.current.claim()));
    await act(async () => void (await result.current.claim()));
    expect([keys, result.current.result]).toEqual([[{ key: 'key-1' }, { key: 'key-1' }, { key: 'key-2' }], CLAIMED]);
  });
});
