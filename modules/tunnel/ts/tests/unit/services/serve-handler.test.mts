import { type AddressInfo, createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { handlerAction, type HandlerTarget, handlerTarget, portListens } from '../../../src/index.mts';

/** Local ports of the handler targets: text of the status output, which no test binds. */
const OURS = 41070;
const THEIRS = 41071;
const THIRD = 41072;

/** The output of `tailscale serve status --json` (1.90) with one proxy handler on 443 and one on 8443. */
const STATUS = JSON.stringify({
  TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true } },
  Web: {
    'shop-devbox.tail1234.ts.net:443': { Handlers: { '/': { Proxy: `http://127.0.0.1:${THEIRS}` } } },
    'shop-devbox.tail1234.ts.net:8443': { Handlers: { '/': { Proxy: `http://[::1]:${THIRD}` } } },
  },
});

const never = async (): Promise<boolean> => {
  throw new Error('the listener check must not run');
};

const target = (host: string, port: number): HandlerTarget => ({ host, port });

describe('handlerTarget', () => {
  it('reads the proxy target of the HTTPS port', () => {
    expect(handlerTarget(STATUS, 443, 'tailscale')).toEqual(target('127.0.0.1', THEIRS));
    expect(handlerTarget(STATUS, 8443, 'tailscale')).toEqual(target('::1', THIRD));
  });

  it('gives undefined for a port with no handler and for an empty config', () => {
    expect(handlerTarget(STATUS, 10000, 'tailscale')).toBeUndefined();
    expect(handlerTarget('{}', 443, 'tailscale')).toBeUndefined();
    expect(handlerTarget('', 443, 'tailscale')).toBeUndefined();
  });

  it('throws tunnel.tailscale.status for output that is not JSON', () => {
    expect(() => handlerTarget('not json', 443, 'tailscale')).toThrow(expect.objectContaining({ code: 'tunnel.tailscale.status' }));
  });
});

describe('handlerAction', () => {
  const other = target('127.0.0.1', THEIRS);

  it('serves when the port has no handler', async () => {
    expect(await handlerAction(undefined, OURS, never)).toBe('serve');
  });

  it('serves again when the handler points at our port', async () => {
    expect(await handlerAction(target('127.0.0.1', OURS), OURS, never)).toBe('serve');
  });

  it('clears a handler of another port where nothing listens', async () => {
    const asked: HandlerTarget[] = [];
    const action = await handlerAction(other, OURS, async (t) => {
      asked.push(t);
      return false;
    });
    expect(action).toBe('clear');
    expect(asked).toEqual([other]);
  });

  it('refuses a handler of another port where a program listens', async () => {
    expect(await handlerAction(other, OURS, async () => true)).toBe('busy');
  });
});

describe('portListens', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
  });

  it('finds a loopback listener within the given connect budget', async () => {
    const server = createServer((socket) => socket.end());
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    expect(await portListens({ host: '127.0.0.1', port }, 5000)).toBe(true);
    await new Promise((resolve) => server.close(resolve));
    servers.length = 0;
    expect(await portListens({ host: '127.0.0.1', port }, 5000)).toBe(false);
  });
});
