import { describe, expect, it } from 'vitest';
import { buildHonoApp, isAmbiguousPath, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

describe('isAmbiguousPath', () => {
  it.each(['/a\\b', '/a%2fb', '/a%2Fb', '/a%5cb', '//a', '/a//b', '/a/./b', '/a/../b', '/a/%2e%2e/b', '/a/.%2E', 'a/b'])('marks %s as ambiguous', (target) => {
    expect(isAmbiguousPath(target)).toBe(true);
  });

  it('accepts plain paths with a query', () => {
    expect(isAmbiguousPath('/a/b.json?next=/x//y')).toBe(false);
    expect(isAmbiguousPath('/files/v1.2/notes')).toBe(false);
  });
});

describe('strictPath', () => {
  const table = routes((r) => r.get('/internal/:id', ({ input }) => input));

  it('refuses an ambiguous raw target with 400 when http.strictPath is on', async () => {
    const hono = buildHonoApp(await bootApp({ http: { strictPath: true } }), [table]);
    const res = await hono.request('/internal/x', {}, { incoming: { url: '/internal/..%2fadmin' } });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'http.path.ambiguous' } });
    expect((await hono.request('/internal/a%2fb')).status).toBe(400);
    expect((await hono.request('/internal/x', {}, { incoming: { url: '/internal/x' } })).status).toBe(200);
  });

  it('routes an ambiguous path as before when http.strictPath is off', async () => {
    const hono = buildHonoApp(await bootApp(), [table]);
    expect((await hono.request('/internal/a%2fb')).status).toBe(200);
  });
});
