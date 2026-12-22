// One person holds a session of the app, an operator console, a partner console and a key of the
// partner API. The account is blocked, and every one of them stops at its next use. The owner of
// the partner keeps working.
import { USERS } from '@launchwrighthq/auth';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Journey, type Person, startJourney } from '../support/journey.mts';

let j: Journey;
beforeAll(async () => {
  j = await startJourney();
});
afterAll(async () => j?.app.shutdown());

/** The status of one request through each door of a person. */
async function doors(app: Person, session: Person, key: string): Promise<Record<string, number>> {
  const status = async (path: string, who: Person | null, bearer?: string) => (await j.send(path, who?.browser ?? null, bearer === undefined ? {} : { bearer })).status;
  return {
    app: await status('/v1/referrals/invite', app),
    console: await status('/v1/console/partners', app),
    partner: await status('/v1/partner-console/links', session),
    key: await status('/v1/partner/links', null, key),
  };
}

describe('a blocked person', () => {
  it('loses the app, both consoles and the API key, and the owner keeps the partner', async () => {
    const account = await j.signUp('blocked-owner');
    const owner = await j.openPartner(account, 'blocked', { model: 'share', shareBp: 1_000, currency: 'USD' });
    await j.partner('/api-access', owner, { method: 'PUT', json: { enabled: true } });
    const person = await j.operator('partners.read');
    const { loginUrl } = await j.partner('/members', owner, { json: { account: person.userId, permissions: ['links.read', 'integrations.read', 'integrations.write'] } });
    const session = await j.spend(loginUrl, person.userId);
    const { key } = await j.partner('/api-keys', session, { json: { name: 'Blocked', access: 'read' } });
    expect(await doors(person, session, key)).toEqual({ app: 200, console: 200, partner: 200, key: 200 });

    await j.app.get(USERS).setStatus(DEFAULT_TENANT_ID, person.userId, 'blocked');
    expect(await doors(person, session, key)).toEqual({ app: 401, console: 401, partner: 401, key: 403 });
    expect((await j.send('/v1/partners/console-link', person.browser, { method: 'POST' })).status).toBe(401);
    expect((await j.send('/v1/partner-console/links', owner.browser)).status).toBe(200);
  });
});
