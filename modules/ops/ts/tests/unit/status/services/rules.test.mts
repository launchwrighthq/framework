import { describe, expect, it } from 'vitest';
import { applyRules, keyMatches, opsStatusConfig, type StatusEvent } from '../../../../src/status/index.mts';

const rulesOf = (rules: unknown[]) => opsStatusConfig.parse({ chatId: '1', botToken: { secret: 'T' }, rules }).rules;

const mail = (from: string, subject: string): StatusEvent => ({
  source: 'mail',
  key: 'mail.alert',
  severity: 'info',
  state: 'firing',
  title: subject,
  mail: { from, subject, messageId: '<m1@example.com>' },
});

const probe: StatusEvent = { source: 'probe', key: 'probe.openai/main.quota', severity: 'critical', state: 'firing', title: 'openai quota', labels: { env: 'production' } };

describe('applyRules', () => {
  it('applies the first matching rule only', () => {
    const rules = rulesOf([
      { source: 'probe', key: 'probe.openai/*', severity: 'info' },
      { source: 'probe', drop: true },
    ]);
    expect(applyRules(rules, probe)).toEqual({ event: { ...probe, severity: 'info' }, dropped: false, rule: 0 });
  });

  it('gives warning to a mail that no rule matches', () => {
    const out = applyRules(rulesOf([{ source: 'probe', drop: true }]), mail('a@example.com', 'hello'));
    expect(out.event.severity).toBe('warning');
    expect(out.rule).toBeUndefined();
  });

  it('matches mail subject and sender patterns', () => {
    const rules = rulesOf([
      { source: 'mail', subject: /\[FIRING:\d+\].*critical/i, severity: 'critical' },
      { source: 'mail', from: '@noreply\\.github\\.com$', drop: true },
    ]);
    expect(applyRules(rules, mail('am@example.com', '[FIRING:2] disk CRITICAL')).event.severity).toBe('critical');
    expect(applyRules(rules, mail('x@noreply.github.com', 'build failed')).dropped).toBe(true);
  });

  it('matches a label by exact value or pattern and adds labels', () => {
    const rules = rulesOf([
      { labels: { env: 'staging' }, drop: true },
      { labels: { env: /^prod/ }, addLabels: { team: 'ops' } },
    ]);
    expect(applyRules(rules, probe)).toEqual({ event: { ...probe, labels: { env: 'production', team: 'ops' } }, dropped: false, rule: 1 });
  });

  it('never matches a mail pattern on an event without mail', () => {
    expect(applyRules(rulesOf([{ subject: 'openai', drop: true }]), probe).rule).toBeUndefined();
  });
});

describe('keyMatches', () => {
  it('reads star as any text and keeps dots literal', () => {
    expect(keyMatches('probe.vast/*', 'probe.vast/main.balance')).toBe(true);
    expect(keyMatches('probe.vast/*', 'probe.vastx/main')).toBe(false);
    expect(keyMatches('uptime.api-prod', 'uptimeXapi-prod')).toBe(false);
  });
});
