import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { type RequestContext, staticFiles } from '../../../src/index.mts';

let root: string;
let client: string;

beforeAll(async () => {
  root = await tmpDir();
  client = join(root, 'client');
  await mkdir(join(client, 'assets'), { recursive: true });
  await writeFile(join(client, 'assets', 'entry-a1b2.js'), 'console.log(1)');
  await writeFile(join(client, 'favicon.svg'), '<svg/>');
  await writeFile(join(client, 'index.html'), '<!doctype html>');
  await writeFile(join(root, 'secret.txt'), 'secret');
});

const NEXT = new Response('next', { status: 299 });

/** Runs the middleware on one request. A request it does not answer gets status 299 from `next`. */
async function serve(path: string, method = 'GET', opts: Partial<Parameters<typeof staticFiles>[0]> = {}): Promise<Response> {
  const url = new URL(`http://app.test${path}`);
  const ctx = { req: new Request(url, { method }), url } as unknown as RequestContext;
  return staticFiles({ dir: client, ...opts })(ctx, async () => NEXT.clone());
}

describe('staticFiles', () => {
  it('serves a hashed asset with the one-year immutable cache', async () => {
    const res = await serve('/assets/entry-a1b2.js');
    expect([res.status, res.headers.get('cache-control'), res.headers.get('content-type'), await res.text()]).toEqual([
      200,
      'public, max-age=31536000, immutable',
      'text/javascript; charset=utf-8',
      'console.log(1)',
    ]);
  });

  it('serves another public file for five minutes', async () => {
    const res = await serve('/favicon.svg');
    expect([res.status, res.headers.get('cache-control'), res.headers.get('content-type')]).toEqual([200, 'public, max-age=300', 'image/svg+xml']);
  });

  it('refuses a path that leaves the folder', async () => {
    const statuses = await Promise.all(['/..%2fsecret.txt', '/assets/..%5c..%5csecret.txt', '/assets%2f..%2f..%2fsecret.txt'].map(async (p) => (await serve(p)).status));
    expect(statuses).toEqual([299, 299, 299]);
  });

  it('passes the document template, a folder and a missing file on', async () => {
    const statuses = await Promise.all(['/index.html', '/assets/', '/', '/nope.js'].map(async (p) => (await serve(p)).status));
    expect(statuses).toEqual([299, 299, 299, 299]);
  });

  it('answers HEAD with the headers and no body', async () => {
    const res = await serve('/assets/entry-a1b2.js', 'HEAD');
    expect([res.status, res.headers.get('content-length'), res.body]).toEqual([200, String('console.log(1)'.length), null]);
  });

  it('passes a POST on', async () => {
    expect((await serve('/favicon.svg', 'POST')).status).toBe(299);
  });

  it('serves under a prefix only', async () => {
    expect([(await serve('/tg/favicon.svg', 'GET', { prefix: '/tg' })).status, (await serve('/favicon.svg', 'GET', { prefix: '/tg/' })).status]).toEqual([200, 299]);
  });
});
