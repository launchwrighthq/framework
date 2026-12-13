import { createServer, type Server } from 'node:net';
import { describe, expect, it } from 'vitest';
import { isPortFree, PortRegistry, portsFile } from '../../../src/index.mts';
import { DEAD_PID, rejection, SELF_HOST, SELF_START } from '../../support/process.mts';
import { tempDir } from '../../support/project.mts';

/** A server on port 0 of `host`, or of every interface without a host (no name lookup). */
function listen(host?: string): Promise<{ server: Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    const ready = (): void => resolve({ server, port: (server.address() as { port: number }).port });
    if (host === undefined) server.listen(0, ready);
    else server.listen(0, host, ready);
  });
}

const me = { pid: process.pid, start: SELF_START };

// The registry tests bind no port: the bind check is a fake, so these are registry values only.
const API = 8080;
const VITE = 5173;
const POSTGRES = 5432;
const REDIS = 6379;

describe('isPortFree', () => {
  it('is false while a server holds the port on 127.0.0.1, true after it closes', async () => {
    const { server, port } = await listen('127.0.0.1');
    expect(await isPortFree(port)).toBe(false);
    await new Promise((r) => server.close(r));
    expect(await isPortFree(port)).toBe(true);
  });

  it('is false while a server holds the port on every interface', async () => {
    const { server, port } = await listen();
    expect(await isPortFree(port)).toBe(false);
    await new Promise((r) => server.close(r));
  });
});

describe('PortRegistry', () => {
  async function registry(opts: ConstructorParameters<typeof PortRegistry>[1] = {}): Promise<PortRegistry> {
    return new PortRegistry(portsFile(await tempDir()), { isFree: async () => true, holder: me, host: SELF_HOST, ...opts });
  }

  it('gives the preferred port and writes the lease', async () => {
    const reg = await registry();
    expect(await reg.claim([{ owner: 'p#c#api', port: API }])).toEqual({ 'p#c#api': API });
    const [lease] = await reg.list();
    expect(lease).toMatchObject({ port: API, owner: 'p#c#api', kind: 'surface', pid: process.pid });
  });

  it('skips a port that another live run holds and a port that fails the bind check', async () => {
    const reg = await registry({ isFree: async (p) => p !== API + 1 });
    await reg.claim([{ owner: 'other#c#api', port: API }]);
    expect(await reg.claim([{ owner: 'p#c#api', port: API }])).toEqual({ 'p#c#api': API + 2 });
  });

  it('gives each request of one claim its own port', async () => {
    const reg = await registry();
    expect(await reg.claim([{ owner: 'a', port: VITE }, { owner: 'b', port: VITE }])).toEqual({ a: VITE, b: VITE + 1 });
  });

  it('takes over the port of a run that ended', async () => {
    const file = portsFile(await tempDir());
    await new PortRegistry(file, { isFree: async () => true, holder: { pid: DEAD_PID, start: null }, host: SELF_HOST }).claim([{ owner: 'gone', port: API }]);
    const reg = new PortRegistry(file, { isFree: async () => true, holder: me, host: SELF_HOST });
    expect(await reg.claim([{ owner: 'p', port: API }])).toEqual({ p: API });
    expect((await reg.list()).map((l) => l.owner)).toEqual(['p']);
  });

  it('gives an owner its last port again (a sticky hint), after release', async () => {
    const reg = await registry();
    await reg.claim([{ owner: 'p#c#web', port: VITE }, { owner: 'q#c#web', port: VITE }]);
    await reg.release();
    expect((await reg.list()).every((l) => l.pid === 0)).toBe(true);
    expect(await reg.claim([{ owner: 'q#c#web', port: VITE }])).toEqual({ 'q#c#web': VITE + 1 });
  });

  it('fails a strict request with dev.port.taken that names the holder', async () => {
    const reg = await registry();
    await reg.claim([{ owner: 'other#service#postgres', port: POSTGRES, strict: true }], 'service');
    const err = await rejection(reg.claim([{ owner: 'mine#service#postgres', port: POSTGRES, strict: true }], 'service'));
    expect(err.code).toBe('dev.port.taken');
    expect(err.message).toContain('other#service#postgres');
  });

  it('keeps a service port from every surface until the service lease is dropped', async () => {
    const reg = await registry();
    await reg.claim([{ owner: 'p#service#redis', port: REDIS, strict: true }], 'service');
    expect(await reg.claim([{ owner: 'q#c#api', port: REDIS }])).toEqual({ 'q#c#api': REDIS + 1 });
    await reg.drop(['p#service#redis']);
    expect(await reg.claim([{ owner: 'r#c#api', port: REDIS }])).toEqual({ 'r#c#api': REDIS });
  });

  it('fails with dev.port.exhausted when the scan finds nothing', async () => {
    const reg = await registry({ isFree: async () => false, scan: 3 });
    const err = await rejection(reg.claim([{ owner: 'p', port: API }]));
    expect(err.code).toBe('dev.port.exhausted');
    expect(err.message).toContain(`${API} to ${API + 2}`);
  });

  it('gives two concurrent claims different ports (the lock serializes them)', async () => {
    const file = portsFile(await tempDir());
    const other = new PortRegistry(file, { isFree: async () => true, holder: me, host: SELF_HOST });
    const mine = new PortRegistry(file, { isFree: async () => true, holder: me, host: SELF_HOST });
    const [a, b] = await Promise.all([other.claim([{ owner: 'a', port: API }]), mine.claim([{ owner: 'b', port: API }])]);
    expect(new Set([a.a, b.b])).toEqual(new Set([API, API + 1]));
  });
});
