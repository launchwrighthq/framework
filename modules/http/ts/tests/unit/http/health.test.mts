import { describe, expect, it } from 'vitest';
import { buildHonoApp } from '../../../src/index.mts';
import { bootApp, STAMP } from '../../support/boot.mts';

describe('GET /health', () => {
  it('gives the version and release id of the stamp', async () => {
    const hono = buildHonoApp(await bootApp({ stamp: STAMP, http: { health: { cacheMs: 0 } } }), []);
    const res = await hono.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, state: 'running', version: STAMP.version, release: STAMP.release, checks: {} });
  });
});
