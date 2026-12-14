import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { alertKey, alertmanagerBodySchema, alertmanagerEvents, alertSeverity } from '../../../../src/status/index.mts';

const fixture = (name: string) =>
  alertmanagerBodySchema.parse(JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', '..', 'fixtures', 'alertmanager', `${name}.json`), 'utf8')));

describe('alertmanagerEvents', () => {
  it('maps a firing alert to an event with its key, severity, title, body, labels and link', () => {
    const { events, watchdogs } = alertmanagerEvents(fixture('high-error-rate-firing'));
    expect(watchdogs).toBe(0);
    expect(events).toEqual([
      {
        source: 'alertmanager',
        key: 'alertmanager.HighErrorRate{env=production,service=api,severity=critical}',
        severity: 'critical',
        state: 'firing',
        title: 'api error rate above 5%',
        body: '7.2% of requests to api failed in the last 5 minutes.',
        labels: { alertname: 'HighErrorRate', env: 'production', service: 'api', severity: 'critical' },
        link: 'http://vmalert:8880/vmalert/alert?group_id=1&alert_id=2',
      },
    ]);
  });

  it('gives a resolved alert the key of its firing alert', () => {
    const [firing] = alertmanagerEvents(fixture('high-error-rate-firing')).events;
    const [resolved] = alertmanagerEvents(fixture('high-error-rate-resolved')).events;
    expect([resolved?.key, resolved?.state]).toEqual([firing?.key, 'resolved']);
  });

  it('counts a firing Watchdog alert and makes no event of it', () => {
    expect(alertmanagerEvents(fixture('watchdog'))).toEqual({ events: [], watchdogs: 1 });
  });
});

describe('alertSeverity', () => {
  it.each([
    ['critical', 'critical'],
    ['warning', 'warning'],
    ['page', 'info'],
    [undefined, 'info'],
  ])('reads severity label %s as %s', (label, severity) => {
    expect(alertSeverity(label === undefined ? {} : { severity: label })).toBe(severity);
  });
});

describe('alertKey', () => {
  it('keeps the alert name and a label hash when the labels are too long for a key', () => {
    const key = alertKey({ alertname: 'LogErrors', query: 'x'.repeat(400) });
    expect(key).toMatch(/^alertmanager\.LogErrors\{[0-9a-f]{16}\}$/);
  });
});
