import { runContract } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import {
  type ErrorEvent,
  type ErrorTracker,
  FakeErrorTracker,
  NoneErrorTracker,
  PACKAGE_VERSION,
  parseDsn,
  SentryErrorTracker,
} from '../../src/index.mts';
import { errorsContract } from '../../src/testing/index.mts';
import { loadFixture, replay } from '../support/replay.mts';

const stamp = { version: '1.4.0', release: '1842-a1b2c3d' };
const probes = new WeakMap<ErrorTracker, () => ErrorEvent[]>();
const sent = (d: ErrorTracker): ErrorEvent[] => (probes.get(d) as () => ErrorEvent[])();

/** Reads one Sentry envelope: envelope header, item header, event. */
function readEnvelope(body: string, dsn: string): ErrorEvent {
  const [head, item, payload, rest] = body.split('\n');
  expect(rest).toBe('');
  const header = JSON.parse(head!) as { event_id: string; sent_at: string; dsn: string };
  const itemHeader = JSON.parse(item!) as { type: string; length: number };
  const event = JSON.parse(payload!) as ErrorEvent;
  expect(header.event_id).toBe(event.event_id);
  expect(header.dsn).toBe(dsn);
  expect(Number.isNaN(Date.parse(header.sent_at))).toBe(false);
  expect(itemHeader).toMatchObject({ type: 'event', length: Buffer.byteLength(payload!) });
  return event;
}

runContract(errorsContract((d) => (d as FakeErrorTracker).events, { stamp }), () => new FakeErrorTracker({}, { stamp }));

runContract(errorsContract(() => []), () => new NoneErrorTracker());

const sentry = loadFixture('sentry');
const dsn = sentry.config.dsn as string;
runContract(errorsContract(sent, { stamp }), () => {
  const http = replay(sentry);
  const d = new SentryErrorTracker(sentry.config, { fetch: http.fetch, stamp });
  const read = () =>
    http.requests.map((r) => {
      const event = readEnvelope(r.body, dsn);
      expect(event).toMatchObject({ platform: 'node', environment: 'test', release: stamp.release, sdk: { name: 'launchwright.observe', version: PACKAGE_VERSION } });
      return event;
    });
  probes.set(d, read);
  return d;
});

describe('sentry driver', () => {
  it('parses a DSN with a path prefix and a port', () => {
    expect(parseDsn('http://key1@glitchtip.local:8000/sub/path/7')).toEqual({
      publicKey: 'key1',
      projectId: '7',
      envelopeUrl: 'http://glitchtip.local:8000/sub/path/api/7/envelope/',
    });
  });

  it('a bad DSN names the key dsn, and the message omits the DSN', () => {
    for (const bad of ['not a url', 'https://errors.example.com/42', 'https://key@errors.example.com/']) {
      let err: { context?: Record<string, unknown>; message: string } | undefined;
      try {
        new SentryErrorTracker({ dsn: bad });
      } catch (e) {
        err = e as typeof err;
      }
      expect(err?.context?.key).toBe('dsn');
      expect(err?.message).not.toContain(bad);
    }
  });

  it('a refused envelope rejects capture with observe.errors.send and the status', async () => {
    const d = new SentryErrorTracker(sentry.config, { fetch: replay(sentry, 'refused').fetch });
    const err = await d.capture(new Error('x')).then(
      () => undefined,
      (e: unknown) => e as { code: string; context: Record<string, unknown>; message: string },
    );
    expect(err?.code).toBe('observe.errors.send');
    expect(err?.context.status).toBe(429);
    expect(err?.message).not.toContain('0123456789abcdef0123456789abcdef');
    await d.flush();
  });
});
