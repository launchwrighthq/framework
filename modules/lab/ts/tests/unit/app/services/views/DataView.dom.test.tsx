import { afterEach, describe, expect, it } from 'vitest';
import { LabApp } from '../../../../../src/app/services/shell/LabApp.tsx';
import type { RunDetail } from '../../../../../src/app/services/types.mts';
import { click, mount, text, unmountAll } from '../../../../support/app-dom.tsx';
import { fakeLabApi, makeDetail } from '../../../../support/lab-api.mts';

const RUN_ID = '20261122-1012-9c1d2e4f';
const run: RunDetail = {
  run: {
    id: RUN_ID,
    commit: '9c1d2e4f',
    startedAt: '2026-11-22T10:12:00Z',
    finishedAt: '2026-11-22T10:13:00Z',
    variants: ['current', 'recency'],
    inputs: { 'input/feed.json': '9f2c'.padEnd(62, '0') + '41' },
    flags: {},
    result: { variants: { current: { distinctTopics: 6, medianAgeDays: 41 }, recency: { distinctTopics: 11, medianAgeDays: 3 } }, totalUsd: 0 },
  },
  rows: {
    current: [
      { rank: 1, item: 'Item 4102', age: 64 },
      { rank: 2, item: 'Item 3977', age: 70 },
    ],
    recency: [
      { rank: 1, item: 'Item 4410', age: 1 },
      { rank: 2, item: 'Item 4402', age: 2 },
    ],
  },
};

const detail = makeDetail(
  { slug: 'feed', type: 'data', variants: [{ id: 'current', name: 'Today' }, { id: 'recency', name: 'Recency' }] },
  { runs: [{ id: RUN_ID, finished: true, startedAt: '2026-11-22T10:12:00Z', totalUsd: 0 }] },
);
detail.meta!.charts = [{ kind: 'bar', x: 'variant', y: 'distinctTopics' }];

afterEach(() => {
  unmountAll();
  window.history.replaceState(null, '', '/');
});

async function open(): Promise<HTMLElement> {
  window.history.replaceState(null, '', '/lab/feed/');
  return mount(<LabApp api={fakeLabApi({ details: { feed: detail }, runs: { [RUN_ID]: run } })} />);
}

describe('DataView', () => {
  it('shows the shared metric table, one column per variant from the newest run', async () => {
    const host = await open();
    const table = host.querySelector('.lab-view .lab-metric-table')!;
    expect([...table.querySelectorAll('thead th')].map(text)).toEqual(['Metric', 'current', 'recency']);
    expect([...table.querySelectorAll('tbody tr')].map(text)).toEqual(['Distinct topics611', 'Median age days413']);
  });

  it('draws the bar chart that meta.json names', async () => {
    const host = await open();
    const chart = host.querySelector('svg[aria-label="distinctTopics"]')!;
    expect(chart.querySelectorAll('rect')).toHaveLength(2);
  });

  it('shows the rows of each variant side by side and sorts by a column head', async () => {
    const host = await open();
    const tables = [...host.querySelectorAll('.lab-row-table')];
    expect(tables.map((t) => text(t.querySelector('h3')!))).toEqual(['current', 'recency']);
    const age = [...tables[0]!.querySelectorAll('button')].find((b) => b.textContent === 'age')!;
    await click(age);
    await click(age);
    expect([...tables[0]!.querySelectorAll('tbody tr')].map((r) => text(r.querySelector('td:nth-child(2)')!))).toEqual(['Item 3977', 'Item 4102']);
  });
});
