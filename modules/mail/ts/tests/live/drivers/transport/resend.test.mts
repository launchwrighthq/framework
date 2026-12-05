// Live check for the `resend` transport: one localised email to the test inbox, then one bounce
// through Resend's test address `bounced@resend.dev`. Resend cannot reach a webhook route on the
// test host, so the test reads each event through `GET /emails/:id`. The bounce event then goes
// through `mail.inbound.verify('resend', ...)` in the Resend webhook shape, signed with a test
// secret of this run.
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '@launchwrighthq/kernel';
import { live, liveEnv } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
import { MAIL, mailProvider } from '../../../../src/index.mts';

const MODULE = join(import.meta.dirname, '..', '..', '..', '..', '..');
const ROOT = join(MODULE, '..', '..');
const TEMPLATES = join(MODULE, 'tests', 'fixtures', 'templates');
const API = 'https://api.resend.com';
const BOUNCE = 'bounced@resend.dev';
const DAY = new Date().toISOString().slice(0, 10);

type Json = Record<string, any>;

async function resend(key: string, path: string): Promise<Json> {
  const res = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${key}` } });
  expect(res.status, `GET ${path}`).toBe(200);
  return (await res.json()) as Json;
}

/** Reads the email until its `last_event` is one of `final`, for up to 3 minutes. */
async function lastEvent(key: string, id: string, final: string[]): Promise<Json> {
  for (let i = 0; i < 36; i++) {
    const email = await resend(key, `/emails/${id}`);
    if (final.includes(String(email.last_event))) return email;
    await new Promise((r) => setTimeout(r, 5_000));
  }
  throw new Error(`Resend email ${id} has no event in ${final.join(', ')} after 3 minutes`);
}

live('resend')('resend transport', () => {
  it('delivers one localised email and normalises one bounce', { timeout: 480_000 }, async () => {
    const { RESEND_API_KEY: key, MAIL_LIVE_INBOX: inbox } = liveEnv(['RESEND_API_KEY', 'MAIL_LIVE_INBOX']);
    const domains = ((await resend(key, '/domains')).data ?? []) as Json[];
    const domain = domains.find((d) => d.status === 'verified' && d.capabilities?.sending === 'enabled')?.name as string | undefined;
    expect(domain, 'a verified Resend domain that sends').toBeDefined();
    const secret = `whsec_${randomBytes(24).toString('base64')}`;
    const app = createApp({
      providers: [mailProvider],
      config: {
        mail: {
          default: 'resend',
          from: `Launchwright <launchwright-live@${domain}>`,
          drivers: { resend: { apiKey: key } },
          templates: { dir: TEMPLATES, overrides: false },
          inbound: { resend: { secret } },
        },
      },
      env: 'local',
    });
    await app.boot();
    const mail = app.get(MAIL);
    const vars = { name: 'Launchwright', count: 2, url: 'https://github.com/launchwrighthq/framework' };

    const sent = await mail.send({ template: 'welcome', locale: 'de', vars, to: inbox, idempotencyKey: `lw-live-resend-${DAY}` });
    const delivered = await lastEvent(key, sent.messageId, ['delivered', 'bounced', 'complained']);
    expect(delivered.subject).toBe('Willkommen, Launchwright');
    expect(delivered.last_event).toBe('delivered');

    const bounce = await mail.send({ template: 'welcome', locale: 'de', vars, to: BOUNCE, idempotencyKey: `lw-live-resend-bounce-${DAY}` });
    const bounced = await lastEvent(key, bounce.messageId, ['bounced', 'delivered']);
    expect(bounced.last_event).toBe('bounced');
    const body = JSON.stringify({
      type: 'email.bounced',
      created_at: new Date().toISOString(),
      data: { created_at: bounced.created_at, email_id: bounced.id, from: bounced.from, to: bounced.to, subject: bounced.subject },
    });
    const svixId = `msg_lw_live_${DAY}`;
    const t = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64')).update(`${svixId}.${t}.${body}`).digest('base64');
    const events = await mail.inbound.verify('resend', new TextEncoder().encode(body), { 'svix-id': svixId, 'svix-timestamp': t, 'svix-signature': `v1,${signature}` });
    expect(events).toEqual([expect.objectContaining({ type: 'bounced', messageId: bounce.messageId, driver: 'resend', recipient: BOUNCE })]);

    mkdirSync(join(ROOT, '.lw', 'live-evidence'), { recursive: true });
    const evidence = {
      provider: 'resend',
      at: new Date().toISOString(),
      domain,
      delivered: { messageId: sent.messageId, to: inbox, subject: delivered.subject, lastEvent: delivered.last_event, createdAt: delivered.created_at },
      bounce: { messageId: bounce.messageId, to: BOUNCE, lastEvent: bounced.last_event, normalised: events.map((e) => ({ type: e.type, messageId: e.messageId, recipient: e.recipient, driver: e.driver })) },
    };
    writeFileSync(join(ROOT, '.lw', 'live-evidence', 'resend.json'), `${JSON.stringify(evidence, null, 2)}\n`);
  });
});
