import { beforeEach, describe, expect, it } from 'vitest';
import { TAGS_PER_ROW_MAX } from '../../../src/services/tags.mts';
import { ACTOR, insertLink, insertPartner, world, type World } from '../../support/integrations.mts';

let w: World;
beforeEach(async () => {
  w = await world();
});

describe('TagService.setRow', () => {
  it('sets the tags of a link by name, folds spaces and keeps the first spelling', async () => {
    const partner = await insertPartner(w.db);
    const link = await insertLink(w.db, partner);
    const refs = await w.tags.setRow(partner, 'links', link, ['  Summer   sale ', 'summer sale', 'Ads'], ACTOR);
    expect(refs.map((t) => t.name)).toEqual(['Ads', 'Summer sale']);
    expect((await w.tags.ofRows('links', [link])).get(link)?.map((t) => t.name)).toEqual(['Ads', 'Summer sale']);
    expect(await w.tags.rowsNamed(partner.id, 'links', 'SUMMER  SALE')).toEqual([link]);
  });

  it('refuses a row that is no campaign, a foreign row and too many tags', async () => {
    const [mine, other] = [await insertPartner(w.db), await insertPartner(w.db)];
    const foreign = await insertLink(w.db, other);
    await expect(w.tags.setRow(mine, 'campaigns', foreign, ['x'], ACTOR)).rejects.toMatchObject({ status: 404, code: 'partners.tag.row' });
    await expect(w.tags.setRow(mine, 'links', foreign, ['x'], ACTOR)).rejects.toMatchObject({ status: 404, code: 'partners.tag.row' });
    const link = await insertLink(w.db, mine);
    const many = Array.from({ length: TAGS_PER_ROW_MAX + 1 }, (_, i) => `t${i}`);
    await expect(w.tags.setRow(mine, 'links', link, many, ACTOR)).rejects.toMatchObject({ code: 'partners.tag.row_limit' });
  });
});

describe('TagService.list', () => {
  it('counts the rows of each kind that carry each tag', async () => {
    const partner = await insertPartner(w.db);
    const link = await insertLink(w.db, partner);
    const { integration } = await w.integrations.create(partner, { type: 'test', name: 'T', allLinks: true, tags: ['Ads'] }, ACTOR);
    await w.tags.setRow(partner, 'links', link, ['ads'], ACTOR);
    await w.tags.create(partner, 'Empty', ACTOR);
    expect(await w.tags.list(partner.id)).toEqual([
      { id: expect.any(String), name: 'Ads', counts: { links: 1, integrations: 1, campaigns: 0 } },
      { id: expect.any(String), name: 'Empty', counts: { links: 0, integrations: 0, campaigns: 0 } },
    ]);
    expect((await w.integrations.get(partner, integration.id)).tags.map((t) => t.name)).toEqual(['Ads']);
  });
});

describe('TagService.remove', () => {
  it('refuses a tag on a kind that the caller cannot write, then deletes it from every row', async () => {
    const partner = await insertPartner(w.db);
    const link = await insertLink(w.db, partner);
    const [tag] = await w.tags.setRow(partner, 'links', link, ['Ads'], ACTOR);
    await expect(w.tags.remove(partner, tag!.id, new Set(['integrations']), ACTOR)).rejects.toMatchObject({ status: 409, code: 'partners.tag.in_use', context: expect.objectContaining({ kinds: ['links'] }) });
    expect(await w.tags.remove(partner, tag!.id, new Set(['links', 'integrations']), ACTOR)).toEqual({ links: 1, integrations: 0, campaigns: 0 });
    expect(await w.tags.ofRows('links', [link])).toEqual(new Map());
    expect(w.audits.at(-1)).toMatchObject({ action: 'partners.tag.delete', entityId: partner.id });
  });
});
