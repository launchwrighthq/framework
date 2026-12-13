// The audience module in the playground: the seed `packages/db/seeds/audience.mts`, the backfill,
// and the product extension of `apps/api/src/domain/audience/extension.mts` (the source rule
// `note-share`, the language column `bot` and the page resolver of notes), read through the real
// console endpoints.
import { ACQUISITIONS, AUDIENCE, audienceAcquisitions, rangeWindow } from '@launchwrighthq/audience';
import { DB, sql } from '@launchwrighthq/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notePage } from '../../apps/api/src/domain/audience/extension.mts';
import seed from '../../packages/db/seeds/audience.mts';
import { type Booted, bootPlayground, request, signedIn } from '../support/playground.mts';

interface Figures {
  total: number;
  rows: Array<{ key: string; value: number }>;
}

interface Languages {
  columns: Array<{ key: string; label: string; total: number }>;
}

let booted: Booted;
let cookie: string;

beforeAll(async () => {
  booted = await bootPlayground();
  await seed({ db: booted.app.get(DB), out: () => undefined });
  await booted.app.get(ACQUISITIONS).backfill();
  await booted.app.get(AUDIENCE).refreshSnapshots();
  ({ cookie } = await signedIn(booted.app, ['console.enter', 'audience.read']));
});
afterAll(async () => booted?.app.shutdown());

async function read<T>(path: string): Promise<T> {
  const res = await request(booted.hono, `/v1/console/audience${path}`, { headers: { cookie } });
  expect(res.status).toBe(200);
  return (await res.json()) as T;
}

describe('audience in the playground', () => {
  it('classifies the seeded note links with the product source rule', async () => {
    const { from } = rangeWindow('30d', new Date());
    const result = await booted.app
      .get(DB)
      .execute(sql`select count(1)::int as n from ${audienceAcquisitions} where ${audienceAcquisitions.source} = 'note-share' and ${audienceAcquisitions.createdAt} >= ${from.toISOString()}`);
    const stored = (result as unknown as { rows: Array<{ n: number }> }).rows[0]?.n ?? 0;
    const figures = await read<Figures>('/acquisition?range=30d&by=source&mode=new');
    expect(stored).toBeGreaterThan(0);
    expect(figures.rows.find((r) => r.key === 'note-share')?.value).toBe(stored);
  });

  it('lists the product language column after the interface column', async () => {
    const languages = await read<Languages>('/languages');
    expect(languages.columns.map((c) => [c.key, c.label])).toEqual([
      ['interface', 'Interface'],
      ['bot', 'Bot'],
    ]);
  });

  it('resolves a note page to its note entity and leaves other pages out', () => {
    const id = '0190f0f0-aaaa-7000-8000-00000000beef';
    expect(notePage(`https://playground.test/notes/${id}`)).toEqual({ id, title: 'Note 0190f0f0', href: `/notes?id=${id}` });
    expect(notePage('https://playground.test/pricing')).toBeNull();
  });
});
