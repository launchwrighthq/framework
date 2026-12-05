import { afterEach, describe, expect, it } from 'vitest';
import { addressSuppressed, MAIL, type MailManager, templatePublished } from '../../src/index.mts';
import { type MailTestApp, mailTestApp } from '../support/app.mts';

let t: MailTestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

async function recorded(): Promise<{ mail: MailManager; seen: Array<[string, unknown]> }> {
  t = await mailTestApp();
  const seen: Array<[string, unknown]> = [];
  const record = (name: string) => (payload: unknown) => void seen.push([name, payload]);
  for (const name of ['mail.address_suppressed', 'mail.address_unsuppressed', 'mail.template_published', 'mail.template_toggled']) {
    t.app.events.on({ name }, record(name));
  }
  return { mail: t.app.get(MAIL), seen };
}

describe('mail events', () => {
  it('emits one event per suppression change and none for an add that changes no row', async () => {
    const { mail, seen } = await recorded();
    await mail.suppressions.add('Ada@Example.com', 'unsubscribe', { source: 'link' });
    await mail.suppressions.add('ada@example.com', 'unsubscribe');
    await mail.suppressions.add('ada@example.com', 'bounce');
    await mail.suppressions.add('ada@example.com', 'complaint');
    await mail.suppressions.remove('ada@example.com');
    await mail.suppressions.remove('ada@example.com');
    expect(seen).toEqual([
      [addressSuppressed.name, { address: 'ada@example.com', reason: 'unsubscribe', source: 'link' }],
      [addressSuppressed.name, { address: 'ada@example.com', reason: 'bounce', source: 'link' }],
      ['mail.address_unsuppressed', { address: 'ada@example.com' }],
    ]);
  });

  it('emits an event for each published version and each toggle', async () => {
    const { mail, seen } = await recorded();
    await mail.templates.publish('welcome', { body: '<mj-text>Hi</mj-text>' });
    await mail.templates.setActive('welcome', 1, false);
    expect(seen).toEqual([
      [templatePublished.name, { templateId: 'welcome', tenantId: null, version: 1, active: true }],
      ['mail.template_toggled', { templateId: 'welcome', tenantId: null, version: 1, active: false }],
    ]);
  });
});
