import { afterEach, describe, expect, it } from 'vitest';
import { LabApp } from '../../../../../src/app/services/shell/LabApp.tsx';
import type { AnswersResponse, RunDetail } from '../../../../../src/app/services/types.mts';
import { button, click, mount, text, unmountAll } from '../../../../support/app-dom.tsx';
import { type FakeLabApi, fakeLabApi, makeDetail } from '../../../../support/lab-api.mts';

const RUN_ID = '20261124-1530-abc12345';
const run: RunDetail = {
  run: {
    id: RUN_ID,
    commit: 'abc12345',
    startedAt: '2026-11-24T15:30:00Z',
    finishedAt: '2026-11-24T15:40:00Z',
    variants: ['current', 'a'],
    inputs: {},
    flags: { maxUsd: 1 },
    result: {
      variants: { current: { score: 0.82, usdPerCall: 0.0021 }, a: { score: 0.79, usdPerCall: 0.0006 } },
      totalUsd: 0.42,
      baseline: { runId: '20261120-0910-9c1d2e4f', regressed: [{ case: 'refund-07', variant: 'a' }] },
    },
  },
  cases: [
    { id: 'login-01', input: 'I cannot log in.', outputs: { current: { output: 'Reset it.', score: 1, passed: true }, a: { output: 'Reset it.', score: 1, passed: true } } },
    {
      id: 'refund-07',
      input: 'I want my money back.',
      outputs: {
        current: { output: 'Yes, within 14 days.', score: 0.9, passed: true, why: 'Names the 14-day window.', latencyMs: 2410, usd: 0.0021 },
        a: { output: 'Contact billing.', score: 0.4, passed: false, why: 'Sends the user away.', latencyMs: 980, usd: 0.0006 },
      },
    },
  ],
};

const ask = { kind: 'choice' as const, question: 'Which reply is right?' };
const detail = makeDetail(
  { slug: 'reply', type: 'model', ask, variants: [{ id: 'current', name: 'support-default' }, { id: 'a', name: 'support-small' }] },
  { runs: [{ id: RUN_ID, finished: true, startedAt: '2026-11-24T15:30:00Z', totalUsd: 0.42 }] },
);
detail.meta!.scorer = 'judge';

afterEach(() => {
  unmountAll();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

async function open(answers?: AnswersResponse): Promise<{ host: HTMLElement; api: FakeLabApi }> {
  window.history.replaceState(null, '', '/lab/reply/');
  window.localStorage.setItem('lab.person', 'ops');
  const api = fakeLabApi({ details: { reply: detail }, runs: { [RUN_ID]: run }, ...(answers ? { answers } : {}) });
  return { host: await mount(<LabApp api={api} />), api };
}

describe('ModelView', () => {
  it('shows the summary in the shared metric table, one row per variant with the score and the price per call', async () => {
    const { host } = await open();
    const table = host.querySelector('.lab-view .lab-metric-table')!;
    expect([...table.querySelectorAll('thead th')].map(text)).toEqual(['Variant', 'Score', 'Usd per call']);
    expect([...table.querySelectorAll('tbody tr')].map(text)).toEqual(['current: support-default0.82$0.0021', 'a: support-small0.79$0.0006']);
  });

  it('adds how many people chose each variant as the last summary column', async () => {
    const results = { perVariant: { current: { count: 5 }, a: { count: 6 } }, people: 11 };
    const { host } = await open({ kind: 'choice', blind: false, complete: false, mine: [], results, reopened: [] });
    const table = host.querySelector('.lab-view .lab-metric-table')!;
    expect([...table.querySelectorAll('thead th')].map(text)).toEqual(['Variant', 'Score', 'Usd per call', 'People chose']);
    expect([...table.querySelectorAll('tbody tr')].map(text)).toEqual(['current: support-default0.82$0.00215', 'a: support-small0.79$0.00066']);
  });

  it('opens the failed cases with the outputs side by side and the judge reason', async () => {
    const { host } = await open();
    await click(button(host.querySelector('[aria-label="Cases"]')!, 'Failed in a variant'));
    expect([...host.querySelectorAll('.lab-case-list button')].map(text)).toEqual(['refund-07']);
    const outputs = [...host.querySelectorAll('.lab-output')].map(text);
    expect(outputs[0]).toContain('Names the 14-day window.');
    expect(outputs[1]).toContain('0.4 fail');
    expect(outputs[1]).toContain('980 ms');
  });

  it('names each case that passed in the baseline and fails now', async () => {
    const { host } = await open();
    expect(text(host.querySelector('[role="alert"]')!)).toBe('Baseline 20261120-0910-9c1d2e4f: 1 cases passed before and fail now: refund-07 (a).');
  });

  it('asks the answer panel about the open case', async () => {
    const { host, api } = await open();
    await click(button(host.querySelector('.lab-case-list')!, 'refund-07'));
    const panel = host.querySelector('aside[aria-label="Answer"]')!;
    expect(text(panel)).toContain('Case refund-07: Which reply is right?');
    await click(panel.querySelector('input[type="radio"][value="current"]')!);
    await click(button(panel, 'Send'));
    expect(api.calls.filter((c) => c.method === 'answer').map((c) => c.args[1])).toEqual([{ item: 'refund-07', kind: 'choice', value: 'current', person: 'ops' }]);
  });
});
