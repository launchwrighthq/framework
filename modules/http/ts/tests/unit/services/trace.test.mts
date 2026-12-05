import { type App, createApp, currentTrace, jsonLogger } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { buildHonoApp, httpProvider, routes } from '../../../src/index.mts';
import { fixedSizingProvider } from '../../../src/testing/index.mts';

// The example header of the W3C trace context recommendation.
const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const PARENT = `00-${TRACE_ID}-00f067aa0ba902b7-01`;
const PROXY = { lwRemoteAddr: '10.0.0.7' };
const STRANGER = { lwRemoteAddr: '203.0.113.9' };

const opened: App[] = [];
afterEach(async () => {
  for (const app of opened.splice(0)) await app.shutdown();
});

async function boot(trace: Record<string, unknown> = {}): Promise<{ app: App; lines: Array<Record<string, unknown>> }> {
  const lines: Array<Record<string, unknown>> = [];
  const logger = jsonLogger({ write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>) });
  const app = createApp({ providers: [httpProvider, fixedSizingProvider], config: { http: { trustedProxies: ['10.0.0.0/8'], trace } }, logger });
  opened.push(app);
  await app.boot();
  return { app, lines };
}

const table = routes((r) => {
  r.get('/trace', () => ({ traceId: currentTrace()?.traceId, requestId: currentTrace()?.requestId }));
  r.get('/fails', () => {
    throw new Error('boom');
  });
});

const headers = { traceparent: PARENT, 'x-request-id': 'edge-42' };

describe('request trace', () => {
  it('continues the trace and request id of a trusted proxy', async () => {
    const res = await buildHonoApp((await boot()).app, [table]).request('/trace', { headers }, PROXY);
    expect(await res.json()).toEqual({ traceId: TRACE_ID, requestId: 'edge-42' });
    expect(res.headers.get('x-request-id')).toBe('edge-42');
  });

  it('starts a new trace for a peer that is not a trusted proxy', async () => {
    const res = await buildHonoApp((await boot()).app, [table]).request('/trace', { headers }, STRANGER);
    const body = (await res.json()) as { traceId: string; requestId: string };
    expect(body.traceId).not.toBe(TRACE_ID);
    expect(body.requestId).not.toBe('edge-42');
    expect(res.headers.get('x-request-id')).toBe(body.requestId);
  });

  it('continues any peer with accept always and no peer with accept never', async () => {
    const always = await buildHonoApp((await boot({ accept: 'always' })).app, [table]).request('/trace', { headers }, STRANGER);
    expect(await always.json()).toEqual({ traceId: TRACE_ID, requestId: 'edge-42' });
    const never = await buildHonoApp((await boot({ accept: 'never' })).app, [table]).request('/trace', { headers }, PROXY);
    expect(((await never.json()) as { traceId: string }).traceId).not.toBe(TRACE_ID);
  });

  it('sends x-request-id on a 404 and puts both ids on the error line', async () => {
    const { app, lines } = await boot();
    const hono = buildHonoApp(app, [table]);
    expect((await hono.request('/missing', { headers }, PROXY)).headers.get('x-request-id')).toBe('edge-42');
    const failed = await hono.request('/fails', { headers }, PROXY);
    expect(failed.status).toBe(500);
    const errors = lines.filter((l) => l.level === 'error');
    expect(errors.map((l) => [l.requestId, l.traceId])).toEqual([['edge-42', TRACE_ID]]);
  });
});
