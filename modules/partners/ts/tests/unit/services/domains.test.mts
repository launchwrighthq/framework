import { beforeEach, describe, expect, it } from 'vitest';
import { DOMAINS_MAX } from '../../../src/services/domains-rules.mts';
import { archiveLink, type DomainsWorld, domainsWorld } from '../../support/domains.mts';
import { ACTOR, insertLink, insertPartner, TENANT } from '../../support/integrations.mts';

let w: DomainsWorld;
beforeEach(async () => {
  w = await domainsWorld();
});

/** A domain of the partner, walked to live by the sync job. */
async function liveDomain(partner: Awaited<ReturnType<typeof insertPartner>>, hostname: string): Promise<string> {
  const added = await w.domains.add(partner, hostname, ACTOR);
  await w.domains.sync();
  await w.domains.sync();
  return added.id;
}

/** A zone of ours, walked to live by the sync job. */
async function liveZone(hostname: string): Promise<string> {
  const row = await w.domains.addZone(TENANT, hostname, ACTOR);
  await w.domains.sync();
  return row.id;
}

describe('DomainService.add and sync', () => {
  it('walks a partner hostname from requested to live through the sync job', async () => {
    const partner = await insertPartner(w.db);
    const added = await w.domains.add(partner, ' Go.Partner.TEST. ', ACTOR);
    expect(added).toMatchObject({ hostname: 'go.partner.test', kind: 'cname', state: 'pending_cname', cnameTarget: 'cname.domains.test', liveAt: null });
    expect(await w.domains.sync()).toEqual({ checked: 1, changed: 1 });
    expect((await w.domains.page(partner)).rows[0]).toMatchObject({ state: 'pending_cert', verification: 'active', tls: 'pending' });
    await w.clock.advance(300_000);
    expect(await w.domains.sync()).toEqual({ checked: 1, changed: 1 });
    expect((await w.domains.page(partner)).rows[0]).toMatchObject({ state: 'live', tls: 'active', lastError: null, liveAt: w.clock.date().toISOString() });
    expect(await w.domains.sync()).toEqual({ checked: 0, changed: 0 });
    expect(w.stamped).toEqual([partner.id, partner.id, partner.id]);
    expect(w.audits.map((a) => a.action)).toEqual(['partners.domain.add']);
  });

  it('keeps the last error of a failure until a later step succeeds', async () => {
    const partner = await insertPartner(w.db);
    w.driver.fail('go.partner.test', 'the provider refuses the hostname');
    const added = await w.domains.add(partner, 'go.partner.test', ACTOR);
    expect(added).toMatchObject({ state: 'failed', lastError: 'fake: the provider refuses the hostname' });
    expect(await w.domains.sync()).toEqual({ checked: 1, changed: 0 });
    expect((await w.domains.page(partner)).rows[0]).toMatchObject({ state: 'failed', lastError: 'fake: the provider refuses the hostname' });
    w.driver.recover('go.partner.test').waiting('go.partner.test', 'no CNAME record yet');
    await w.domains.sync();
    expect((await w.domains.page(partner)).rows[0]).toMatchObject({ state: 'pending_cname', lastError: 'no CNAME record yet' });
  });

  it('refuses a hostname past the cap of the partner terms', async () => {
    const partner = await insertPartner(w.db, { maxDomains: 2 });
    await w.domains.add(partner, 'a.partner.test', ACTOR);
    w.driver.fail('b.partner.test', 'down');
    await w.domains.add(partner, 'b.partner.test', ACTOR);
    await expect(w.domains.add(partner, 'c.partner.test', ACTOR)).rejects.toMatchObject({ status: 409, code: 'partners.domain.cap', context: expect.objectContaining({ max: 2 }) });
    const page = await w.domains.page(partner);
    expect([page.used, page.max]).toEqual([2, 2]);
    expect((await w.domains.page(await insertPartner(w.db))).max).toBe(DOMAINS_MAX);
  });

  it('refuses a malformed, reserved, taken or zone hostname', async () => {
    const [partner, other] = [await insertPartner(w.db), await insertPartner(w.db)];
    await liveZone('mirror.example');
    await w.domains.add(other, 'go.partner.test', ACTOR);
    const codes: string[] = [];
    for (const h of ['not a host', 'app.partners.example.com', 'go.partner.test', 'mirror.example', 'www.mirror.example']) {
      codes.push(await w.domains.add(partner, h, ACTOR).then(() => 'added', (err: { code: string }) => err.code));
    }
    expect(codes).toEqual([
      'partners.domain.hostname',
      'partners.domain.reserved',
      'partners.domain.taken',
      'partners.domain.taken',
      'partners.domain.reserved',
    ]);
  });
});

describe('DomainService.check', () => {
  it('moves one domain one step and writes an audit line for the new state', async () => {
    const partner = await insertPartner(w.db);
    const added = await w.domains.add(partner, 'go.partner.test', ACTOR);
    expect(await w.domains.check(partner, added.id, ACTOR)).toMatchObject({ state: 'pending_cert' });
    expect(w.audits.at(-1)).toMatchObject({ action: 'partners.domain.check', before: { state: 'pending_cname' }, after: { state: 'pending_cert' } });
    await expect(w.domains.check(await insertPartner(w.db), added.id, ACTOR)).rejects.toMatchObject({ status: 404, code: 'partners.domain.unknown' });
  });
});

describe('DomainService.remove', () => {
  it('refuses a domain while a link uses it, then removes it and releases the hostname', async () => {
    const partner = await insertPartner(w.db);
    const id = await liveDomain(partner, 'go.partner.test');
    const link = await insertLink(w.db, partner);
    await w.db.transaction((tx) => w.domains.links.assign(partner, link, id, { tx }));
    await expect(w.domains.remove(partner, id, ACTOR)).rejects.toMatchObject({ status: 409, code: 'partners.domain.in_use', context: expect.objectContaining({ links: 1 }) });
    expect((await w.domains.page(partner)).rows[0]).toMatchObject({ liveLinks: 1, removable: false });
    await archiveLink(w.db, link, w.clock.date());
    await w.domains.remove(partner, id, ACTOR);
    expect((await w.domains.page(partner)).rows).toEqual([]);
    expect(w.driver.held).toEqual([]);
    expect(await w.domains.links.ofLinks([link])).toEqual(new Map());
    expect(w.audits.at(-1)).toMatchObject({ action: 'partners.domain.remove', before: { hostname: 'go.partner.test', state: 'live' } });
  });

  it('keeps the row when the provider does not release the hostname', async () => {
    const partner = await insertPartner(w.db);
    const id = await liveDomain(partner, 'go.partner.test');
    w.driver.fail('go.partner.test', 'down');
    await expect(w.domains.remove(partner, id, ACTOR)).rejects.toMatchObject({ status: 502, code: 'partners.domain.provider' });
    expect((await w.domains.page(partner)).rows.map((r) => r.id)).toEqual([id]);
  });
});

describe('DomainLinks.assign', () => {
  it('gives each new link the least used live domain of ours, the oldest on a tie', async () => {
    const partner = await insertPartner(w.db);
    const first = await liveZone('one.example');
    const second = await liveZone('two.example');
    const picks: Array<string | null> = [];
    for (const code of [1, 2, 3]) {
      const link = await insertLink(w.db, partner, code);
      picks.push(await w.db.transaction((tx) => w.domains.links.assign(partner, link, undefined, { tx })));
    }
    expect(picks).toEqual([first, second, first]);
    expect((await w.domains.links.options(partner)).map((o) => [o.hostname, o.owner, o.live])).toEqual([
      ['one.example', 'ours', true],
      ['two.example', 'ours', true],
    ]);
  });

  it('refuses a domain that is not live or that another partner owns', async () => {
    const [partner, other] = [await insertPartner(w.db), await insertPartner(w.db)];
    const foreign = await liveDomain(other, 'go.other.test');
    const pending = (await w.domains.add(partner, 'go.partner.test', ACTOR)).id;
    const link = await insertLink(w.db, partner);
    for (const id of [pending, foreign]) {
      await expect(w.db.transaction((tx) => w.domains.links.assign(partner, link, id, { tx }))).rejects.toMatchObject({ status: 400, code: 'partners.domain.unusable' });
    }
    expect(await w.db.transaction((tx) => w.domains.links.assign(partner, link, undefined, { tx }))).toBeNull();
  });
});
