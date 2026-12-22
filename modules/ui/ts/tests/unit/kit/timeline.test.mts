import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/timeline.tsx';
import { byId, one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/timeline.tsx';

describe.each(serverKits(solidCases, reactCases))('Timeline (%s kit)', (_kit, render) => {
  it('puts the events of one day in a list that the day names', () => {
    const doc = render('days');
    const lists = Array.from(doc.querySelectorAll('ol'));
    const names = lists.map((list) => byId(doc, list.getAttribute('aria-labelledby')).textContent);
    expect(names).toEqual(['Today, 22 Dec', '20 Dec 2026']);
    expect(lists.map((list) => list.children.length)).toEqual([2, 1]);
    expect(one(doc, 'section').getAttribute('aria-label')).toBe('History');
    expect(one(doc, 'time').textContent).toBe('09:30');
  });

  it('gives the exact time in the tooltip of each time', () => {
    const doc = render('days');
    expect(byId(doc, one(doc, 'time').getAttribute('aria-describedby')).textContent).toBe('22 Dec 2026, 09:30:15 UTC');
  });

  it('marks the focused row, and shows its badge and aside', () => {
    const doc = render('flat');
    const row = one(doc, '[aria-current="true"]');
    expect(doc.querySelectorAll('[aria-current]')).toHaveLength(1);
    expect(row.querySelector('.lw-timeline__badge')?.textContent).toBe('Retry 2');
    expect(row.querySelector('.lw-timeline__aside')?.textContent).toBe('1.2 s');
  });
});
