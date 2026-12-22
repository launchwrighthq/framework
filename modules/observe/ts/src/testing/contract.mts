import { DEV_RELEASE, LaunchwrightError, moduleFixture, RELEASE_ID, SEMVER, systemClock } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { ERRORS_SPEC_VERSION, type ErrorTracker } from '../drivers/errors/contract.mts';
import { LOG_SPEC_VERSION, type LogDriver } from '../drivers/log/contract.mts';
import { METRICS_SPEC_VERSION, type MetricsDriver } from '../drivers/metrics/contract.mts';
import type { ErrorEvent } from '../services/exception.mts';
import type { LogLine } from '../services/records.mts';
import type { DriverStamp } from '../services/stamp.mts';

type Probe<D, T> = (driver: D) => T[] | Promise<T[]>;

/** Secret values that the redaction cases use. None of them may reach a sink. */
const SECRETS = ['hunter2', 'tok-123', 'shh-456', 'Bearer abc.def'];

function expectNoSecret(sent: unknown): void {
  const text = JSON.stringify(sent);
  for (const s of SECRETS) expect(text).not.toContain(s);
}

/** The stamp that the factory of a suite gives its drivers. Without one, the shape is checked. */
export interface StampExpectation {
  stamp?: DriverStamp;
}

/** The fields of a line without the stamp fields, which the stamp case checks. */
function ownFields(line: LogLine | undefined): Record<string, unknown> | undefined {
  if (!line) return undefined;
  return Object.fromEntries(Object.entries(line.fields).filter(([k]) => k !== 'version' && k !== 'release'));
}

/** Checks a version and a release: the expected stamp, or semver and `dev` or `<build>-<sha7>`. */
function expectStamp(got: { version?: unknown; release?: unknown }, stamp: DriverStamp | undefined): void {
  if (stamp) return expect({ version: got.version, release: got.release }).toEqual(stamp);
  expect(got.version).toMatch(SEMVER);
  expect(got.release === DEV_RELEASE || RELEASE_ID.test(String(got.release))).toBe(true);
}

/**
 * The log driver contract. `sent` returns the lines that the driver delivered so far, read back
 * from its sink (a captured stdout, a recorded HTTP request) and mapped to LogLine.
 */
export function logContract(sent: Probe<LogDriver, LogLine>, opts: StampExpectation = {}) {
  return defineContract<LogDriver>('observe.logs', LOG_SPEC_VERSION, [
    {
      name: 'write and flush deliver level, msg, time and fields',
      async run(d) {
        await d.write({ level: 'info', msg: 'user signed in', time: new Date('2026-11-11T12:00:00.000Z'), fields: { userId: 'u1', n: 2 } });
        await d.flush();
        const lines = await sent(d);
        expect(lines.map((l) => ({ ...l, fields: ownFields(l) }))).toEqual([
          { level: 'info', msg: 'user signed in', time: '2026-11-11T12:00:00.000Z', fields: { userId: 'u1', n: 2 } },
        ]);
      },
    },
    {
      name: 'every line carries version and release of the stamp, and a field does not replace them',
      async run(d) {
        await d.write({ level: 'info', msg: 'one' });
        await d.write({ level: 'warn', msg: 'two', fields: { version: 'x', release: 'y', n: 1 } });
        await d.flush();
        const lines = await sent(d);
        expect(lines).toHaveLength(2);
        for (const line of lines) expectStamp(line.fields, opts.stamp);
        expect(ownFields(lines[1])).toEqual({ n: 1 });
      },
    },
    {
      name: 'redacts password, secret, token and authorization keys at any depth before it sends',
      async run(d) {
        await d.write({
          level: 'warn',
          msg: 'login',
          fields: {
            password: 'hunter2',
            apiToken: 'tok-123',
            nested: { client_secret: 'shh-456', headers: { Authorization: 'Bearer abc.def' } },
            list: [{ token: 'tok-123' }],
            inputTokens: 12,
          },
        });
        await d.flush();
        const [line] = await sent(d);
        expect(ownFields(line)).toEqual({
          password: '[redacted]',
          apiToken: '[redacted]',
          nested: { client_secret: '[redacted]', headers: { Authorization: '[redacted]' } },
          list: [{ token: '[redacted]' }],
          inputTokens: 12,
        });
        expectNoSecret(await sent(d));
      },
    },
    {
      name: 'keeps the order and the level of each record',
      async run(d) {
        await d.write({ level: 'debug', msg: 'one' });
        await d.write({ level: 'warn', msg: 'two' });
        await d.write({ level: 'error', msg: 'three' });
        await d.flush();
        expect((await sent(d)).map((l) => [l.level, l.msg])).toEqual([
          ['debug', 'one'],
          ['warn', 'two'],
          ['error', 'three'],
        ]);
      },
    },
    {
      name: 'flush with nothing written sends nothing',
      async run(d) {
        await d.flush();
        expect(await sent(d)).toEqual([]);
      },
    },
    {
      name: 'an Error in the fields keeps its name and message',
      async run(d) {
        await d.write({ level: 'error', msg: 'failed', fields: { err: new TypeError('boom') } });
        await d.flush();
        const [line] = await sent(d);
        expect(line?.fields.err).toMatchObject({ name: 'TypeError', message: 'boom' });
      },
    },
    {
      name: 'a record without a time gets the current time',
      async run(d) {
        const before = systemClock.now();
        await d.write({ level: 'info', msg: 'now' });
        await d.flush();
        const after = systemClock.now();
        const [line] = await sent(d);
        const t = Date.parse(line?.time ?? '');
        expect(t).toBeGreaterThanOrEqual(before - 1);
        expect(t).toBeLessThanOrEqual(after + 1);
      },
    },
  ], { casesFile: moduleFixture(import.meta.url, 'contract/logs.cases.json') });
}

/** One series as a metrics sink received it. A counter and a gauge have `value`; a histogram the rest. */
export interface SentMetric {
  type: 'counter' | 'gauge' | 'histogram';
  name: string;
  tags: Record<string, string>;
  value?: number;
  count?: number;
  sum?: number;
  min?: number;
  max?: number;
}

const byKey = (a: SentMetric, b: SentMetric): number => {
  const ka = JSON.stringify([a.type, a.name, a.tags]);
  const kb = JSON.stringify([b.type, b.name, b.tags]);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
};

/**
 * The metrics driver contract. `sent` returns the series that the driver delivered so far.
 * A driver without the `export` capability must deliver nothing.
 */
export function metricsContract(sent: Probe<MetricsDriver, SentMetric>) {
  const delivered = async (d: MetricsDriver, expected: SentMetric[]): Promise<void> => {
    const got = [...(await sent(d))].sort(byKey);
    expect(got).toEqual(d.supports('export') ? [...expected].sort(byKey) : []);
  };
  return defineContract<MetricsDriver>('observe.metrics', METRICS_SPEC_VERSION, [
    {
      name: 'a counter sends the sum per name and tags',
      async run(d) {
        d.counter('requests', 1, { route: '/a' });
        d.counter('requests', 1, { route: '/a' });
        d.counter('requests', 3, { route: '/b' });
        await d.flush();
        await delivered(d, [
          { type: 'counter', name: 'requests', tags: { route: '/a' }, value: 2 },
          { type: 'counter', name: 'requests', tags: { route: '/b' }, value: 3 },
        ]);
      },
    },
    {
      name: 'a counter without a value counts 1',
      async run(d) {
        d.counter('jobs');
        await d.flush();
        await delivered(d, [{ type: 'counter', name: 'jobs', tags: {}, value: 1 }]);
      },
    },
    {
      name: 'a gauge sends the last value',
      async run(d) {
        d.gauge('queue.depth', 7);
        d.gauge('queue.depth', 4);
        await d.flush();
        await delivered(d, [{ type: 'gauge', name: 'queue.depth', tags: {}, value: 4 }]);
      },
    },
    {
      name: 'a histogram sends count, sum, min and max',
      async run(d) {
        for (const v of [12, 30, 3]) d.histogram('latency.ms', v, { route: '/a' });
        await d.flush();
        await delivered(d, [{ type: 'histogram', name: 'latency.ms', tags: { route: '/a' }, count: 3, sum: 45, min: 3, max: 30 }]);
      },
    },
    {
      name: 'flush starts a new interval',
      async run(d) {
        d.counter('requests', 2);
        await d.flush();
        await d.flush();
        d.counter('requests', 5);
        await d.flush();
        await delivered(d, [
          { type: 'counter', name: 'requests', tags: {}, value: 2 },
          { type: 'counter', name: 'requests', tags: {}, value: 5 },
        ]);
      },
    },
    {
      name: 'an empty name or a value that is not finite throws observe.metrics.invalid',
      run(d) {
        const code = (f: () => void): string | undefined => {
          try {
            f();
          } catch (err) {
            return err instanceof LaunchwrightError ? err.code : 'other';
          }
          return undefined;
        };
        expect(code(() => d.counter('', 1))).toBe('observe.metrics.invalid');
        expect(code(() => d.gauge('g', Number.NaN))).toBe('observe.metrics.invalid');
        expect(code(() => d.histogram('h', Number.POSITIVE_INFINITY))).toBe('observe.metrics.invalid');
      },
    },
    {
      name: 'a tag with a secret key name is redacted',
      async run(d) {
        d.counter('calls', 1, { token: 'tok-123', route: '/a' });
        await d.flush();
        await delivered(d, [{ type: 'counter', name: 'calls', tags: { token: '[redacted]', route: '/a' }, value: 1 }]);
        expectNoSecret(await sent(d));
      },
    },
  ], { casesFile: moduleFixture(import.meta.url, 'contract/metrics.cases.json') });
}

async function hidesUrlSecrets(d: ErrorTracker, one: (d: ErrorTracker) => Promise<ErrorEvent | undefined>): Promise<void> {
  await d.capture(new Error('GET /login?token=tok-123&page=2 failed'), {
    tags: { target: 'https://app.example.com/login?page=2&code=shh-456' },
    request: { method: 'GET', url: '/login?token=tok-123&page=2' },
  });
  const event = await one(d);
  if (!event) return;
  expect(event.exception.values[0]?.value).toBe('GET /login?token=[scrubbed]&page=2 failed');
  expect(event.tags.target).toBe('https://app.example.com/login?page=2&code=[scrubbed]');
  expect(event.request).toEqual({ method: 'GET', url: '/login?token=[scrubbed]&page=2' });
  expectNoSecret(event);
}

/**
 * The error tracker contract. `sent` returns the events that the tracker delivered so far, in the
 * Sentry event format. A tracker without the `export` capability must deliver nothing.
 */
export function errorsContract(sent: Probe<ErrorTracker, ErrorEvent>, opts: StampExpectation = {}) {
  const one = async (d: ErrorTracker): Promise<ErrorEvent | undefined> => {
    const events = await sent(d);
    if (!d.supports('export')) {
      expect(events).toEqual([]);
      return undefined;
    }
    expect(events).toHaveLength(1);
    return events[0];
  };
  return defineContract<ErrorTracker>('observe.errors', ERRORS_SPEC_VERSION, [
    {
      name: 'capture returns a 32 hex event id, and the sent event has it',
      async run(d) {
        const id = await d.capture(new Error('boom'));
        expect(id).toMatch(/^[0-9a-f]{32}$/);
        const event = await one(d);
        if (event) expect(event.event_id).toBe(id);
      },
    },
    {
      name: 'the sent event carries the release id of the stamp',
      async run(d) {
        await d.capture(new Error('boom'));
        const event = await one(d);
        if (!event) return;
        if (opts.stamp) expect(event.release).toBe(opts.stamp.release);
        else expect(event.release === DEV_RELEASE || RELEASE_ID.test(String(event.release))).toBe(true);
      },
    },
    {
      name: 'the exception chain lists the oldest cause first and the thrown error last',
      async run(d) {
        const root = new RangeError('disk full');
        await d.capture(new Error('save failed', { cause: root }));
        const event = await one(d);
        if (!event) return;
        expect(event.exception.values.map((v) => [v.type, v.value])).toEqual([
          ['RangeError', 'disk full'],
          ['Error', 'save failed'],
        ]);
        const frames = event.exception.values[1]?.stacktrace?.frames ?? [];
        expect(frames.length).toBeGreaterThan(0);
        for (const f of frames) expect(typeof f.filename).toBe('string');
      },
    },
    {
      name: 'a thrown value that is not an Error becomes type Error with the value as text',
      async run(d) {
        await d.capture('plain text');
        const event = await one(d);
        if (event) expect(event.exception.values).toEqual([{ type: 'Error', value: 'plain text' }]);
      },
    },
    {
      name: 'the level is error by default, and the context gives level, tags, user and extra',
      async run(d) {
        await d.capture(new Error('a'));
        await d.capture(new Error('b'), { level: 'warning', tags: { area: 'billing' }, user: { id: 'u1' }, extra: { attempt: 2 } });
        const events = await sent(d);
        if (!d.supports('export')) return expect(events).toEqual([]);
        expect(events.map((e) => e.level)).toEqual(['error', 'warning']);
        expect(events[1]).toMatchObject({ tags: { area: 'billing' }, user: { id: 'u1' }, extra: { attempt: 2 } });
      },
    },
    {
      name: 'redacts secret keys in extra, tags and request headers before it sends',
      async run(d) {
        await d.capture(new Error('denied'), {
          tags: { token: 'tok-123' },
          extra: { password: 'hunter2', nested: { client_secret: 'shh-456' } },
          request: { method: 'POST', url: '/login', headers: { Authorization: 'Bearer abc.def' } },
        });
        const event = await one(d);
        if (!event) return;
        expect(event.tags.token).toBe('[redacted]');
        expect(event.extra).toEqual({ password: '[redacted]', nested: { client_secret: '[redacted]' } });
        expect(event.request).toEqual({ method: 'POST', url: '/login', headers: { Authorization: '[redacted]' } });
        expectNoSecret(event);
      },
    },
    {
      name: 'keeps the query of a URL and hides the value of each secret parameter',
      run: (d) => hidesUrlSecrets(d, one),
    },
    {
      name: 'a LaunchwrightError adds the tag error.code and its context as extra.errorContext',
      async run(d) {
        await d.capture(new LaunchwrightError('billing.declined', 'card declined', { context: { plan: 'pro', apiToken: 'tok-123' } }));
        const event = await one(d);
        if (!event) return;
        expect(event.tags['error.code']).toBe('billing.declined');
        expect(event.extra.errorContext).toEqual({ plan: 'pro', apiToken: '[redacted]' });
      },
    },
  ], { casesFile: moduleFixture(import.meta.url, 'contract/errors.cases.json') });
}
