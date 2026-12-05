// The `/_lw/storage` routes of the storage submodule `http`: the storage provider adds them to
// `HTTP_MODULE_ROUTES` at boot, and `buildHonoApp` mounts them with no route table of the project.
import { buildHonoApp, httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger, type Provider } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { STORAGE, storageProvider } from '../../../src/index.mts';

const SECRET = 's'.repeat(40);
const quiet = jsonLogger({ write: () => undefined });
let root: string;

beforeEach(async () => {
  root = await tmpDir();
});

async function bootApp(config: Record<string, unknown>, providers: Provider[]): Promise<App> {
  const app = createApp({ providers: [httpProvider, fixedSizingProvider, ...providers], config, logger: quiet });
  await app.boot();
  return app;
}

async function storageApp(local: Record<string, unknown>, http: Record<string, unknown> = {}) {
  const app = await bootApp({ storage: { default: 'local', drivers: { local: { root, ...local } }, http } }, [storageProvider]);
  return { app, hono: buildHonoApp(app, []) };
}

const signed = { baseUrl: 'http://localhost/_lw/storage', signingKey: SECRET };

describe('GET and PUT /_lw/storage/*', () => {
  it('serves an object for a valid GET signature', async () => {
    const { app, hono } = await storageApp(signed);
    const driver = app.get(STORAGE).driver('local');
    await driver.put('t1/media/1/a.txt', 'hello', { contentType: 'text/plain' });
    const url = await driver.presign('t1/media/1/a.txt', { method: 'GET', expiresIn: 60 });
    const res = await hono.request(url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain');
    expect(res.headers.get('content-length')).toBe('5');
    expect(await res.text()).toBe('hello');
  });

  it('refuses a bad signature, a URL for another key and a PUT URL used for GET', async () => {
    const { app, hono } = await storageApp(signed);
    const driver = app.get(STORAGE).driver('local');
    await driver.put('t1/a.txt', 'x');
    await driver.put('t1/b.txt', 'y');
    const url = new URL(await driver.presign('t1/a.txt', { method: 'GET', expiresIn: 60 }));
    url.searchParams.set('X-Lw-Signature', '0'.repeat(64));
    expect((await hono.request(url.toString())).status).toBe(403);
    const other = (await driver.presign('t1/a.txt', { method: 'GET', expiresIn: 60 })).replace('/t1/a.txt', '/t1/b.txt');
    expect((await hono.request(other)).status).toBe(403);
    const put = await driver.presign('t1/a.txt', { method: 'PUT', expiresIn: 60 });
    const res = await hono.request(put);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: 'http.storage.denied' } });
  });

  it('answers 404 for a signed URL of a missing object', async () => {
    const { app, hono } = await storageApp(signed);
    const url = await app.get(STORAGE).driver('local').presign('t1/none.txt', { method: 'GET', expiresIn: 60 });
    expect((await hono.request(url)).status).toBe(404);
  });

  it('writes an object for a valid PUT signature with the signed content type, without a CSRF token', async () => {
    const { app, hono } = await storageApp(signed);
    const driver = app.get(STORAGE).driver('local');
    const url = await driver.presign('t1/up.json', { method: 'PUT', expiresIn: 60, contentType: 'application/json' });
    const wrong = await hono.request(url, { method: 'PUT', body: '{}', headers: { 'content-type': 'text/plain', cookie: 'sid=1' } });
    expect(wrong.status).toBe(403);
    const res = await hono.request(url, { method: 'PUT', body: '{"a":1}', headers: { 'content-type': 'application/json', cookie: 'sid=1' } });
    expect(res.status).toBe(200);
    expect(await driver.head('t1/up.json')).toMatchObject({ size: 7, contentType: 'application/json' });
  });

  it('applies the body limit of config storage.http', async () => {
    const { app, hono } = await storageApp(signed, { bodyLimit: 4 });
    const url = await app.get(STORAGE).driver('local').presign('t1/big.bin', { method: 'PUT', expiresIn: 60 });
    expect((await hono.request(url, { method: 'PUT', body: '12345' })).status).toBe(413);
  });

  it('is not mounted when the local driver has no signing key, or when storage is absent', async () => {
    const { hono } = await storageApp({});
    expect((await hono.request('/_lw/storage/t1/a.txt')).status).toBe(404);
    const plain = buildHonoApp(await bootApp({}, []), []);
    expect((await plain.request('/_lw/storage/t1/a.txt')).status).toBe(404);
  });

  it('moves with config storage.http.prefix', async () => {
    const { app, hono } = await storageApp({ baseUrl: 'http://localhost/files', signingKey: SECRET }, { prefix: '/files' });
    const driver = app.get(STORAGE).driver('local');
    await driver.put('t1/a.txt', 'moved');
    const url = await driver.presign('t1/a.txt', { method: 'GET', expiresIn: 60 });
    expect(await (await hono.request(url)).text()).toBe('moved');
  });
});
