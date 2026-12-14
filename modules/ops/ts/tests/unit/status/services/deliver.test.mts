import { describe, expect, it } from 'vitest';
import { cutMessage, FOLD_AFTER, formatEvent, planChat, type StatusEvent, TELEGRAM_TEXT_LIMIT } from '../../../../src/status/index.mts';

const event = (over: Partial<StatusEvent> = {}): StatusEvent => ({ source: 'uptime', key: 'uptime.api', severity: 'critical', state: 'firing', title: 'api is down', ...over });

describe('formatEvent', () => {
  it('starts with the mark and escapes every value', () => {
    const html = formatEvent(event({ title: '<b>api</b> & co', body: 'status 503\n<script>', labels: { service: 'api', env: 'prod' }, link: 'https://x.example.com/?a=1&b=2' }));
    expect(html.split('\n')).toEqual([
      '<b>CRITICAL</b> uptime: &lt;b&gt;api&lt;/b&gt; &amp; co',
      'status 503',
      '&lt;script&gt;',
      '<i>env=prod</i>',
      '<i>service=api</i>',
      'https://x.example.com/?a=1&amp;b=2',
    ]);
  });

  it('marks a resolved event with RESOLVED', () => {
    expect(formatEvent(event({ state: 'resolved', severity: 'info', title: 'api is up' }))).toBe('<b>RESOLVED</b> uptime: api is up');
  });

  it('cuts a long body at a line end under the limit', () => {
    const body = Array.from({ length: 200 }, (_, i) => `line ${i} ${'&'.repeat(40)}`).join('\n');
    const html = formatEvent(event({ body }));
    expect(html.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(html.split('\n').at(-1)).toMatch(/^\.\.\. \d+ more lines$/);
  });
});

describe('cutMessage', () => {
  it('keeps a text within the limit as it is', () => {
    expect(cutMessage('a\nb', 3)).toBe('a\nb');
  });

  it('names the count of the lines it cut', () => {
    // Six lines of 4 characters are 29 characters; two lines and the count line are 26.
    expect(cutMessage(['aaaa', 'bbbb', 'cccc', 'dddd', 'eeee', 'ffff'].join('\n'), 26)).toBe('aaaa\nbbbb\n... 4 more lines');
  });
});

describe('planChat', () => {
  it('sends ten events alone and folds the rest into one message', () => {
    const items = Array.from({ length: 25 }, (_, i) => ({ event: event({ key: `k${i}`, title: `t${i}`, body: '<'.repeat(500 * 8) }) }));
    const plan = planChat(items);
    expect(plan).toHaveLength(FOLD_AFTER + 1);
    expect(plan.filter((m) => m.folded).map((m) => m.items.length)).toEqual([items.length - FOLD_AFTER]);
    for (const m of plan) expect(m.html.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
  });

  it('sends ten events or fewer alone', () => {
    expect(planChat(Array.from({ length: FOLD_AFTER }, () => ({ event: event() }))).every((m) => !m.folded)).toBe(true);
  });
});
