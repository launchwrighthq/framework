import { buildHonoApp, moduleRoutes } from '@launchwrighthq/http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getGoalPrompt } from '../../../src/http/app.mts';
import { PARTNER_LINKS } from '../../../src/services/registries-tokens.mts';
import { APP_HOST, type GrowthApp, growthApp, SYSTEM } from '../../support/growth.mts';

/** The route as `partnersRoutes` mounts it, on its own table, so the test needs no route of another file. */
const routes = moduleRoutes('partners-prompt', (r) => {
  r.group({ name: 'partners', prefix: '/v1/partners', locales: 'none', auth: 'session' }, (g) => {
    g.get('/prompt', getGoalPrompt, { id: 'partners.prompt' });
  });
});

let t: GrowthApp;
beforeEach(async () => {
  t = await growthApp();
});
afterEach(async () => {
  await t.close();
});

const prompt = async (token: string): Promise<unknown> => {
  const res = await buildHonoApp(t.app, [routes]).request(`https://${APP_HOST}/v1/partners/prompt`, { headers: { authorization: `Session ${token}` } });
  expect(res.status, await res.clone().text()).toBe(200);
  return res.json();
};

describe('GET /v1/partners/prompt', () => {
  it('answers the goal prompt of the link of the session user', async () => {
    const partner = await t.partner((await t.signUp('owner')).userId);
    const link = await t.app.get(PARTNER_LINKS).create(partner, { name: 'Prompt', goalPrompt: { ask: 'telegram', perDay: 3, rank: 2, gate: null } }, { ...SYSTEM, userId: partner.ownerId });
    const visitor = await t.arrive(`/?ref=${link.token}`);
    await t.join('friend', visitor.cookie);
    expect(await prompt((await t.signUp('friend')).token)).toEqual({ prompt: { ask: 'telegram', perDay: 3, rank: 2, linkId: link.id, gate: null } });
  });

  it('answers a null prompt to a user of no partner', async () => {
    expect(await prompt((await t.signUp('stranger')).token)).toEqual({ prompt: null });
  });
});
