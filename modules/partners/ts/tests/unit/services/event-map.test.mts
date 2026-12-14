import { describe, expect, it } from 'vitest';
import { checkRows, defaultRows, kindsOn, mapKeys, type MapScope, rowFor } from '../../../src/services/event-map.mts';
import { pixelTypes } from '../../../src/services/pixels.mts';
import { FakePixel } from '../../../src/drivers/pixel/fake.mts';

const drivers = { meta: new FakePixel(), tiktok: new FakePixel(), googleAds: new FakePixel(), ga4: new FakePixel() };
const types = pixelTypes(drivers);
const kinds = ['link.clicked', 'user.registered', 'user.paid_first', 'user.paid'];
const scope = (over: Partial<MapScope> = {}): MapScope => ({ kinds, goals: [1, 2], allowed: () => true, ...over });

describe('mapKeys', () => {
  it('puts pageview first, then the kinds, then the goals in order', () => {
    expect(mapKeys(['user.paid', 'goal.3'], [2, 1, 2])).toEqual(['pageview', 'user.paid', 'goal.1', 'goal.2']);
  });
});

describe('defaultRows', () => {
  it('turns goal 1 on and a later goal off with the goal event of the type', () => {
    const rows = defaultRows(types.meta.rows, kinds, [1, 2]);
    expect(rows.find((r) => r.key === 'goal.1')).toEqual({ key: 'goal.1', on: true, fbEvent: 'Lead', where: 'server' });
    expect(rows.find((r) => r.key === 'goal.2')).toEqual({ key: 'goal.2', on: false, fbEvent: 'Lead', where: 'server' });
    expect(rowFor(rows, 'user.paid_first')).toEqual({ key: 'user.paid_first', on: true, fbEvent: 'Purchase', where: 'server' });
    expect(rows.find((r) => r.key === 'pageview')).toEqual({ key: 'pageview', on: true, fbEvent: 'PageView', where: 'app' });
  });

  it('starts every Google row off with a GA4 event named', () => {
    const rows = defaultRows(types.google.rows, kinds, [1]);
    expect(kindsOn(rows)).toEqual([]);
    expect(rows.find((r) => r.key === 'user.registered')).toEqual({ key: 'user.registered', on: false, actionId: null, label: null, gaEvent: 'sign_up', where: 'server' });
  });
});

describe('checkRows', () => {
  it('keeps the rows that the input leaves out and takes the rows that it gives', () => {
    const rows = checkRows(types.meta.rows, [{ key: 'user.paid', on: false, fbEvent: 'Purchase' }], null, scope());
    expect(rowFor(rows, 'user.paid')).toBeNull();
    expect(rowFor(rows, 'user.registered')).toEqual({ key: 'user.registered', on: true, fbEvent: 'CompleteRegistration', where: 'server' });
  });

  it('refuses a key that is not in the map, a foreign field and a bad vendor event', () => {
    expect(() => checkRows(types.meta.rows, [{ key: 'goal.9', on: true, fbEvent: 'Lead' }], null, scope())).toThrow(expect.objectContaining({ code: 'partners.integration.mapping' }));
    expect(() => checkRows(types.meta.rows, [{ key: 'user.paid', on: true, ttEvent: 'Purchase' }], null, scope())).toThrow(expect.objectContaining({ code: 'partners.integration.mapping' }));
    expect(() => checkRows(types.tiktok.rows, [{ key: 'user.paid', on: true, ttEvent: 'Pageview' }], null, scope())).toThrow(expect.objectContaining({ code: 'partners.integration.mapping' }));
  });

  it('refuses a withheld kind that the input turns on and turns a withheld default off', () => {
    const withheld = scope({ allowed: (k) => k !== 'user.paid' });
    expect(() => checkRows(types.meta.rows, [{ key: 'user.paid', on: true, fbEvent: 'Subscribe' }], null, withheld)).toThrow(expect.objectContaining({ code: 'partners.integration.kind' }));
    expect(rowFor(checkRows(types.meta.rows, undefined, null, withheld), 'user.paid')).toBeNull();
  });

  it('keeps a withheld kind that was on before the edit', () => {
    const before = checkRows(types.meta.rows, undefined, null, scope());
    const after = checkRows(types.meta.rows, [], before, scope({ allowed: (k) => k !== 'user.paid' }));
    expect(rowFor(after, 'user.paid')).toEqual({ key: 'user.paid', on: true, fbEvent: 'Subscribe', where: 'server' });
  });

  it('drops the row of a goal that the integration stops reporting and adds a new goal off', () => {
    const before = checkRows(types.meta.rows, undefined, null, scope({ goals: [1] }));
    const after = checkRows(types.meta.rows, undefined, before, scope({ goals: [2] }));
    expect(after.map((r) => r.key).filter((k) => k.startsWith('goal.'))).toEqual(['goal.2']);
    expect(rowFor(after, 'goal.2')).toBeNull();
  });

  it('refuses a Google row that is on and names neither an action nor a GA4 event', () => {
    expect(() => checkRows(types.google.rows, [{ key: 'user.paid', on: true, actionId: null, label: null, gaEvent: null }], null, scope())).toThrow(
      expect.objectContaining({ code: 'partners.integration.mapping' }),
    );
    const rows = checkRows(types.google.rows, [{ key: 'user.paid', on: true, actionId: '123', label: 'abc', gaEvent: 'purchase' }], null, scope());
    expect(rowFor(rows, 'user.paid')).toEqual({ key: 'user.paid', on: true, actionId: '123', label: 'abc', gaEvent: 'purchase', where: 'server' });
  });

  it('keeps where a row is sent, and the server sends only the rows of the server and of both', () => {
    const input = [
      { key: 'user.registered', on: true, fbEvent: 'CompleteRegistration', where: 'app' },
      { key: 'user.paid', on: true, fbEvent: 'Subscribe', where: 'both' },
    ];
    const rows = checkRows(types.meta.rows, input, null, scope());
    expect([rowFor(rows, 'user.registered'), rowFor(rows, 'user.paid')?.where]).toEqual([null, 'both']);
    expect(kindsOn(rows)).toEqual(['user.paid_first', 'user.paid', 'goal.1']);
  });

  it('refuses an unknown place and a page view that the server would send', () => {
    expect(() => checkRows(types.meta.rows, [{ key: 'user.paid', on: true, fbEvent: 'Subscribe', where: 'edge' }], null, scope())).toThrow(expect.objectContaining({ code: 'partners.integration.mapping' }));
    expect(() => checkRows(types.meta.rows, [{ key: 'pageview', on: true, fbEvent: 'PageView', where: 'server' }], null, scope())).toThrow(expect.objectContaining({ code: 'partners.integration.mapping' }));
  });
});
