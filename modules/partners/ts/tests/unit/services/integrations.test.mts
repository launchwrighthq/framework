import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { integrations } from '../../../src/schema.mts';
import { SIGNING_SECRET_PREFIX } from '../../../src/services/integrations-rules.mts';
import { ACTOR, insertGoal, insertLink, insertPartner, world, type World } from '../../support/integrations.mts';

let w: World;
beforeEach(async () => {
  w = await world();
});

const META = { pixelId: '123456789012345', testCode: null };

describe('IntegrationService.create', () => {
  it('gives a postbacks integration its signing secret once and stores it sealed', async () => {
    const partner = await insertPartner(w.db);
    const out = await w.integrations.create(partner, { type: 'postbacks', name: ' Tracker ', allLinks: true }, ACTOR);
    expect(out.secret?.startsWith(SIGNING_SECRET_PREFIX)).toBe(true);
    expect(out.integration).toMatchObject({ type: 'postbacks', name: 'Tracker', credentialSet: true, postbacks: [] });
    const [row] = await w.db.select().from(integrations).where(eq(integrations.id, out.integration.id));
    expect(row?.credential).not.toContain(out.secret);
    expect(w.integrations.credentialOf(row!)).toBe(out.secret);
    expect(JSON.stringify(w.audits)).not.toContain(out.secret);
    expect(w.audits.at(-1)).toMatchObject({ action: 'partners.integration.create', entity: 'partners.integration', entityId: out.integration.id });
  });

  it('builds the event map of a pixel type and never answers its token', async () => {
    const partner = await insertPartner(w.db);
    await insertGoal(w.db, partner, 1);
    const out = await w.integrations.create(partner, { type: 'meta', name: 'Meta', allLinks: true, goals: [1], settings: META, credential: 'meta-token-1' }, ACTOR);
    expect(out.secret).toBeNull();
    expect(out.integration.sends).toContain('goal.1');
    expect(out.integration.sends).toContain('user.paid_first');
    expect(JSON.stringify(out.integration)).not.toContain('meta-token-1');
    expect(JSON.stringify(w.audits)).not.toContain('meta-token-1');
  });

  it('refuses a pixel type without its token, a bad pixel id and an unknown type', async () => {
    const partner = await insertPartner(w.db);
    await expect(w.integrations.create(partner, { type: 'meta', name: 'M', allLinks: true, settings: META }, ACTOR)).rejects.toMatchObject({ code: 'partners.integration.credential' });
    await expect(w.integrations.create(partner, { type: 'meta', name: 'M', allLinks: true, settings: { pixelId: '12' }, credential: 't' }, ACTOR)).rejects.toMatchObject({
      code: 'partners.integration.settings',
    });
    await expect(w.integrations.create(partner, { type: 'fax', name: 'M', allLinks: true }, ACTOR)).rejects.toMatchObject({ code: 'partners.integration.type' });
  });

  it('refuses the integration past the cap of the partner', async () => {
    const partner = await insertPartner(w.db, { maxIntegrations: 1 });
    await w.integrations.create(partner, { type: 'test', name: 'One', allLinks: true }, ACTOR);
    await expect(w.integrations.create(partner, { type: 'test', name: 'Two', allLinks: true }, ACTOR)).rejects.toMatchObject({ status: 409, code: 'partners.integration.cap' });
  });

  it('refuses the Ads customer of another partner, and takes it for a second integration of the same one', async () => {
    const [mine, other] = [await insertPartner(w.db), await insertPartner(w.db)];
    const google = { type: 'google', name: 'G', allLinks: true, settings: { customerId: '1234567890' }, credential: 'token' };
    await w.integrations.create(mine, google, ACTOR);
    await w.integrations.create(mine, { ...google, name: 'G2' }, ACTOR);
    await expect(w.integrations.create(other, google, ACTOR)).rejects.toMatchObject({ status: 409, code: 'partners.integration.account_taken' });
    const { integration } = await w.integrations.create(other, { ...google, settings: { customerId: '9876543210' } }, ACTOR);
    await expect(w.integrations.update(other, integration.id, { settings: google.settings }, ACTOR)).rejects.toMatchObject({ code: 'partners.integration.account_taken' });
  });

  it('refuses a link or a goal of another partner', async () => {
    const [mine, other] = [await insertPartner(w.db), await insertPartner(w.db)];
    const foreign = await insertLink(w.db, other);
    await expect(w.integrations.create(mine, { type: 'test', name: 'T', allLinks: false, linkIds: [foreign] }, ACTOR)).rejects.toMatchObject({ code: 'partners.integration.link' });
    await insertGoal(w.db, other, 1);
    await expect(w.integrations.create(mine, { type: 'test', name: 'T', allLinks: true, goals: [1] }, ACTOR)).rejects.toMatchObject({ code: 'partners.integration.goal' });
  });
});

describe('IntegrationService.update', () => {
  it('changes links and tags, keeps the token, and remaps the goals of the map', async () => {
    const partner = await insertPartner(w.db);
    const link = await insertLink(w.db, partner);
    await insertGoal(w.db, partner, 1);
    await insertGoal(w.db, partner, 2);
    const { integration } = await w.integrations.create(partner, { type: 'meta', name: 'Meta', allLinks: true, goals: [1], settings: META, credential: 'tok' }, ACTOR);
    const after = await w.integrations.update(partner, integration.id, { allLinks: false, linkIds: [link], goals: [2], tags: ['Paid', 'paid', 'Q4'] }, ACTOR);
    expect(after).toMatchObject({ allLinks: false, linkIds: [link], goals: [2], credentialSet: true });
    expect(after.tags.map((t) => t.name)).toEqual(['Paid', 'Q4']);
    const keys = (after.settings.events as Array<{ key: string }>).map((r) => r.key);
    expect(keys).toContain('goal.2');
    expect(keys).not.toContain('goal.1');
  });

  it('refuses to drop a goal that a postback of the integration sends', async () => {
    const partner = await insertPartner(w.db);
    await insertGoal(w.db, partner, 1);
    await insertGoal(w.db, partner, 2);
    const { integration } = await w.integrations.create(partner, { type: 'postbacks', name: 'PB', allLinks: true, goals: [1, 2] }, ACTOR);
    await w.postbacks.create(partner, integration.id, { method: 'GET', url: 'https://track.example/pb?cid={click_id}', allEvents: false, events: ['goal.1'] }, ACTOR);
    await expect(w.integrations.update(partner, integration.id, { goals: [2] }, ACTOR)).rejects.toMatchObject({ status: 409, code: 'partners.integration.goal_in_use' });
  });
});

describe('IntegrationService.rotate', () => {
  it('gives a new secret that replaces the old one at once', async () => {
    const partner = await insertPartner(w.db);
    const { integration, secret } = await w.integrations.create(partner, { type: 'postbacks', name: 'PB', allLinks: true }, ACTOR);
    const rotated = await w.integrations.rotate(partner, integration.id, ACTOR);
    expect(rotated.secret).not.toBe(secret);
    expect(w.integrations.credentialOf(await w.integrations.row(w.db, partner.id, integration.id))).toBe(rotated.secret);
    expect(w.audits.at(-1)).toMatchObject({ action: 'partners.integration.rotate', after: null });
  });
});

describe('IntegrationService.goalGuard', () => {
  it('keeps a goal that is the only goal of an integration and lets a shared goal go', async () => {
    const partner = await insertPartner(w.db);
    await insertGoal(w.db, partner, 1);
    await insertGoal(w.db, partner, 2);
    await w.integrations.create(partner, { type: 'test', name: 'Solo', allLinks: true, goals: [1] }, ACTOR);
    await w.integrations.create(partner, { type: 'test', name: 'Both', allLinks: true, goals: [1, 2] }, ACTOR);
    await expect(w.goals.remove(partner, 1, ACTOR)).rejects.toMatchObject({ status: 409, code: 'partners.goal.needed', context: expect.objectContaining({ blockers: ['integration Solo'] }) });
    await expect(w.goals.remove(partner, 2, ACTOR)).resolves.toEqual({ deleted: true });
  });

  it('takes a removed goal out of the postbacks that list it', async () => {
    const partner = await insertPartner(w.db);
    await insertGoal(w.db, partner, 1);
    await insertGoal(w.db, partner, 2);
    const { integration } = await w.integrations.create(partner, { type: 'postbacks', name: 'PB', allLinks: true, goals: [1, 2] }, ACTOR);
    const listed = (events: string[]) => w.postbacks.create(partner, integration.id, { method: 'GET', url: 'https://track.example/pb?cid={click_id}', allEvents: false, events }, ACTOR);
    const [both, only] = [await listed(['goal.1', 'goal.2']), await listed(['goal.2'])];
    await w.goals.remove(partner, 2, ACTOR);
    expect((await w.integrations.get(partner, integration.id)).postbacks.map((p) => p.events)).toEqual([['goal.1'], []]);
    await expect(w.postbacks.update(partner, both.id, { active: false }, ACTOR)).resolves.toMatchObject({ events: ['goal.1'] });
    await expect(w.postbacks.update(partner, only.id, { active: false }, ACTOR)).resolves.toMatchObject({ active: false });
  });

  it('frees the goal when its integration is removed', async () => {
    const partner = await insertPartner(w.db);
    await insertGoal(w.db, partner, 1);
    const { integration } = await w.integrations.create(partner, { type: 'test', name: 'Solo', allLinks: true, goals: [1] }, ACTOR);
    await w.integrations.remove(partner, integration.id, ACTOR);
    await expect(w.goals.remove(partner, 1, ACTOR)).resolves.toEqual({ deleted: true });
    expect(await w.integrations.list(partner)).toEqual([]);
  });
});
