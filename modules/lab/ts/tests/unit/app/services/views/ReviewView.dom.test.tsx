import { afterEach, describe, expect, it } from 'vitest';
import { LabApp } from '../../../../../src/app/services/shell/LabApp.tsx';
import type { AnswersResponse, LoadedDetail, ReviewItem } from '../../../../../src/app/services/types.mts';
import { button, click, mount, text, unmountAll } from '../../../../support/app-dom.tsx';
import { type FakeLabApi, fakeLabApi, makeDetail } from '../../../../support/lab-api.mts';

const ask = { kind: 'pair' as const, question: 'Which voice is better?', blind: true };
const detail = makeDetail({ slug: 'voice', type: 'review', ask, variants: [{ id: 'warm', name: 'Warm' }, { id: 'current', name: 'Current' }] });
const media = (item: string, side: string) => `/lab/api/experiments/voice/media/${item}/${side}?person=ops`;
const items: ReviewItem[] = ['item1', 'item2'].map((id) => ({
  id,
  sides: ['A', 'B'].map((side) => ({ side, url: media(id, side), media: 'audio' as const })),
}));

afterEach(() => {
  unmountAll();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

const choiceAsk = { kind: 'choice' as const, question: 'Which voice would you ship?', blind: true };
const blindChoice = makeDetail({ ...detail.experiment, ask: choiceAsk });
const item1Answer = { item: 'item1', kind: 'pair' as const, value: 'a' as const, person: 'ops', at: '2026-11-24T10:00:00Z', files: {} };

async function open(answers?: AnswersResponse, voice: LoadedDetail = detail): Promise<{ host: HTMLElement; api: FakeLabApi }> {
  window.history.replaceState(null, '', '/lab/voice/');
  window.localStorage.setItem('lab.person', 'ops');
  const api = fakeLabApi({ details: { voice }, items, ...(answers ? { answers } : {}) });
  return { host: await mount(<LabApp api={api} />), api };
}

describe('ReviewView', () => {
  it('shows one item with its blind sides A and B as players', async () => {
    const { host } = await open();
    expect(text(host.querySelector('.lab-review-head')!)).toContain('Item 1 of 2');
    expect([...host.querySelectorAll('.lab-review-side h3')].map(text)).toEqual(['A', 'B']);
    expect(host.querySelector('.lab-review-side audio')!.getAttribute('src')).toBe(media('item1', 'A'));
  });

  it('posts a pair answer for the item and moves to the next item', async () => {
    const { host, api } = await open();
    await click(button(host, 'B is better'));
    await click(button(host, 'Next'));
    expect(api.calls.filter((c) => c.method === 'answer').map((c) => c.args[1])).toEqual([{ item: 'item1', kind: 'pair', value: 'b', person: 'ops' }]);
    expect(text(host.querySelector('.lab-review-head')!)).toContain('Item 2 of 2');
  });

  it('posts the side letter for a choice in a blind item', async () => {
    // The server maps the letter back to the variant id through key.json.
    const { host, api } = await open(undefined, blindChoice);
    await click(host.querySelector('input[type="radio"][value="B"]')!);
    await click(button(host, 'Next'));
    expect(api.calls.filter((c) => c.method === 'answer').map((c) => c.args[1])).toEqual([{ item: 'item1', kind: 'choice', value: 'B', person: 'ops' }]);
  });

  it('opens a reopened item first with the notice that a file changed', async () => {
    const { host } = await open({ kind: 'pair', blind: true, complete: false, mine: [item1Answer], results: null, reopened: ['item1'] });
    const head = text(host.querySelector('.lab-review-head')!);
    expect(head).toContain('Item 1 of 2');
    expect(head).toContain('You answered 0 of 2.');
    expect(text(host.querySelector('.lab-review')!)).toContain('Your answer was opened again: a file changed.');
  });

  it('shows no reopened notice on an item whose answer stands', async () => {
    const { host } = await open({ kind: 'pair', blind: true, complete: false, mine: [item1Answer], results: null, reopened: [] });
    expect(text(host.querySelector('.lab-review-head')!)).toContain('Item 2 of 2');
    expect(text(host.querySelector('.lab-review')!)).not.toContain('opened again');
  });

  it('hides the results of a blind question until they come', async () => {
    const { host } = await open();
    expect(text(host.querySelector('.lab-review-results')!)).toContain('Shown after the last answer, or after lw lab unblind.');
  });

  it('shows the win rates with their intervals and the Newcombe difference', async () => {
    const results = {
      perVariant: { warm: { winRate: 0.64, low: 0.52, high: 0.74, count: 60 }, current: { winRate: 0.36, low: 0.26, high: 0.48, count: 60 } },
      pairs: [{ a: 'current', b: 'warm', value: 0.28, low: 0.1, high: 0.44 }],
      people: 3,
    };
    const { host } = await open({ kind: 'pair', blind: true, complete: true, mine: [], results, reopened: [] });
    const section = host.querySelector('.lab-review-results')!;
    expect([...section.querySelectorAll('tbody tr')].map(text)).toEqual(['warm0.640.52 to 0.7460', 'current0.360.26 to 0.4860']);
    expect(text(section)).toContain('warm against current: +0.28, interval 0.10 to 0.44 (Newcombe).');
  });
});
