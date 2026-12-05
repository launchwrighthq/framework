import { registerHooks } from 'node:module';
import { createServer, type Server, type Socket } from 'node:net';
import { createApp, jsonLogger } from '@launchwrighthq/kernel';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DeferredS3StorageDriver, readText, STORAGE, storageProvider } from '../../../src/index.mts';

/** The AWS SDK files that this file resolves while the hook is on, from a bare name or a pnpm path. */
const sdkLoads: string[] = [];
const AWS_SDK = /@aws-sdk[/+]/;
let hooks: ReturnType<typeof registerHooks> | undefined;

beforeAll(() => {
  hooks = registerHooks({
    resolve(specifier, context, next) {
      const out = next(specifier, context);
      if (AWS_SDK.test(specifier) || AWS_SDK.test(out.url)) sdkLoads.push(out.url);
      return out;
    },
  });
});

afterAll(() => {
  hooks?.deregister();
});

beforeEach(() => {
  sdkLoads.length = 0;
});

/** A loopback server that accepts each connection and never answers. */
const servers: Server[] = [];
const sockets: Socket[] = [];

async function silentEndpoint(): Promise<string> {
  const server = createServer((socket) => {
    sockets.push(socket);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the server has no port');
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  for (const s of sockets.splice(0)) s.destroy();
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
});

const CREDENTIALS = { credentials: 'static', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-for-tests' };

describe('DeferredS3StorageDriver', () => {
  it('boots and serves a store with no AWS SDK file loaded until an s3 call', async () => {
    const app = createApp({
      providers: [storageProvider],
      config: { storage: { default: 'fake', drivers: { fake: {}, media: { driver: 's3', bucket: 'media', ...CREDENTIALS } } } },
      env: 'local',
      logger: jsonLogger({ write: () => undefined }),
    });
    await app.boot();
    const store = app.get(STORAGE).driver();
    await store.put('t1/a.txt', 'poster');
    expect(await readText(await store.get('t1/a.txt'))).toBe('poster');
    expect(app.get(STORAGE).driver('media').name).toBe('s3');
    expect(sdkLoads).toEqual([]);
    await app.shutdown();
  });

  it('checks the config at once and names the missing key', () => {
    expect(() => new DeferredS3StorageDriver({ bucket: 'b', credentials: 'static', accessKeyId: 'AKID' })).toThrow(
      expect.objectContaining({ code: 'storage.s3.credentials', context: { key: 'secretAccessKey' } }),
    );
  });

  it('fails a request to an endpoint that never answers after timeoutMs', async () => {
    const endpoint = await silentEndpoint();
    const d = new DeferredS3StorageDriver({ bucket: 'media', endpoint, forcePathStyle: true, timeoutMs: 100, ...CREDENTIALS });
    await expect(d.head('t1/a.txt')).rejects.toMatchObject({ code: 'storage.s3.request', context: { op: 'HeadObject' } });
    expect(sdkLoads.some((url) => url.includes('client-s3'))).toBe(true);
  });
});
