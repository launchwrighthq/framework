import { describe, expect, it } from 'vitest';
import { cutMessage, FOLD_AFTER, foldMessage, formatEvent, planChat, resolvedReply, type StatusEvent, TELEGRAM_TEXT_LIMIT } from '../../../../src/status/index.mts';

const event = (over: Partial<StatusEvent> = {}): StatusEvent => ({ source: 'uptime', key: 'uptime.api', severity: 'critical', state: 'firing', title: 'api is down', ...over });

const uptimeDown = event({
  key: 'uptime.api-prod',
  title: 'api-prod is down',
  body: 'Worker: 502, expected 200\nStatus app: 502, expected 200',
  labels: { target: 'api-prod', service: 'api', env: 'production' },
  link: 'https://api.example.com/health',
});
const UPTIME_LINES = [
  '🔴 <b>CRITICAL</b>  #uptime',
  '<b>api-prod is down</b>',
  '',
  'Worker: 502, expected 200',
  'Status app: 502, expected 200',
  '',
  'env: production',
  'service: api',
  '<a href="https://api.example.com/health">api.example.com/health</a>',
  'Mute key: <code>uptime.api-prod</code>',
];
const SPAN = { since: new Date('2026-12-15T14:41:00Z'), at: new Date('2026-12-15T14:47:30Z') };

describe('formatEvent', () => {
  it('lays out an uptime alert in sections: head and bold title, facts, then labels, named link and mute key', () => {
    expect(formatEvent(uptimeDown).split('\n')).toEqual(UPTIME_LINES);
  });

  it('gives each severity its emoji and each source its hashtag', () => {
    const head = (over: Partial<StatusEvent>): string => formatEvent(event(over)).split('\n')[0] ?? '';
    expect(head({ severity: 'warning', source: 'probe' })).toBe('🟠 <b>WARNING</b>  #billing');
    expect(head({ severity: 'info', source: 'alertmanager' })).toBe('🔵 <b>INFO</b>  #alerts');
    expect(head({ source: 'mail' })).toBe('🔴 <b>CRITICAL</b>  #mail');
    expect(head({ source: 'app' })).toBe('🔴 <b>CRITICAL</b>  #app');
    expect(head({ source: 'billing-v2' })).toBe('🔴 <b>CRITICAL</b>  #billing_v2');
    expect(head({ state: 'resolved' })).toBe('✅ <b>RESOLVED</b>  #uptime');
  });

  it('gives one line per label and leaves out the labels that the head or the title shows', () => {
    const labels = { alertname: 'HighErrorLogRate', alertgroup: 'logs', severity: 'critical', target: 'api', service: 'api', env: 'production' };
    const footer = (over: Partial<StatusEvent>): string | undefined => formatEvent(event(over)).split('\n\n').at(-1);
    expect(footer({ source: 'alertmanager', labels })).toBe('env: production\nservice: api\nMute key: <code>uptime.api</code>');
    expect(footer({ source: 'probe', labels: { probe: 'vast/gpu' } })).toBe('Mute key: <code>uptime.api</code>');
  });

  it('shows eight label lines at most and counts the rest', () => {
    const labels = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${String(i).padStart(2, '0')}`, `v${i}`]));
    const footer = formatEvent(event({ labels })).split('\n\n').at(-1)?.split('\n');
    expect(footer).toEqual([...Array.from({ length: 8 }, (_, i) => `k0${i}: v${i}`), 'and 3 more labels', 'Mute key: <code>uptime.api</code>']);
  });

  it('names an Alertmanager link and never shows a bare URL', () => {
    const link = (url: string): string | undefined => formatEvent(event({ source: 'alertmanager', link: url })).split('\n').find((l) => l.startsWith('<a '));
    expect(link('https://mon.example.com/vmalert/alert?group_id=7&alert_id=42')).toBe('<a href="https://mon.example.com/vmalert/alert?group_id=7&amp;alert_id=42">Open in vmalert</a>');
    expect(link('https://logs.example.com/select/vmui/?query=error')).toBe('<a href="https://logs.example.com/select/vmui/?query=error">Open the log query</a>');
    expect(link('https://prom.example.com/graph?g0.expr=up')).toBe('<a href="https://prom.example.com/graph?g0.expr=up">Open the alert rule</a>');
    expect(formatEvent(event({ source: 'app', link: 'https://grafana.example.com/d/1' }))).toContain('>Open link</a>');
  });

  it('puts a mail body in an expandable quote under the sender', () => {
    const html = formatEvent(event({ source: 'mail', key: 'mail.vast.ai.payment-failed', severity: 'warning', title: 'Payment failed', body: 'Your card was declined.\nAdd credit.', labels: { from: 'billing@vast.ai', to: 'alerts@example.com' } }));
    expect(html.split('\n')).toEqual([
      '🟠 <b>WARNING</b>  #mail',
      '<b>Payment failed</b>',
      'From billing@vast.ai',
      '',
      '<blockquote expandable>Your card was declined.',
      'Add credit.</blockquote>',
      '',
      'Mute key: <code>mail.vast.ai.payment-failed</code>',
    ]);
  });

  it('escapes every value of the event', () => {
    const html = formatEvent(event({ key: 'k<1>', title: '<b>api</b> & co', body: '<script>', labels: { 'a&b': '"x"' }, link: 'https://x.example.com/?a=1&b=<2>' }));
    expect(html.split('\n')).toEqual([
      '🔴 <b>CRITICAL</b>  #uptime',
      '<b>&lt;b&gt;api&lt;/b&gt; &amp; co</b>',
      '',
      '&lt;script&gt;',
      '',
      'a&amp;b: &quot;x&quot;',
      '<a href="https://x.example.com/?a=1&amp;b=&lt;2&gt;">x.example.com</a>',
      'Mute key: <code>k&lt;1&gt;</code>',
    ]);
  });

  it('keeps the alert text in the resolved edit under a resolved head and adds the severity and when it resolved', () => {
    expect(formatEvent(uptimeDown, SPAN).split('\n')).toEqual([
      '✅ <b>RESOLVED</b>  #uptime',
      ...UPTIME_LINES.slice(1),
      '',
      '<i>Was critical, resolved 14:47 UTC after 6 min.</i>',
    ]);
  });

  it('cuts a long body inside the limit and keeps the mute key', () => {
    const body = Array.from({ length: 200 }, (_, i) => `line ${i} ${'&'.repeat(40)}`).join('\n');
    const lines = formatEvent(event({ body })).split('\n');
    expect(lines.join('\n').length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(lines.at(-3)).toMatch(/^\.\.\. \d+ more lines$/);
    expect(lines.slice(-2)).toEqual(['', 'Mute key: <code>uptime.api</code>']);
  });

  it('closes the quote of a long mail body that it cuts', () => {
    const html = formatEvent(event({ source: 'mail', body: Array.from({ length: 300 }, () => '<'.repeat(60)).join('\n') }));
    expect(html.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(html).toMatch(/\n\.\.\. \d+ more lines<\/blockquote>\n\nMute key: <code>uptime\.api<\/code>$/);
  });
});

describe('resolvedReply', () => {
  it('gives the recovery title and how long the fault lasted', () => {
    expect(resolvedReply(event({ state: 'resolved', title: 'api-prod is up' }), SPAN).split('\n')).toEqual([
      '✅ <b>RESOLVED</b>  #uptime',
      '<b>api-prod is up</b>',
      '',
      'Down for 6 min, 14:41 to 14:47 UTC.',
    ]);
  });

  it('names the dates of a fault that crosses a UTC day', () => {
    const span = { since: new Date('2026-12-14T23:50:00Z'), at: new Date('2026-12-15T02:05:00Z') };
    expect(resolvedReply(event({ state: 'resolved' }), span)).toContain('Down for 2 h 15 min, 2026-12-14 23:50 to 2026-12-15 02:05 UTC.');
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

describe('foldMessage', () => {
  it('opens with the count under the worst emoji and groups the events by severity, one hashtag and title line each', () => {
    const html = foldMessage([event({ source: 'probe', severity: 'warning', title: 'fal: balance <low>' }), event({ title: 'worker-eu is down' })]);
    expect(html.split('\n')).toEqual(['🔴 <b>2 more events</b>', '', '<b>CRITICAL</b>', '#uptime worker-eu is down', '', '<b>WARNING</b>', '#billing fal: balance &lt;low&gt;']);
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

  it('sends the text of an item that carries one', () => {
    expect(planChat([{ event: event(), html: 'reply' }]).map((m) => m.html)).toEqual(['reply']);
  });
});
