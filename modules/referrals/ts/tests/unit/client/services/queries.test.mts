import { describe, expect, it } from 'vitest';
import { createReferralsClient, ReferralsClientError } from '../../../../src/client/index.mts';
import { CLAIMED, fakeFetch, INVITE, PAGE_ONE, PERSON, PERSON_ANSWER, RATES, REWARDS, TREE, TREE_PEOPLE } from '../../../support/client.mts';

const BASE = 'https://api.example.com';

describe('createReferralsClient', () => {
  it('parses the answer of each read route into its wire type', async () => {
    const f = fakeFetch({
      'GET /v1/referrals/invite': INVITE,
      'GET /v1/referrals?depth=2&cursor=c1': PAGE_ONE,
      'GET /v1/referrals/tree': TREE,
      [`GET /v1/referrals/people/${PERSON.id}?cursor=c2`]: PERSON_ANSWER,
      'GET /v1/referrals/rewards': REWARDS,
    });
    const client = createReferralsClient({ baseUrl: BASE, fetch: f.fetch });
    const answers = [await client.invite(), await client.referrals({ depth: 2, cursor: 'c1' }), await client.tree(), await client.person(PERSON.id, { cursor: 'c2' }), await client.rewards()];
    expect(answers).toEqual([INVITE, PAGE_ONE, TREE, PERSON_ANSWER, REWARDS]);
  });

  it('asks for every level, for the people of the tree and for the rates', async () => {
    const all = { ...PAGE_ONE, depth: null };
    const f = fakeFetch({ 'GET /v1/referrals?depth=all': all, 'GET /v1/referrals/tree?people=1': TREE_PEOPLE, 'GET /v1/referrals/rates': RATES });
    const client = createReferralsClient({ baseUrl: BASE, fetch: f.fetch });
    expect([await client.referrals({ depth: 'all' }), await client.tree({ people: true }), await client.rates()]).toEqual([all, TREE_PEOPLE, RATES]);
  });

  it('refuses people columns of different lengths', async () => {
    const people = { ...TREE_PEOPLE.people, parent: [] };
    const client = createReferralsClient({ baseUrl: BASE, fetch: fakeFetch({ 'GET /v1/referrals/tree?people=1': { ...TREE, people } }).fetch });
    await expect(client.tree({ people: true })).rejects.toMatchObject({ code: 'referrals.client.answer', message: 'Answer field "people.parent" is not a list of 1 entries' });
  });

  it('posts the writes with JSON, the CSRF token and the cookies', async () => {
    const f = fakeFetch({ 'POST /v1/referrals/rewards/claim': CLAIMED, 'POST /v1/referrals/invite/opened': { opened: 1, shared: 0 }, 'POST /v1/referrals/capture': { outcome: 'captured' } });
    const client = createReferralsClient({ baseUrl: `${BASE}/`, fetch: f.fetch, csrf: () => 'tok' });
    const answers = [await client.claimRewards('k-1'), await client.inviteOpened(), await client.capture({ kind: 'web', url: '/?ref=r_abcDEF1234' })];
    expect([answers, f.calls.map((c) => [c.url, c.headers['x-csrf-token'], c.body])]).toEqual([
      [CLAIMED, { opened: 1, shared: 0 }, { outcome: 'captured', target: null }],
      [
        [`${BASE}/v1/referrals/rewards/claim`, 'tok', { key: 'k-1' }],
        [`${BASE}/v1/referrals/invite/opened`, 'tok', {}],
        [`${BASE}/v1/referrals/capture`, 'tok', { kind: 'web', url: '/?ref=r_abcDEF1234' }],
      ],
    ]);
  });

  it('rejects an answer with a missing field and names the field', async () => {
    const broken: Record<string, unknown> = { ...INVITE };
    delete broken.token;
    const client = createReferralsClient({ baseUrl: BASE, fetch: fakeFetch({ 'GET /v1/referrals/invite': broken }).fetch });
    await expect(client.invite()).rejects.toMatchObject({ code: 'referrals.client.answer', message: 'Answer field "token" is not a string' });
  });

  it('parses the offer of an invitee and names a bad offer field', async () => {
    const offer = { kind: 'bonus_hours', label: 'Bonus hours', fields: { hours: 48 } };
    const good = createReferralsClient({ baseUrl: BASE, fetch: fakeFetch({ 'GET /v1/referrals/invite': { ...INVITE, offer } }).fetch });
    expect((await good.invite()).offer).toEqual(offer);
    const bad = createReferralsClient({ baseUrl: BASE, fetch: fakeFetch({ 'GET /v1/referrals/invite': { ...INVITE, offer: { ...offer, fields: [] } } }).fetch });
    await expect(bad.invite()).rejects.toMatchObject({ code: 'referrals.client.answer', message: 'Answer field "offer.fields" is not an object' });
  });

  it('rejects a refusal with the status and the code of the server', async () => {
    const f = fakeFetch({ 'GET /v1/referrals/tree': { status: 429, body: { error: { code: 'referrals.rate.limited', message: 'Too many requests' } } } });
    const err = await createReferralsClient({ baseUrl: BASE, fetch: f.fetch })
      .tree()
      .catch((e: unknown) => e);
    expect([err instanceof ReferralsClientError, (err as ReferralsClientError).status, (err as ReferralsClientError).code]).toEqual([true, 429, 'referrals.rate.limited']);
  });

  it('rejects a failed fetch with the network code', async () => {
    const client = createReferralsClient({ baseUrl: BASE, fetch: () => Promise.reject(new TypeError('offline')) });
    await expect(client.invite()).rejects.toMatchObject({ status: 0, code: 'referrals.client.network' });
  });
});
