// The console endpoints of `mail` (`mailConsole`), through the test console.
import { bootConsoleTest, type ConsoleTest, json, T1, T2 } from '@launchwrighthq/console/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { mailConsole, type OutboxRowView } from '../../../src/console/index.mts';
import { MAIL, mailProvider, mailTables } from '../../../src/index.mts';

const READER = 'u-reader';
const SENDER = 'u-sender';
const T0 = new Date('2026-11-13T09:00:00.000Z');

let t: ConsoleTest;
afterEach(async () => {
  await t.close();
});

async function boot(): Promise<ConsoleTest> {
  t = await bootConsoleTest({
    providers: [mailProvider],
    tables: mailTables,
    extensions: [mailConsole],
    config: { mail: { default: 'fake', from: 'App <noreply@example.com>' } },
  });
  await t.grant(READER, ['mail.read']);
  await t.grant(SENDER, ['mail.read', 'mail.send']);
  const outbox = t.app.get(MAIL).outbox;
  outbox.define('notice', (row) => ({ to: row.recipient, subject: 'Notice', text: 'x' }));
  return t;
}

describe('mailConsole', () => {
  it('lists the outbox rows of the tenant without their payload', async () => {
    await boot();
    const outbox = t.app.get(MAIL).outbox;
    await outbox.enqueue('notice', { token: 'secret-token' }, { recipient: 'ada@example.com', tenantId: T1, at: T0 });
    await outbox.enqueue('notice', {}, { recipient: 'grace@example.com', tenantId: T2, at: T0 });
    const res = await t.call(READER, '/v1/console/mail/outbox');
    expect(res.status).toBe(200);
    const page = (await res.json()) as { rows: OutboxRowView[]; total: number };
    expect(page.total).toBe(1);
    expect(page.rows[0]).toMatchObject({ kind: 'notice', recipient: 'ada@example.com', state: 'pending' });
    expect(JSON.stringify(page)).not.toContain('secret-token');
  });

  it('sends a failed row again for a holder of mail.send', async () => {
    await boot();
    const mail = t.app.get(MAIL);
    await mail.suppressions.add('ada@example.com', 'bounce');
    const id = (await mail.outbox.enqueue('notice', {}, { recipient: 'ada@example.com', tenantId: T1, at: T0 }))!;
    await mail.outbox.runDue(T0);
    expect((await t.call(READER, `/v1/console/mail/outbox/${id}/resend`, json('POST', {}))).status).toBe(403);
    const res = await t.call(SENDER, `/v1/console/mail/outbox/${id}/resend`, json('POST', {}));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id, state: 'pending', attempts: 0, lastError: null });
  });

  it('gives 404 for a row of another tenant', async () => {
    await boot();
    const id = (await t.app.get(MAIL).outbox.enqueue('notice', {}, { recipient: 'ada@example.com', tenantId: T2, at: T0 }))!;
    const res = await t.call(SENDER, `/v1/console/mail/outbox/${id}/resend`, json('POST', {}));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'mail.outbox.not-found' } });
  });
});
