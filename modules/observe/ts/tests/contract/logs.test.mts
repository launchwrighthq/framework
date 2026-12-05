import { runContract } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import {
  DatadogLogDriver,
  FakeLogDriver,
  type LogDriver,
  type LogLevel,
  type LogLine,
  StdoutLogDriver,
  VictoriaLogsDriver,
} from '../../src/index.mts';
import { logContract } from '../../src/testing/index.mts';
import { configCases, refusedKey } from '../support/config-cases.mts';
import { loadFixture, replay } from '../support/replay.mts';

const stamp = { version: '1.4.0', release: '1842-a1b2c3d' };

/** Each test driver and the function that reads back what it sent. */
const probes = new WeakMap<LogDriver, () => LogLine[]>();
const sent = (d: LogDriver): LogLine[] => (probes.get(d) as () => LogLine[])();

function omit(row: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));
}

runContract(logContract((d) => (d as FakeLogDriver).lines, { stamp }), () => new FakeLogDriver({}, { stamp }));

runContract(logContract(sent, { stamp }), () => {
  const out: string[] = [];
  const d = new StdoutLogDriver({}, { write: (line) => out.push(line), stamp });
  const read = () =>
    out.map((text) => {
      const row = JSON.parse(text) as Record<string, unknown>;
      return { level: row.level as LogLevel, msg: row.msg as string, time: row.time as string, fields: omit(row, ['level', 'time', 'msg']) };
    });
  probes.set(d, read);
  return d;
});

const vl = loadFixture('victorialogs');
runContract(logContract(sent, { stamp }), () => {
  const http = replay(vl);
  const d = new VictoriaLogsDriver(vl.config, { fetch: http.fetch, stamp });
  const read = () =>
    http.requests.flatMap((r) =>
      r.body
        .split('\n')
        .filter(Boolean)
        .map((text) => {
          const row = JSON.parse(text) as Record<string, unknown>;
          expect(row.service).toBe('api');
          return { level: row.level as LogLevel, msg: row._msg as string, time: row._time as string, fields: omit(row, ['_msg', '_time', 'level', 'service']) };
        }),
    );
  probes.set(d, read);
  return d;
});

const dd = loadFixture('datadog');
runContract(logContract(sent, { stamp }), () => {
  const http = replay(dd);
  const d = new DatadogLogDriver(dd.config, { fetch: http.fetch, stamp });
  const read = () =>
    http.requests.flatMap((r) =>
      (JSON.parse(r.body) as Array<Record<string, unknown>>).map((row) => {
        expect(row).toMatchObject({ service: 'api', ddsource: 'launchwright', ddtags: 'env:test' });
        return {
          level: row.status as LogLevel,
          msg: row.message as string,
          time: row.date as string,
          fields: omit(row, ['message', 'status', 'date', 'service', 'ddsource', 'ddtags', 'hostname']),
        };
      }),
    );
  probes.set(d, read);
  return d;
});

describe('HTTP log drivers', () => {
  it.each([
    ['victorialogs', (f: ReturnType<typeof replay>['fetch']) => new VictoriaLogsDriver(vl.config, { fetch: f }), vl],
    ['datadog', (f: ReturnType<typeof replay>['fetch']) => new DatadogLogDriver(dd.config, { fetch: f }), dd],
  ] as const)('%s: a refused batch rejects flush with observe.log.send, and the message holds no credential', async (_name, make, fixture) => {
    const d = make(replay(fixture, 'refused').fetch);
    await d.write({ level: 'info', msg: 'x' });
    const err = await d.flush().then(
      () => undefined,
      (e: unknown) => e as { code: string; message: string; context: Record<string, unknown> },
    );
    expect(err?.code).toBe('observe.log.send');
    expect(err?.context.status).toBe(fixture.responses.refused.status);
    expect(err?.message).not.toContain('vl-secret');
    expect(err?.message).not.toContain('dd-api-key');
  });

  it('a full batch is sent at once, without flush', async () => {
    const http = replay(vl);
    const d = new VictoriaLogsDriver({ ...vl.config, batchSize: 2 }, { fetch: http.fetch });
    await d.write({ level: 'info', msg: 'a' });
    expect(http.requests).toHaveLength(0);
    await d.write({ level: 'info', msg: 'b' });
    expect(http.requests).toHaveLength(1);
  });

  it('victorialogs keeps a path prefix of the base URL', async () => {
    const fixture = { ...vl, request: { ...vl.request, url: vl.request.url.replace('9428/', '9428/logs/') } };
    const http = replay(fixture);
    const d = new VictoriaLogsDriver({ ...vl.config, url: 'http://victorialogs:9428/logs/' }, { fetch: http.fetch });
    await d.write({ level: 'info', msg: 'a' });
    await d.flush();
    expect(http.requests).toHaveLength(1);
  });
});

describe('HTTP log driver config', () => {
  it.each(configCases('logs').map((c) => [c.name, c] as const))('gives the refused config key of the shared case: %s', (_name, c) => {
    expect({ refusedKey: refusedKey(c.input.driver, c.input.config) }).toEqual(c.expect);
  });
});
