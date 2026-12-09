import { buildHonoApp, httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { createApp, jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { CLIENT_SSR_METRICS, HYDRATION_REPORT_PATH } from '../../../src/index.mts';
import { clientProvider } from '../../../src/services/server.mts';

async function serve() {
  const lines: Array<Record<string, unknown>> = [];
  const counted: string[] = [];
  const app = createApp({
    providers: [httpProvider, fixedSizingProvider, clientProvider],
    config: { client: { ssr: { missingBundle: 'skip' } } },
    logger: jsonLogger({ write: (line: string) => lines.push(JSON.parse(line) as Record<string, unknown>) }),
  });
  app.instance(CLIENT_SSR_METRICS, { render: () => undefined, mismatch: (page) => counted.push(page) });
  await app.boot();
  return { hono: buildHonoApp(app, []), lines, counted };
}

function post(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) };
}

describe('POST /_lw/client/hydration', () => {
  it('logs and counts a mismatch report of a production page', async () => {
    const { hono, lines, counted } = await serve();
    const res = await hono.request(HYDRATION_REPORT_PATH, post({ page: 'discover', path: '/discover', node: 'div.card > time', kind: 'text' }));
    expect(res.status).toBe(204);
    expect(lines.find((l) => l.msg === 'client.hydration.mismatch')).toMatchObject({ level: 'warn', page: 'discover', path: '/discover', node: 'div.card > time', kind: 'text' });
    expect(counted).toEqual(['discover']);
  });

  it('refuses a report with an unknown kind or an oversized field', async () => {
    const { hono, counted } = await serve();
    const kind = await hono.request(HYDRATION_REPORT_PATH, post({ page: 'home', path: '/', node: 'p', kind: 'other' }));
    expect(kind.status).toBe(400);
    expect(((await kind.json()) as { error: { code: string } }).error.code).toBe('client.hydration.invalid');
    const long = await hono.request(HYDRATION_REPORT_PATH, post({ page: 'home', path: '/', node: 'x'.repeat(501), kind: 'text' }));
    expect(long.status).toBe(400);
    expect(counted).toEqual([]);
  });
});
