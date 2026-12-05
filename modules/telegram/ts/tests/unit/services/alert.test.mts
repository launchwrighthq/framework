// The admin alert sink: it DMs every admin, never rethrows, mutes a
// repeated alert and sends one recovery notice.
import { describe, expect, it } from 'vitest';
import { FakeStateStore } from '../../../src/drivers/state/fake.mts';
import { AdminAlertSink, type AlertAdmin } from '../../../src/services/alert.mts';

const ADMINS: AlertAdmin[] = [
  { userId: 1, locale: 'ru' },
  { userId: 2 },
];

/** A clock whose `now` the test moves with `advance`. */
function testClock(startMs = 0): { now(): number; advance(ms: number): void } {
  let t = startMs;
  return { now: () => t, advance: (ms) => void (t += ms) };
}

interface Sink {
  sink: AdminAlertSink;
  sent: Array<{ userId: number; text: string }>;
  clock: ReturnType<typeof testClock>;
}

function makeSink(opts: { failUser?: number; windowMs?: number } = {}): Sink {
  const sent: Array<{ userId: number; text: string }> = [];
  const clock = testClock();
  const sink = new AdminAlertSink({
    admins: async () => ADMINS,
    dm: async (userId, text) => {
      if (userId === opts.failUser) throw new Error('blocked');
      sent.push({ userId, text });
    },
    render: (locale, key) => `${key}@${locale}`,
    store: new FakeStateStore(),
    defaultLocale: 'en',
    ...(opts.windowMs !== undefined ? { windowMs: opts.windowMs } : {}),
    clock,
  });
  return { sink, sent, clock };
}

describe('AdminAlertSink', () => {
  it('DMs every admin and returns when one DM throws', async () => {
    const { sink, sent } = makeSink({ failUser: 1 });
    await sink.alert('db_down', 'telegram.alert.db');
    expect(sent).toEqual([{ userId: 2, text: 'telegram.alert.db@en' }]);
  });

  it('renders each admin line in the admin locale', async () => {
    const { sink, sent } = makeSink();
    await sink.alert('db_down', 'telegram.alert.db');
    expect(sent).toEqual([
      { userId: 1, text: 'telegram.alert.db@ru' },
      { userId: 2, text: 'telegram.alert.db@en' },
    ]);
  });

  it('mutes a repeated alert within the window', async () => {
    const { sink, sent, clock } = makeSink({ windowMs: 1000 });
    await sink.alert('db_down', 'telegram.alert.db');
    await sink.alert('db_down', 'telegram.alert.db');
    expect(sent).toHaveLength(2);
    clock.advance(1000);
    await sink.alert('db_down', 'telegram.alert.db');
    expect(sent).toHaveLength(4);
  });

  it('sends one recovery notice after an active alert', async () => {
    const { sink, sent } = makeSink();
    await sink.alert('db_down', 'telegram.alert.db');
    sent.length = 0;
    await sink.recover('db_down', 'telegram.alert.ok');
    expect(sent).toEqual([
      { userId: 1, text: 'telegram.alert.ok@ru' },
      { userId: 2, text: 'telegram.alert.ok@en' },
    ]);
  });

  it('sends no recovery notice without a prior alert', async () => {
    const { sink, sent } = makeSink();
    await sink.recover('db_down', 'telegram.alert.ok');
    expect(sent).toEqual([]);
  });
});
