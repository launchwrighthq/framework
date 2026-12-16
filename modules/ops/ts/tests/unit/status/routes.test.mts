import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { App } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { OPS_STATUS_EVENTS } from '../../../src/status/index.mts';
import { ALERTMANAGER_PATH, MAIL_PATH, type MailPost, UPTIME_PATH } from '../../../src/status/services/wire.mts';
import { alertmanagerPost, inboundApp, signedPost } from '../../support/inbound.mts';
import { HOME } from '../../support/router.mts';

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

const fixture = (name: string): unknown => JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'alertmanager', `${name}.json`), 'utf8'));

function makeMail(overrides: Partial<MailPost> = {}): MailPost {
  return {
    from: 'alertmanager@example.com',
    to: 'alerts@alerts.example.com',
    subject: '[FIRING:1] DiskFull api-1 critical',
    text: 'Disk /var is 97% full on api-1.',
    date: '2026-12-13T11:59:00.000Z',
    messageId: '<disk-1@example.com>',
    ...overrides,
  };
}

const MAIL_RULES = { rules: [{ source: 'mail', subject: '\\[FIRING:\\d+\\].*critical', severity: 'critical' }] };

describe('POST /ops/status/mail', () => {
  it('routes a signed mail at the severity of the matching mail rule', async () => {
    const { hono, bot, clock } = await inboundApp(MAIL_RULES, apps);
    const res = await hono.request(MAIL_PATH, await signedPost(makeMail(), clock));
    expect(res.status).toBe(200);
    expect(bot.sends(HOME).map((c) => String(c.params.text).split('\n').slice(0, 2))).toEqual([['🔴 <b>CRITICAL</b>  #mail', '<b>[FIRING:1] DiskFull api-1 critical</b>']]);
  });

  it('refuses an unsigned mail with 401 and stores nothing', async () => {
    const { app, hono, bot } = await inboundApp(MAIL_RULES, apps);
    const res = await hono.request(MAIL_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(makeMail()) });
    expect(res.status).toBe(401);
    expect(bot.calls).toEqual([]);
    expect(await app.get(OPS_STATUS_EVENTS).idOfMail('<disk-1@example.com>')).toBeUndefined();
  });

  it('refuses a mail signed with another secret with 401', async () => {
    const { hono, bot, clock } = await inboundApp(MAIL_RULES, apps);
    const res = await hono.request(MAIL_PATH, await signedPost(makeMail(), clock, { secret: 'another-secret-0123456789abcdef' }));
    expect(res.status).toBe(401);
    expect(bot.calls).toEqual([]);
  });

  it('answers a second post of one delivery id without a second message', async () => {
    const { hono, bot, clock } = await inboundApp({}, apps);
    const post = await signedPost(makeMail(), clock, { delivery: 'delivery-1' });
    expect((await hono.request(MAIL_PATH, post)).status).toBe(200);
    expect(await (await hono.request(MAIL_PATH, post)).json()).toEqual({ duplicate: true });
    expect(bot.sends(HOME)).toHaveLength(1);
  });

  it('refuses a signed body that is not a mail post with 400', async () => {
    const { hono, clock } = await inboundApp({}, apps);
    expect((await hono.request(MAIL_PATH, await signedPost({ subject: 'no sender' }, clock))).status).toBe(400);
  });

  it('answers 503 when no chat takes the mail, so the Worker posts it to the chat itself', async () => {
    const { hono, bot, clock } = await inboundApp({}, apps);
    bot.failing.add(HOME);
    expect((await hono.request(MAIL_PATH, await signedPost(makeMail(), clock))).status).toBe(503);
  });
});

describe('POST /ops/status/alertmanager', () => {
  it('sends a firing alert once and edits it with a reply when it resolves', async () => {
    const { hono, bot } = await inboundApp({}, apps);
    expect((await hono.request(ALERTMANAGER_PATH, alertmanagerPost(fixture('high-error-rate-firing')))).status).toBe(200);
    expect((await hono.request(ALERTMANAGER_PATH, alertmanagerPost(fixture('high-error-rate-resolved')))).status).toBe(200);
    const [firing, reply] = bot.sends(HOME);
    const body = [
      '<b>api error rate above 5%</b>',
      '',
      '7.2% of requests to api failed in the last 5 minutes.',
      '',
      'env: production',
      'service: api',
      '<a href="http://vmalert:8880/vmalert/alert?group_id=1&amp;alert_id=2">Open in vmalert</a>',
      'Mute key: <code>alertmanager.HighErrorRate{env=production,service=api,severity=critical}</code>',
    ];
    expect(String(firing?.params.text).split('\n')).toEqual(['🔴 <b>CRITICAL</b>  #alerts', ...body]);
    expect(reply?.params.reply_parameters).toEqual({ message_id: firing?.messageId, allow_sending_without_reply: true });
    expect(String(reply?.params.text).split('\n').slice(0, 2)).toEqual(['✅ <b>RESOLVED</b>  #alerts', '<b>api error rate above 5%</b>']);
    const edits = bot.edits();
    expect(edits.map((c) => c.params.message_id)).toEqual([firing?.messageId]);
    expect(String(edits[0]?.params.text).split('\n').slice(0, -2)).toEqual(['✅ <b>RESOLVED</b>  #alerts', ...body]);
    expect(bot.sends(HOME)).toHaveLength(2);
  });

  it('refuses a wrong bearer token with 401 and sends nothing', async () => {
    const { hono, bot } = await inboundApp({}, apps);
    expect((await hono.request(ALERTMANAGER_PATH, alertmanagerPost(fixture('high-error-rate-firing'), 'wrong-token'))).status).toBe(401);
    expect((await hono.request(ALERTMANAGER_PATH, { method: 'POST', body: JSON.stringify(fixture('high-error-rate-firing')) })).status).toBe(401);
    expect(bot.calls).toEqual([]);
  });

  it('records a Watchdog alert and routes no event for it', async () => {
    const { hono, bot } = await inboundApp({}, apps);
    const res = await hono.request(ALERTMANAGER_PATH, alertmanagerPost(fixture('watchdog')));
    expect(await res.json()).toEqual({ routed: [], watchdogs: 1 });
    expect(bot.calls).toEqual([]);
  });

  it('answers 404 when opsStatus.alertmanager is not set', async () => {
    const { hono } = await inboundApp({ alertmanager: undefined }, apps);
    expect((await hono.request(ALERTMANAGER_PATH, alertmanagerPost(fixture('watchdog')))).status).toBe(404);
  });
});

describe('POST /ops/status/uptime', () => {
  it('takes a signed batch of passed results and sends nothing', async () => {
    const { hono, bot, clock } = await inboundApp({ uptime: { targets: [{ name: 'api', url: 'https://api.example.test/health' }] } }, apps);
    const batch = { at: clock.date().toISOString(), results: [{ name: 'api', url: 'https://api.example.test/health', ok: true, status: 200, ms: 40 }] };
    const res = await hono.request(UPTIME_PATH, await signedPost(batch, clock));
    expect(await res.json()).toEqual({ targets: ['api'], events: [] });
    expect(bot.calls).toEqual([]);
  });

  it('refuses an unsigned batch with 401', async () => {
    const { hono, clock } = await inboundApp({}, apps);
    const res = await hono.request(UPTIME_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ at: clock.date().toISOString(), results: [] }) });
    expect(res.status).toBe(401);
  });
});
