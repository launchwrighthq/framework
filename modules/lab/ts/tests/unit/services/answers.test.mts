import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { wilson } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { type AnswerSubject, answersView, readAnswers, writeAnswer } from '../../../src/services/answers.mts';
import { unblind } from '../../../src/services/blind.mts';
import { reviewItems } from '../../../src/services/review-items.mts';
import { labProject, readJson } from '../../support/lab-project.mts';

const ITEMS = {
  'lab/voices/items/one/a.txt': 'one by a',
  'lab/voices/items/one/b.txt': 'one by b',
  'lab/voices/items/two/a.txt': 'two by a',
  'lab/voices/items/two/b.txt': 'two by b',
};

function makeSubject(ask: Partial<NonNullable<AnswerSubject['ask']>> = {}): AnswerSubject {
  return { slug: 'voices', type: 'review', variants: [{ id: 'a' }, { id: 'b' }], ask: { kind: 'pair', ...ask } };
}

const pair = (person: string, item: string, value: 'a' | 'b' | 'tie') => ({ item, kind: 'pair', value, person });

describe('writeAnswer', () => {
  it('replaces the first answer of a person about an item', async () => {
    const root = await labProject(ITEMS);
    await writeAnswer(root, makeSubject(), pair('ann', 'one', 'a'));
    await writeAnswer(root, makeSubject(), pair('ann', 'one', 'b'));
    expect((await readAnswers(root, 'voices')).map((a) => a.value)).toEqual(['b']);
  });

  it('records the time and the sha256 of each judged file', async () => {
    const root = await labProject(ITEMS);
    const clock = fakeClock('2026-11-25T10:00:00Z');
    const record = await writeAnswer(root, makeSubject(), pair('ann', 'one', 'a'), clock);
    const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
    expect(record.at).toBe(clock.date().toISOString());
    expect(record.files).toEqual({ 'lab/voices/items/one/a.txt': sha(ITEMS['lab/voices/items/one/a.txt']), 'lab/voices/items/one/b.txt': sha(ITEMS['lab/voices/items/one/b.txt']) });
  });

  it('refuses an answer that breaks the schema with status 400', async () => {
    const root = await labProject(ITEMS);
    await expect(writeAnswer(root, makeSubject({ kind: 'rating' }), { item: 'one', kind: 'rating', value: 9, person: 'ann' })).rejects.toMatchObject({
      code: 'lab.answer.invalid',
      context: { status: 400 },
    });
  });

  it('refuses an answer about an item that does not exist', async () => {
    const root = await labProject(ITEMS);
    await expect(writeAnswer(root, makeSubject(), pair('ann', 'three', 'a'))).rejects.toMatchObject({ code: 'lab.answer.item' });
  });

  it('stores the variant id of the side that a blind review choice names', async () => {
    const root = await labProject(ITEMS);
    const subject = makeSubject({ kind: 'choice', blind: true });
    const [, second] = (await reviewItems(root, subject, 'ann'))[0]?.sides ?? [];
    const key = (await readJson(root, 'lab/voices/key.json')) as Record<string, Record<string, string[]>>;
    await writeAnswer(root, subject, { item: 'one', kind: 'choice', value: second?.side, person: 'ann' });
    expect((await readAnswers(root, 'voices')).map((a) => a.value)).toEqual([key.ann?.one?.[1]]);
  });

  it('refuses a variant id as the value of a blind review choice', async () => {
    const root = await labProject(ITEMS);
    const subject = makeSubject({ kind: 'choice', blind: true });
    await expect(writeAnswer(root, subject, { item: 'one', kind: 'choice', value: 'a', person: 'ann' })).rejects.toMatchObject({ code: 'lab.answer.side', context: { status: 400 } });
  });

  it('keeps the variant id of a review choice without blind', async () => {
    const root = await labProject(ITEMS);
    await writeAnswer(root, makeSubject({ kind: 'choice' }), { item: 'one', kind: 'choice', value: 'b', person: 'ann' });
    expect((await readAnswers(root, 'voices')).map((a) => a.value)).toEqual(['b']);
  });

  it('refuses a label that the question does not offer', async () => {
    const root = await labProject(ITEMS);
    const subject = makeSubject({ kind: 'label', labels: ['keep', 'cut'] });
    await expect(writeAnswer(root, subject, { item: 'one', kind: 'label', value: 'good', person: 'ann' })).rejects.toMatchObject({ code: 'lab.answer.label' });
  });
});

describe('answersView', () => {
  it('opens an answer again when a judged file changes', async () => {
    const root = await labProject(ITEMS);
    await writeAnswer(root, makeSubject(), pair('ann', 'one', 'a'));
    await writeFile(join(root, 'lab/voices/items/one/a.txt'), 'one by a, take two');
    expect((await answersView(root, makeSubject(), 'ann')).mine).toEqual([]);
  });

  it('lists the items whose answer of the person opened again', async () => {
    const root = await labProject(ITEMS);
    await writeAnswer(root, makeSubject(), pair('ann', 'one', 'a'));
    await writeAnswer(root, makeSubject(), pair('ann', 'two', 'b'));
    await writeAnswer(root, makeSubject(), pair('bob', 'two', 'a'));
    await writeFile(join(root, 'lab/voices/items/two/a.txt'), 'two by a, take two');
    expect((await answersView(root, makeSubject(), 'ann')).reopened).toEqual(['two']);
  });

  it('gives the side letter, not the variant id, of a blind review choice', async () => {
    const root = await labProject(ITEMS);
    const subject = makeSubject({ kind: 'choice', blind: true });
    await reviewItems(root, subject, 'ann');
    await writeAnswer(root, subject, { item: 'one', kind: 'choice', value: 'B', person: 'ann' });
    expect((await answersView(root, subject, 'ann')).mine.map((a) => a.value)).toEqual(['B']);
  });

  it('hides the results of a blind question before the last answer', async () => {
    const root = await labProject(ITEMS);
    const subject = makeSubject({ blind: true });
    await writeAnswer(root, subject, pair('ann', 'one', 'a'));
    const view = await answersView(root, subject, 'ann');
    expect(view).toMatchObject({ blind: true, complete: false, results: null });
    expect(view.mine.map((a) => a.item)).toEqual(['one']);
  });

  it('shows the blind results after the person answers every item', async () => {
    const root = await labProject(ITEMS);
    const subject = makeSubject({ blind: true });
    await writeAnswer(root, subject, pair('ann', 'one', 'a'));
    await writeAnswer(root, subject, pair('ann', 'two', 'tie'));
    expect(await answersView(root, subject, 'ann')).toMatchObject({ complete: true, results: { people: 1 } });
  });

  it('shows the blind results to everyone after unblind', async () => {
    const root = await labProject(ITEMS);
    const subject = makeSubject({ blind: true });
    await writeAnswer(root, subject, pair('ann', 'one', 'a'));
    await unblind(root, 'voices', fakeClock());
    expect((await answersView(root, subject, 'bob')).results).toMatchObject({ people: 1 });
  });

  it('gives the pair win rate with its Wilson interval', async () => {
    const root = await labProject(ITEMS);
    await writeAnswer(root, makeSubject(), pair('ann', 'one', 'a'));
    await writeAnswer(root, makeSubject(), pair('bob', 'one', 'a'));
    await writeAnswer(root, makeSubject(), pair('cat', 'two', 'b'));
    const { results } = await answersView(root, makeSubject(), 'ann');
    // Item order is the variant order without blind, so a is A: a won 2 of 3 games.
    expect(results?.perVariant.a).toEqual({ count: 3, winRate: 2 / 3, ...wilson(2, 3) });
    expect(results?.perVariant.b).toEqual({ count: 3, winRate: 1 / 3, ...wilson(1, 3) });
  });
});
