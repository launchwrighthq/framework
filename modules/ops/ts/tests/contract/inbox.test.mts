import { runContract } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import type { InboxDriver } from '../../src/drivers/inbox/contract.mts';
import { FakeInboxDriver } from '../../src/drivers/inbox/fake.mts';
import { JmapInboxDriver } from '../../src/drivers/inbox/jmap.mts';
import { inboxContract } from '../../src/testing/index.mts';
import { loadFixture, replay } from '../support/replay.mts';

const fixture = loadFixture('inbox', 'jmap');
const expected = fixture.expected as { subjects: string[]; since: string; limit: number };
const since = new Date(expected.since);

/** The fake mailbox: the two mails of the healthy fixture, and one older than the start time. */
function fakeMails(d: FakeInboxDriver): void {
  d.mails.length = 0;
  d.seen.clear();
  d.add({ id: 'old', from: 'a@example.com', to: '', subject: 'before the start time', text: '', date: '2026-11-30T23:59:00.000Z', messageId: '<old@example.com>' });
  d.add({ id: 'm2', from: 'b@example.com', to: '', subject: expected.subjects[1] ?? '', text: 'low', date: '2026-12-13T10:02:00.000Z', messageId: '<m2@example.com>' });
  d.add({ id: 'm1', from: 'c@example.com', to: '', subject: expected.subjects[0] ?? '', text: 'full', date: '2026-12-13T09:58:00.000Z', messageId: '<m1@example.com>' });
}

describe('inbox fake', () => {
  runContract(
    inboxContract({
      since,
      limit: expected.limit,
      subjects: expected.subjects,
      arrange: (d, s) => {
        const fake = d as FakeInboxDriver;
        fakeMails(fake);
        fake.scenario = s === 'seen' ? 'healthy' : s;
      },
    }),
    () => new FakeInboxDriver(),
  );
});

describe('inbox jmap', () => {
  const handles = new WeakMap<InboxDriver, ReturnType<typeof replay>>();
  runContract(
    inboxContract({ since, limit: expected.limit, subjects: expected.subjects, arrange: (d, s) => handles.get(d)?.use(s) }),
    () => {
      const http = replay(fixture);
      const d = new JmapInboxDriver(fixture.config, { fetch: http.fetch });
      handles.set(d, http);
      return d;
    },
  );

  it('turns an HTML-only mail into text with its link and keeps the Message-ID in angle brackets', async () => {
    const d = new JmapInboxDriver(fixture.config, { fetch: replay(fixture).fetch });
    const [, html] = await d.unread({ since, limit: expected.limit });
    expect(html).toEqual({
      id: 'M2b7c4e90',
      from: 'billing@supplier.example.com',
      to: 'alerts@example.com',
      subject: 'Your balance is low',
      text: 'Your balance is 4.10 USD.\nTop up (https://supplier.example.com/billing)',
      date: '2026-12-13T10:02:00.000Z',
      messageId: '<billing-77@supplier.example.com>',
    });
  });

  it('sends every request of each scenario and no more', async () => {
    for (const s of Object.keys(fixture.scenarios)) {
      const http = replay(fixture, s);
      const d = new JmapInboxDriver(fixture.config, { fetch: http.fetch });
      const mails = await d.unread({ since, limit: expected.limit }).catch(() => []);
      if (s === 'seen') {
        await d.markSeen(mails.map((m) => m.id));
        await d.unread({ since, limit: expected.limit });
      }
      expect(http.remaining(), s).toBe(0);
    }
  });
});
