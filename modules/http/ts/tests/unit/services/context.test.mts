import { describe, expect, it } from 'vitest';
import { buildHonoApp, type ErrorBodyShaper, errorBody, HTTP_ERROR_BODY, HttpError, middleware, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

describe('HttpError fields', () => {
  it('adds the fields to the error body beside code and message', async () => {
    const hono = buildHonoApp(await bootApp(), [
      routes((r) =>
        r.get('/fail', () => {
          throw new HttpError(422, 'items.invalid', 'The item is invalid', { fields: { field: 'name', code: 'ignored', retryAfter: 3 } });
        }),
      ),
    ]);
    const res = await hono.request('/fail');
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: { code: 'items.invalid', message: 'The item is invalid', field: 'name', retryAfter: 3 } });
  });
});

describe('HTTP_ERROR_BODY', () => {
  const shaper: ErrorBodyShaper = (error, ctx) => (ctx.url.pathname.startsWith('/v1/') ? { error: error.code.replaceAll('.', '_'), message: error.message, ...error.fields } : undefined);

  async function app() {
    const booted = await bootApp();
    booted.instance(HTTP_ERROR_BODY, shaper);
    const deny = middleware(async () => errorBody(401, 'auth.required', 'Sign in first', { 'www-authenticate': 'Bearer' }));
    return buildHonoApp(booted, [
      routes((r) => {
        r.get('/v1/fail', () => {
          throw new HttpError(409, 'items.conflict', 'Taken', { fields: { id: 'i1' }, headers: { 'retry-after': '5' } });
        });
        r.get('/v1/guarded', () => 'never', { middleware: [deny] });
        r.get('/v1/ok', () => ({ ok: true }));
        r.get('/web/fail', () => {
          throw new HttpError(409, 'items.conflict', 'Taken');
        });
      }),
    ]);
  }

  it('shapes a thrown HttpError and keeps its status and headers', async () => {
    const res = await (await app()).request('/v1/fail');
    expect(res.status).toBe(409);
    expect(res.headers.get('retry-after')).toBe('5');
    expect(await res.json()).toEqual({ error: 'items_conflict', message: 'Taken', id: 'i1' });
  });

  it('shapes the error answer of a middleware', async () => {
    const res = await (await app()).request('/v1/guarded');
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe('Bearer');
    expect(await res.json()).toEqual({ error: 'auth_required', message: 'Sign in first' });
  });

  it('shapes the 404 of a path that matches no route', async () => {
    const res = await (await app()).request('/v1/missing');
    expect(await res.json()).toEqual({ error: 'http_not_found', message: 'Not found' });
  });

  it('keeps the default body when the shaper gives undefined, and never touches a good answer', async () => {
    const hono = await app();
    expect(await (await hono.request('/web/fail')).json()).toEqual({ error: { code: 'items.conflict', message: 'Taken' } });
    expect(await (await hono.request('/v1/ok')).json()).toEqual({ ok: true });
  });
});
