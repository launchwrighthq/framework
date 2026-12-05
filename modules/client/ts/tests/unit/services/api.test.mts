// The API client factory around the client that `lw contract` generates, and the client fetch.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildCatalogue, endpoint, renderClient, z } from '@launchwrighthq/api';
import { routes } from '@launchwrighthq/http';
import ts from 'typescript';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CLIENT_HEADER,
  ClientApiError,
  createApiClient,
  createClientFetch,
  createReleaseWatch,
  createUpdateGate,
  type FetchFn,
  kindOf,
  type Platform,
  RELEASE_HEADER,
  resetPlatform,
  setPlatform,
  toClientError,
  webPlatform,
} from '../../../src/index.mts';

const table = routes((r) =>
  r.api({ version: 'v1' }, (a) => {
    a.get('/notes/:id', endpoint({ summary: 'Get a note', input: z.object({ id: z.string() }), output: z.object({ id: z.string(), text: z.string() }), permission: null, handle: () => ({ id: 'n1', text: 'hi' }) }));
    a.post('/notes', endpoint({ summary: 'Make a note', input: z.object({ text: z.string() }), permission: null, handle: () => null }));
  }),
);

interface Generated {
  v1: { notes: { get(input: { id: string }): Promise<{ id: string; text: string }>; create(input: { text: string }, o?: { idempotencyKey?: string }): Promise<unknown> } };
}
let createClient: (opts: { baseUrl: string; fetch?: FetchFn }) => Generated;
let dir: string;

beforeAll(async () => {
  // The real generated client: renderClient of the api module, compiled to JavaScript.
  dir = await mkdtemp(join(tmpdir(), 'lw-client-api-'));
  const js = ts.transpileModule(renderClient(buildCatalogue([table])), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 } }).outputText;
  await writeFile(join(dir, 'api.gen.mjs'), js);
  ({ createClient } = (await import(pathToFileURL(join(dir, 'api.gen.mjs')).href)) as { createClient: typeof createClient });
});
afterAll(async () => rm(dir, { recursive: true, force: true }));
afterEach(() => {
  vi.unstubAllEnvs();
  resetPlatform();
});

function server(handler: (url: string, init: RequestInit) => Response): FetchFn & { calls: Array<[string, RequestInit]> } {
  const calls: Array<[string, RequestInit]> = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push([url, init]);
    return handler(url, init);
  }) as FetchFn & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

describe('createApiClient', () => {
  it('calls the generated client with credentials, CSRF, bearer and locale headers', async () => {
    vi.stubEnv('LW_RELEASE', '41-aaaaaaa');
    const fetch = server(() => Response.json({ id: 'n1', text: 'hi' }, { headers: { [RELEASE_HEADER]: '42-bbbbbbb' } }));
    const release = createReleaseWatch({ storage: null });
    const api = createApiClient({
      create: createClient,
      baseUrl: 'https://api.test',
      fetch,
      cookies: () => 'a=1; __Host-lw_csrf=tok%3D1',
      token: () => 'native-token',
      locale: () => 'de',
      release,
    });
    expect(await api.v1.notes.get({ id: 'n1' })).toEqual({ id: 'n1', text: 'hi' });
    await api.v1.notes.create({ text: 'x' }, { idempotencyKey: 'k1' });
    const [getUrl, getInit] = fetch.calls[0] ?? [];
    expect(getUrl).toBe('https://api.test/v1/notes/n1');
    expect(getInit?.credentials).toBe('include');
    const getHeaders = new Headers(getInit?.headers);
    expect(getHeaders.get('authorization')).toBe('Bearer native-token');
    expect(getHeaders.get('accept-language')).toBe('de');
    expect(getHeaders.has('x-csrf-token')).toBe(false);
    expect(getHeaders.has(CLIENT_HEADER)).toBe(false);
    const postHeaders = new Headers(fetch.calls[1]?.[1].headers);
    expect(postHeaders.get('x-csrf-token')).toBe('tok=1');
    expect(postHeaders.get('idempotency-key')).toBe('k1');
    // The release header of a response marks the running bundle as outdated.
    expect(release.get()).toEqual({ build: '41-aaaaaaa', latest: '42-bbbbbbb', outdated: true, notice: true });
  });

  it('turns a refusal into ClientApiError with a kind, and calls onError', async () => {
    const onError = vi.fn();
    const api = createApiClient({
      create: createClient,
      fetch: server(() => Response.json({ error: { code: 'auth.required', message: 'Sign in' } }, { status: 401 })),
      onError,
    });
    const err = await api.v1.notes.get({ id: 'n1' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClientApiError);
    expect(err).toMatchObject({ status: 401, kind: 'auth', code: 'auth.required', message: 'Sign in' });
    expect((err as Error).cause).toMatchObject({ name: 'ApiClientError' });
    expect(onError).toHaveBeenCalledWith(err);
  });

  it('sends x-lw-client from the bundle stamp for a CLI and a native client', async () => {
    vi.stubEnv('LW_VERSION', '1.4.0');
    vi.stubEnv('LW_RELEASE', '1842-a1b2c3d');
    const fetch = server(() => Response.json({ id: 'n1', text: 'hi' }));
    await createApiClient({ create: createClient, fetch, surface: 'cli' }).v1.notes.get({ id: 'n1' });
    setPlatform({ ...webPlatform, name: 'native', native: true, os: 'android' } satisfies Platform);
    await createApiClient({ create: createClient, fetch }).v1.notes.get({ id: 'n1' });
    expect(fetch.calls.map(([, init]) => new Headers(init.headers).get(CLIENT_HEADER))).toEqual(['cli/1.4.0/1842-a1b2c3d', 'android/1.4.0/1842-a1b2c3d']);
  });

  it('refuses a call of a native platform that names no os', async () => {
    setPlatform({ ...webPlatform, name: 'native', native: true });
    const api = createApiClient({ create: createClient, fetch: server(() => Response.json({ id: 'n1', text: 'hi' })) });
    await expect(api.v1.notes.get({ id: 'n1' })).rejects.toMatchObject({ code: 'client.surface' });
  });

  it('gives a client.outdated refusal to the update gate', async () => {
    const update = createUpdateGate();
    const api = createApiClient({
      create: createClient,
      fetch: server(() => Response.json({ error: { code: 'client.outdated', message: 'Update the app', minVersion: '1.5.0' } }, { status: 426 })),
      update,
    });
    await expect(api.v1.notes.get({ id: 'n1' })).rejects.toMatchObject({ status: 426, code: 'client.outdated' });
    expect(update.get()).toEqual({ required: true, minVersion: '1.5.0' });
  });

  it('turns a failed fetch into a network error, and keeps other errors as they are', async () => {
    const api = createApiClient({
      create: createClient,
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await expect(api.v1.notes.get({ id: 'n1' })).rejects.toMatchObject({ status: 0, kind: 'network', code: 'client.network' });
    // A missing path parameter is a programming error, not an API refusal.
    await expect(api.v1.notes.get({} as { id: string })).rejects.toBeInstanceOf(TypeError);
  });
});

describe('createClientFetch', () => {
  it('keeps an abort as an abort', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const f = createClientFetch({
      fetch: async () => {
        throw abort;
      },
    });
    await expect(f('/x', {})).rejects.toBe(abort);
  });

  it('maps statuses to kinds', () => {
    expect([0, 400, 401, 403, 404, 409, 422, 429, 500, 418].map(kindOf)).toEqual([
      'network',
      'invalid',
      'auth',
      'forbidden',
      'not_found',
      'conflict',
      'invalid',
      'rate_limited',
      'server',
      'unknown',
    ]);
    expect(toClientError(new Error('x'))).toBeUndefined();
    expect(toClientError({ status: 404, code: 'x.y', message: 'gone' })).toMatchObject({ kind: 'not_found', code: 'x.y' });
  });
});
