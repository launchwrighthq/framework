import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { buildEvent, FakeErrorTracker } from '../../../src/index.mts';

const BOT_TOKEN = `987654321:${'Z'.repeat(35)}`;

describe('buildEvent', () => {
  it('scrubs a URL password and a bot token from the exception chain before the tracker sees it', async () => {
    const tracker = new FakeErrorTracker();
    const cause = new Error(`fetch https://api.telegram.org/bot${BOT_TOKEN}/getMe failed`);
    await tracker.capture(new Error('boot failed: postgres://app:fixture-db-pw@db:5432/app', { cause }));
    const text = JSON.stringify(tracker.events[0]);
    expect(text).not.toContain('fixture-db-pw');
    expect(text).not.toContain(BOT_TOKEN);
    expect(tracker.events[0]!.exception.values.map((v) => v.value)).toEqual([
      'fetch https://api.telegram.org/bot[redacted]/getMe failed',
      'boot failed: postgres://app:[redacted]@db:5432/app',
    ]);
  });

  it('scrubs bearer values in tags, extra and the request', () => {
    const event = buildEvent(new Error('x'), {
      tags: { upstream: 'Bearer abc.def' },
      extra: { note: 'retry with Bearer abc.def' },
      request: { url: 'https://u:fixture-pw@example.com/hook' },
    });
    expect(event.tags.upstream).toBe('Bearer [redacted]');
    expect(event.extra.note).toBe('retry with Bearer [redacted]');
    expect(event.request?.url).toBe('https://u:[redacted]@example.com/hook');
  });

  it('keeps no secret value of a thrown plain object in the exception value', async () => {
    const tracker = new FakeErrorTracker();
    await tracker.capture({ password: 'fixture-pw-x', token: 'fixture-token-y', detail: 'row value z', code: 'E1' });
    const text = JSON.stringify(tracker.events[0]);
    for (const secret of ['fixture-pw-x', 'fixture-token-y', 'row value z']) expect(text).not.toContain(secret);
    expect(tracker.events[0]!.exception.values[0]!.value).toBe('{"password":"[redacted]","token":"[redacted]","code":"E1"}');
  });

  it('drops the row values of a database error context', () => {
    const error = new LaunchwrightError('db.query', 'insert failed', { context: { detail: 'Key (email)=(a@b.c) already exists', constraint: 'users_email' } });
    const event = buildEvent(error, { extra: { params: ['a@b.c'] } });
    expect(event.extra).toEqual({ errorContext: { constraint: 'users_email' } });
  });
});
