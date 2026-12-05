import dns from 'node:dns';
import net from 'node:net';
import tls from 'node:tls';
import { afterEach, describe, expect, it } from 'vitest';

const NETWORK = expect.objectContaining({
  code: 'testing.network',
  message: expect.stringMatching(/example\.com:443[\s\S]*recordedFetch/),
});

const servers: net.Server[] = [];

/** A lookup that gives one IPv4 address for any name, in both forms that node asks for. */
function pinnedLookup(address: string) {
  return (_host: string, opts: { all?: boolean }, cb: (err: Error | null, address: unknown, family?: number) => void): void => {
    if (opts.all) cb(null, [{ address, family: 4 }]);
    else cb(null, address, 4);
  };
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
});

describe('network guard', () => {
  it('throws testing.network for a socket to example.com:443', () => {
    expect(() => net.connect(443, 'example.com')).toThrow(NETWORK);
  });

  const HTTPS_PORT = 443;

  it('throws testing.network for tls.connect to example.com:443', () => {
    expect(() => tls.connect({ host: 'example.com', port: HTTPS_PORT })).toThrow(NETWORK);
  });

  it('throws testing.network for a dns lookup of a public name', async () => {
    expect(() => dns.lookup('example.com', () => undefined)).toThrow(expect.objectContaining({ code: 'testing.network' }));
    await expect(dns.promises.lookup('example.com')).rejects.toThrow(expect.objectContaining({ code: 'testing.network' }));
  });

  it('lets a socket reach a loopback server', async () => {
    const server = net.createServer((socket) => socket.end('hi'));
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as net.AddressInfo;
    const text = await new Promise<string>((resolve, reject) => {
      const socket = net.connect(port, '127.0.0.1');
      let data = '';
      socket.on('data', (chunk) => {
        data += String(chunk);
      });
      socket.on('end', () => resolve(data));
      socket.on('error', reject);
    });
    expect(text).toBe('hi');
  });

  it('lets a name whose own lookup pins a loopback address reach the loopback server', async () => {
    const server = net.createServer((socket) => socket.end('pinned'));
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as net.AddressInfo;
    const lookup = pinnedLookup('127.0.0.1');
    const text = await new Promise<string>((resolve, reject) => {
      const socket = net.connect({ host: 'public.test', port, lookup: lookup as never });
      let data = '';
      socket.on('data', (chunk) => {
        data += String(chunk);
      });
      socket.on('end', () => resolve(data));
      socket.on('error', reject);
    });
    expect(text).toBe('pinned');
  });

  it('refuses a name whose own lookup pins a public address', async () => {
    const lookup = pinnedLookup('93.184.216.34');
    const error = await new Promise<unknown>((resolve) => {
      const socket = net.connect({ host: 'public.test', port: HTTPS_PORT, lookup: lookup as never });
      socket.on('error', resolve);
    });
    expect(error).toMatchObject({ code: 'testing.network', message: expect.stringContaining('93.184.216.34:443') });
  });

  it('refuses a public IP literal that comes with its own lookup', () => {
    // Node never calls the lookup for an IP literal, so the check of the lookup alone misses it.
    const lookup = pinnedLookup('127.0.0.1');
    expect(() => net.connect({ host: '203.0.113.5', port: HTTPS_PORT, lookup: lookup as never })).toThrow(
      expect.objectContaining({ code: 'testing.network', message: expect.stringContaining('203.0.113.5:443') }),
    );
  });
});
