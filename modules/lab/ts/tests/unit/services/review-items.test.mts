import { describe, expect, it } from 'vitest';
import type { AnswerSubject } from '../../../src/services/answers.mts';
import { reviewItems, sideFile } from '../../../src/services/review-items.mts';
import { labProject, readJson } from '../../support/lab-project.mts';

const ITEMS = { 'lab/voices/items/one/a.mp3': 'a', 'lab/voices/items/one/b.mp3': 'b' };

function makeSubject(blind: boolean): AnswerSubject {
  return { slug: 'voices', type: 'review', variants: [{ id: 'a' }, { id: 'b' }], ask: { kind: 'pair', blind } };
}

describe('reviewItems', () => {
  it('names each side by its variant without blind', async () => {
    const root = await labProject(ITEMS);
    expect(await reviewItems(root, makeSubject(false))).toEqual([
      {
        id: 'one',
        sides: [
          { side: 'a', url: '/lab/files/lab/voices/items/one/a.mp3', media: 'audio' },
          { side: 'b', url: '/lab/files/lab/voices/items/one/b.mp3', media: 'audio' },
        ],
      },
    ]);
  });

  it('gives blind sides A and B and records the order in key.json', async () => {
    const root = await labProject(ITEMS);
    const [item] = await reviewItems(root, makeSubject(true), 'ann');
    expect(item?.sides.map((s) => [s.side, s.url])).toEqual([
      ['A', '/lab/api/experiments/voices/media/one/A?person=ann'],
      ['B', '/lab/api/experiments/voices/media/one/B?person=ann'],
    ]);
    const key = (await readJson(root, 'lab/voices/key.json')) as Record<string, Record<string, string[]>>;
    expect([...(key.ann?.one ?? [])].sort()).toEqual(['a', 'b']);
  });

  it('refuses a blind list without a person', async () => {
    const root = await labProject(ITEMS);
    await expect(reviewItems(root, makeSubject(true))).rejects.toMatchObject({ code: 'lab.review.person', context: { status: 400 } });
  });
});

describe('sideFile', () => {
  it('maps a blind side to the file of the recorded variant', async () => {
    const root = await labProject(ITEMS);
    await reviewItems(root, makeSubject(true), 'ann');
    const key = (await readJson(root, 'lab/voices/key.json')) as Record<string, Record<string, string[]>>;
    expect(await sideFile(root, makeSubject(true), 'one', 'A', 'ann')).toBe(`lab/voices/items/one/${key.ann?.one?.[0]}.mp3`);
  });

  it('refuses a variant id as a blind side', async () => {
    const root = await labProject(ITEMS);
    await expect(sideFile(root, makeSubject(true), 'one', 'a', 'ann')).rejects.toMatchObject({ code: 'lab.review.side', context: { status: 404 } });
  });
});
