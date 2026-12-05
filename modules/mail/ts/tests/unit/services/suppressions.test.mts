import { afterEach, describe, expect, it } from 'vitest';
import { MAIL, type NormalizedEvent } from '../../../src/index.mts';
import { type MailTestApp, mailTestApp } from '../../support/app.mts';

let t: MailTestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

async function list() {
  t = await mailTestApp();
  return t.app.get(MAIL).suppressions;
}

describe('MailSuppressions', () => {
  it('blocks a bounced address for every message in any case', async () => {
    const s = await list();
    await s.add('Ada@Example.com', 'bounce');
    expect([...(await s.blocked(['ada@example.COM', 'grace@example.com'], false))]).toEqual(['ada@example.com']);
  });

  it('blocks an unsubscribed address for bulk mail only', async () => {
    const s = await list();
    await s.add('ada@example.com', 'unsubscribe');
    expect((await s.blocked(['ada@example.com'], false)).size).toBe(0);
    expect([...(await s.blocked(['ada@example.com'], true))]).toEqual(['ada@example.com']);
  });

  it('lets a complaint replace an unsubscribe and never the reverse', async () => {
    const s = await list();
    await s.add('ada@example.com', 'unsubscribe');
    await s.add('ada@example.com', 'complaint');
    await s.add('ada@example.com', 'unsubscribe');
    expect((await s.get('ada@example.com'))?.reason).toBe('complaint');
    expect((await s.list()).total).toBe(1);
  });

  it('adds the recipients of bounced and complained events', async () => {
    const s = await list();
    const events: NormalizedEvent[] = [
      { type: 'bounced', messageId: 'm1', at: new Date(0), driver: 'rapidmail', recipient: 'a@example.com', eventId: 'e1' },
      { type: 'complained', messageId: 'm2', at: new Date(0), driver: 'rapidmail', recipient: 'b@example.com' },
      { type: 'delivered', messageId: 'm3', at: new Date(0), driver: 'rapidmail', recipient: 'c@example.com' },
      { type: 'bounced', messageId: 'm4', at: new Date(0), driver: 'rapidmail' },
    ];
    expect(await s.fromEvents(events)).toBe(2);
    expect(await s.get('a@example.com')).toMatchObject({ reason: 'bounce', source: 'rapidmail:e1' });
    expect(await s.get('b@example.com')).toMatchObject({ reason: 'complaint', source: 'rapidmail:m2' });
    expect(await s.get('c@example.com')).toBeUndefined();
  });

  it('removes an address so mail reaches it again', async () => {
    const s = await list();
    await s.add('ada@example.com', 'manual', { source: 'op-1' });
    expect(await s.remove('ADA@example.com')).toBe(true);
    expect((await s.blocked(['ada@example.com'], true)).size).toBe(0);
  });
});
