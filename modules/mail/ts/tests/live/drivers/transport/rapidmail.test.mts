// Live check for the `rapidmail` transport: one localised email to the test inbox. rapidmail.work
// cannot reach a webhook route on the test host, so the test reads the status and the events of
// the email through `GET /v1/emails/:id`. rapidmail.work has no test bounce address, so this file
// sends no bounce.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '@launchwrighthq/kernel';
import { live, liveEnv } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
import { MAIL, mailProvider, RAPIDMAIL_API } from '../../../../src/index.mts';

const MODULE = join(import.meta.dirname, '..', '..', '..', '..', '..');
const ROOT = join(MODULE, '..', '..');
const TEMPLATES = join(MODULE, 'tests', 'fixtures', 'templates');
const DAY = new Date().toISOString().slice(0, 10);

type Json = Record<string, any>;

live('rapidmail')('rapidmail transport', () => {
  it('delivers one localised email', { timeout: 300_000 }, async () => {
    const env = liveEnv(['RAPIDMAIL_API_KEY', 'RAPIDMAIL_FROM', 'MAIL_LIVE_INBOX'], ['RAPIDMAIL_API_URL']);
    const endpoint = env.RAPIDMAIL_API_URL ?? RAPIDMAIL_API;
    const from = env.RAPIDMAIL_FROM;
    const inbox = env.MAIL_LIVE_INBOX;
    const app = createApp({
      providers: [mailProvider],
      config: { mail: { default: 'rapidmail', from, drivers: { rapidmail: { apiKey: env.RAPIDMAIL_API_KEY, endpoint } }, templates: { dir: TEMPLATES, overrides: false } } },
      env: 'local',
    });
    await app.boot();
    const vars = { name: 'Launchwright', count: 2, url: 'https://github.com/launchwrighthq/framework' };
    const sent = await app.get(MAIL).send({ template: 'welcome', locale: 'de', vars, to: inbox, idempotencyKey: `lw-live-rapidmail-${DAY}` });

    let email: Json = {};
    for (let i = 0; i < 36; i++) {
      const res = await fetch(`${endpoint}/v1/emails/${sent.messageId}`, { headers: { authorization: `Bearer ${env.RAPIDMAIL_API_KEY}` } });
      expect(res.status, 'GET /v1/emails/:id').toBe(200);
      email = (await res.json()) as Json;
      if (['delivered', 'bounced', 'complained', 'failed', 'suppressed'].includes(String(email.status))) break;
      await new Promise((r) => setTimeout(r, 5_000));
    }
    expect(email.subject).toBe('Willkommen, Launchwright');
    expect(email.status).toBe('delivered');

    mkdirSync(join(ROOT, '.lw', 'live-evidence'), { recursive: true });
    const evidence = {
      provider: 'rapidmail',
      at: new Date().toISOString(),
      fromDomain: email.fromDomain,
      delivered: { messageId: sent.messageId, to: inbox, subject: email.subject, status: email.status, events: ((email.events ?? []) as Json[]).map((e) => ({ type: e.type, at: e.at })) },
    };
    writeFileSync(join(ROOT, '.lw', 'live-evidence', 'rapidmail.json'), `${JSON.stringify(evidence, null, 2)}\n`);
  });
});
