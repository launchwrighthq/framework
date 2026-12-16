import { stat, utimes, writeFile } from 'node:fs/promises';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import {
  admits,
  allows,
  badGateway,
  certAction,
  certArgs,
  checkConfig,
  configReader,
  createLocalAccess,
  findInstance,
  LISTEN_RETRY_MS,
  parseArgs,
  parseLanEntry,
  type ProgramConfig,
  serveTarget,
  serveTargets,
  TARGET_CACHE_MS,
} from '../../../src/services/local-access-program.mjs';
import { hostMode } from '../../support/file-mode.mts';
import { rejection } from '../../support/stubs.mts';

const SHOP = { name: 'shop', dnsName: 'shop-bench.tailnet.test', endpoint: '/state/shop/tailscaled.sock' };
const LAN = { address: '192.0.2.10', allow: ['192.0.2.20', '198.51.100.0/24'] };
const HOUR_MS = 3_600_000;

/** Local access on a fake `tailscale`, with the lines that it logs and the calls that it runs. */
async function makeAccess(run?: (args: string[]) => Promise<void>, platform: 'linux' | 'win32' = 'linux'): Promise<{ access: ReturnType<typeof createLocalAccess>; config: ProgramConfig; logs: string[]; calls: string[][]; clock: { now: number } }> {
  const config: ProgramConfig = { tailscale: 'tailscale', certDir: join(await tmpDir(), 'certs'), certMaxAgeHours: 12, instances: [SHOP], lan: LAN };
  const logs: string[] = [];
  const calls: string[][] = [];
  const clock = { now: 0 };
  const access = createLocalAccess(() => config, {
    async run(_file, args) {
      calls.push(args);
      await run?.(args);
      return '';
    },
    now: () => clock.now,
    log: (line) => logs.push(line),
    platform,
  });
  return { access, config, logs, calls, clock };
}

/** Writes the two files that `tailscale cert` writes for the arguments `args`. */
async function writeCertificate(args: string[]): Promise<void> {
  for (const arg of args.filter((a) => a.startsWith('--cert-file=') || a.startsWith('--key-file='))) await writeFile(arg.slice(arg.indexOf('=') + 1), 'pem');
}

describe('parseArgs', () => {
  it('reads the config file, each listener and the log file', () => {
    const args = parseArgs(['--config', '/machine/local-access.json', '--listen', '127.0.0.2:443', '--listen', '192.0.2.10:8443', '--log', '/machine/local-access.log']);
    expect(args).toMatchObject({ config: '/machine/local-access.json', inetd: false, log: '/machine/local-access.log' });
    expect(args.listen.map((l) => `${l.address} ${l.port}`)).toEqual(['127.0.0.2 443', '192.0.2.10 8443']);
  });

  it('reads the inetd flag with no listener', () => {
    expect(parseArgs(['--inetd', '--config', '/machine/local-access.json'])).toEqual({ config: '/machine/local-access.json', listen: [], inetd: true, log: undefined });
  });

  it.each([[['--listen', '127.0.0.2:443']], [['--config', '/c.json']], [['--config', '/c.json', '--listen', '127.0.0.2']], [['--config', '/c.json', '--port', '443']], [['--config']]])(
    'refuses the arguments %j as a usage fault',
    (argv) => {
      expect(() => parseArgs(argv)).toThrow(expect.objectContaining({ code: 'local-access.usage' }));
    },
  );
});

describe('allows', () => {
  it.each([
    ['192.0.2.20', true],
    ['::ffff:192.0.2.20', true],
    ['192.0.2.21', false],
    ['198.51.100.0', true],
    ['198.51.100.255', true],
    ['198.51.101.0', false],
    ['2001:db8::1', false],
    [undefined, false],
  ])('answers for the peer %s with %s', (address, allowed) => {
    expect(allows(LAN.allow, address)).toBe(allowed);
  });

  it('takes a /0 entry as each address and skips an entry that is no address', () => {
    expect(allows(['0.0.0.0/0'], '203.0.113.9')).toBe(true);
    expect(allows(['phone.example.test', '192.0.2.0/33'], '192.0.2.20')).toBe(false);
  });
});

describe('parseLanEntry', () => {
  it.each(['192.0.2.300', '192.0.2', '192.0.2.0/33', '192.0.2.0/', '192.0.2.0/24/1', 'phone.example.test', ''])('gives undefined for %j', (entry) => {
    expect(parseLanEntry(entry)).toBeUndefined();
  });
});

describe('admits', () => {
  it('admits each peer of a loopback connection, with or without LAN access', () => {
    expect(admits({ localAddress: '127.0.0.2', remoteAddress: '127.0.0.1' }, undefined)).toBe(true);
    expect(admits({ localAddress: '::ffff:127.0.0.2', remoteAddress: '127.0.0.1' }, LAN)).toBe(true);
  });

  it('admits a LAN peer in the allowlist and refuses each other one', () => {
    expect(admits({ localAddress: '192.0.2.10', remoteAddress: '198.51.100.7' }, LAN)).toBe(true);
    expect(admits({ localAddress: '192.0.2.10', remoteAddress: '192.0.2.99' }, LAN)).toBe(false);
  });

  it('refuses each LAN peer when the config has no LAN access', () => {
    expect(admits({ localAddress: '192.0.2.10', remoteAddress: '192.0.2.20' }, undefined)).toBe(false);
  });
});

describe('createLocalAccess', () => {
  it('closes a LAN connection from a peer outside the allowlist before TLS, with one log line', async () => {
    const { access, logs, calls } = await makeAccess();
    let destroyed = 0;
    access.accept({ localAddress: '192.0.2.10', remoteAddress: '::ffff:192.0.2.99', destroy: () => (destroyed += 1) });
    expect(destroyed).toBe(1);
    expect(logs).toEqual(['local access: closed a LAN connection from 192.0.2.99, which lan.allow does not hold.']);
    expect(calls).toEqual([]);
  });

  it('asks tailscale cert for a name with no certificate, and gives the key file mode 0600', async () => {
    const { access, config, calls } = await makeAccess(writeCertificate);
    const files = await access.certificateFiles(config, SHOP);
    expect(files).toEqual({ cert: join(config.certDir, 'shop-bench.tailnet.test.crt'), key: join(config.certDir, 'shop-bench.tailnet.test.key') });
    expect(calls).toEqual([['--socket', SHOP.endpoint, 'cert', `--cert-file=${files.cert}`, `--key-file=${files.key}`, SHOP.dnsName]]);
    expect((await stat(files.key)).mode & 0o777).toBe(hostMode(0o600));
  });

  it('leaves the key file mode as tailscale cert wrote it on win32', async () => {
    // A read-only mode, so a chmod to 0600 shows on NTFS too, where it clears the read-only flag.
    const writeKey = async (args: string[]): Promise<void> => {
      for (const arg of args.filter((a) => a.startsWith('--cert-file=') || a.startsWith('--key-file='))) await writeFile(arg.slice(arg.indexOf('=') + 1), 'pem', { mode: 0o440 });
    };
    const { access, config } = await makeAccess(writeKey, 'win32');
    const files = await access.certificateFiles(config, SHOP);
    expect((await stat(files.key)).mode & 0o777).toBe(hostMode(0o440));
  });

  it('keeps a certificate below the max age and asks again at the max age', async () => {
    const { access, config, calls, clock } = await makeAccess(writeCertificate);
    const files = await access.certificateFiles(config, SHOP);
    const written = (await stat(files.cert)).mtimeMs;
    clock.now = written + config.certMaxAgeHours * HOUR_MS - 1;
    await access.certificateFiles(config, SHOP);
    expect(calls).toHaveLength(1);
    clock.now = written + config.certMaxAgeHours * HOUR_MS;
    await access.certificateFiles(config, SHOP);
    expect(calls).toHaveLength(2);
  });

  it('keeps an old certificate and logs one line when tailscale cert fails', async () => {
    let fails = false;
    const { access, config, logs, calls, clock } = await makeAccess(async (args) => {
      if (fails) throw new Error('the control server did not answer');
      await writeCertificate(args);
    });
    const files = await access.certificateFiles(config, SHOP);
    await utimes(files.cert, 0, 0);
    fails = true;
    clock.now = 13 * HOUR_MS;
    expect(await access.certificateFiles(config, SHOP)).toEqual(files);
    expect(logs).toEqual(['local access: tailscale cert failed for the instance shop, and the old certificate stays: the control server did not answer']);
    // A second connection inside one minute does not ask again.
    await access.certificateFiles(config, SHOP);
    expect(calls).toHaveLength(2);
  });

  it('fails for a name with no certificate when tailscale cert fails', async () => {
    const { access, config } = await makeAccess(async () => {
      throw new Error('the control server did not answer');
    });
    expect((await rejection(access.certificateFiles(config, SHOP))).message).toBe('the control server did not answer');
  });
});

describe('serveTargets', () => {
  const TARGET_PORT = 41080;
  const TARGET = { host: '127.0.0.1', port: TARGET_PORT };
  const STATUS = JSON.stringify({ Web: { 'shop-bench.tailnet.test:443': { Handlers: { '/': { Proxy: `http://${TARGET.host}:${TARGET.port}` } } } } });

  function targets() {
    const clock = { now: 0 };
    const calls: string[][] = [];
    let fails = false;
    const t = serveTargets({
      run: async (_file, args) => {
        calls.push(args);
        if (fails) throw new Error('daemon down');
        return STATUS;
      },
      now: () => clock.now,
    });
    return { t, clock, calls, fail: (on: boolean) => (fails = on) };
  }

  const config = { tailscale: 'tailscale', certDir: '/certs', certMaxAgeHours: 12, instances: [SHOP] };

  it('runs one tailscale serve status for many connections of one port within the cache time', async () => {
    const { t, clock, calls } = targets();
    const all = await Promise.all([1, 2, 3].map(() => t.get(config, SHOP, 443)));
    expect(all).toEqual([1, 2, 3].map(() => TARGET));
    clock.now = TARGET_CACHE_MS - 1;
    await t.get(config, SHOP, 443);
    expect(calls).toHaveLength(1);
    clock.now = TARGET_CACHE_MS;
    await t.get(config, SHOP, 443);
    expect(calls).toHaveLength(2);
  });

  it('asks again after a failed call and after a drop', async () => {
    const { t, calls, fail } = targets();
    fail(true);
    await expect(t.get(config, SHOP, 443)).rejects.toThrow('daemon down');
    fail(false);
    expect(await t.get(config, SHOP, 443)).toEqual(TARGET);
    t.drop(SHOP, 443);
    await t.get(config, SHOP, 443);
    expect(calls).toHaveLength(3);
  });
});

describe('configReader', () => {
  it('parses the config file again only when its mtime changes', async () => {
    const file = join(await tmpDir(), 'config.json');
    const first = { tailscale: 'tailscale', certDir: '/certs', certMaxAgeHours: 12, instances: [SHOP] };
    await writeFile(file, JSON.stringify(first));
    await utimes(file, 1000, 1000);
    const read = configReader(file);
    expect(read()).toEqual(first);
    // Same mtime: the reader keeps the parsed copy and never reads the new text.
    await writeFile(file, JSON.stringify({ ...first, certMaxAgeHours: 6 }));
    await utimes(file, 1000, 1000);
    expect(read().certMaxAgeHours).toBe(12);
    await utimes(file, 2000, 2000);
    expect(read().certMaxAgeHours).toBe(6);
  });
});

describe('createLocalAccess listen', () => {
  const sockets: Socket[] = [];
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    for (const s of sockets.splice(0)) s.destroy();
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('closes each connection past maxConnections of a listener at once', async () => {
    const access = createLocalAccess(() => ({ tailscale: 'tailscale', certDir: '/certs', certMaxAgeHours: 12, instances: [SHOP] }), {
      run: async () => '',
      now: () => 0,
      log: () => undefined,
      platform: 'linux',
      maxConnections: 1,
    });
    closers.push(() => access.close());
    const [bound] = await access.listen([{ address: '127.0.0.1', port: 0 }]);
    const open = (): Promise<Socket> =>
      new Promise((resolve) => {
        const s = connect({ host: '127.0.0.1', port: bound!.port }, () => resolve(s));
        sockets.push(s);
      });
    const first = await open();
    const second = await open();
    await new Promise((resolve) => second.once('close', resolve));
    expect({ first: first.destroyed, second: second.destroyed }).toEqual({ first: false, second: true });
  });

  /** Local access where the bind of each address in `failing` ends with its error code. `retries` holds the waiting retries. */
  function makeListener(failing: Map<string, string>): { access: ReturnType<typeof createLocalAccess>; logs: string[]; retries: Array<{ run: () => void; ms: number }>; nextLog: () => Promise<string> } {
    const logs: string[] = [];
    const retries: Array<{ run: () => void; ms: number }> = [];
    let logged: (line: string) => void = () => undefined;
    const access = createLocalAccess(() => ({ tailscale: 'tailscale', certDir: '/certs', certMaxAgeHours: 12, instances: [SHOP] }), {
      run: async () => '',
      now: () => 0,
      log(line) {
        logs.push(line);
        logged(line);
      },
      platform: 'linux',
      later(run, ms) {
        const retry = { run, ms };
        retries.push(retry);
        return () => void retries.splice(retries.indexOf(retry), 1);
      },
      createServer(accept) {
        const server = createServer(accept);
        const listen = server.listen.bind(server) as (port: number, address: string, done: () => void) => Server;
        server.listen = ((port: number, address: string, done: () => void) => {
          const code = failing.get(address);
          if (code === undefined) return listen(port, '127.0.0.1', done);
          queueMicrotask(() => server.emit('error', Object.assign(new Error(`listen ${code}`), { code })));
          return server;
        }) as Server['listen'];
        return server;
      },
    });
    closers.push(() => access.close());
    return { access, logs, retries, nextLog: () => new Promise((resolve) => (logged = resolve)) };
  }

  it('keeps the other listeners and tries an address again that the machine does not hold yet', async () => {
    const failing = new Map([['192.0.2.10', 'EADDRNOTAVAIL']]);
    const { access, logs, retries, nextLog } = makeListener(failing);
    const bound = await access.listen([{ address: '192.0.2.10', port: 0 }, { address: '127.0.0.1', port: 0 }]);
    expect(bound.map((b) => b.address)).toEqual(['127.0.0.1']);
    expect(logs[0]).toBe('local access: cannot listen on 192.0.2.10:0 yet (EADDRNOTAVAIL). It tries again every 5 seconds.');
    expect(retries.map((r) => r.ms)).toEqual([LISTEN_RETRY_MS]);

    failing.set('192.0.2.10', 'EADDRINUSE');
    const held = nextLog();
    retries.shift()?.run();
    expect(await held).toBe('local access: cannot listen on 192.0.2.10:0 yet (EADDRINUSE). It tries again every 5 seconds.');
  });

  it('listens on the address when a retry finds it on the machine', async () => {
    const failing = new Map([['192.0.2.10', 'EADDRNOTAVAIL']]);
    const { access, retries, nextLog } = makeListener(failing);
    await access.listen([{ address: '192.0.2.10', port: 0 }]);
    failing.clear();
    const listens = nextLog();
    retries.shift()?.run();
    expect(await listens).toMatch(/^local access: listens on 192\.0\.2\.10:\d+$/);
    expect(retries).toEqual([]);
  });

  it('cancels the waiting retry at close', async () => {
    const { access, retries } = makeListener(new Map([['192.0.2.10', 'EADDRNOTAVAIL']]));
    await access.listen([{ address: '192.0.2.10', port: 0 }]);
    await access.close();
    expect(retries).toEqual([]);
  });

  it('fails at the start for a port that another program holds', async () => {
    const { access, retries } = makeListener(new Map([['127.0.0.1', 'EADDRINUSE']]));
    expect(await rejection(access.listen([{ address: '127.0.0.1', port: 0 }]))).toMatchObject({ code: 'EADDRINUSE' });
    expect(retries).toEqual([]);
  });
});

describe('findInstance', () => {
  it('finds the instance of a server name, with any case and a last dot', () => {
    expect(findInstance([SHOP], 'Shop-Bench.tailnet.test.')).toBe(SHOP);
    expect(findInstance([{ ...SHOP, dnsName: 'shop-bench.tailnet.test.' }], 'shop-bench.tailnet.test')?.name).toBe('shop');
  });

  it.each(['api-bench.tailnet.test', '', false, undefined] as const)('finds no instance for the server name %j', (name) => {
    expect(findInstance([SHOP], name)).toBeUndefined();
  });
});

describe('serveTarget', () => {
  const status = JSON.stringify({
    TCP: { '443': { HTTPS: true }, '8443': { HTTPS: true } },
    Web: {
      'shop-bench.tailnet.test:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:5173' } } },
      'shop-bench.tailnet.test:8443': { Handlers: { '/': { Proxy: 'http://localhost:8080' } } },
    },
  });

  it('gives the proxy target of the handler on the port of the connection', () => {
    expect(Object.values(serveTarget(status, 443) ?? {})).toEqual(['127.0.0.1', 5173]);
    expect(Object.values(serveTarget(status, 8443) ?? {})).toEqual(['localhost', 8080]);
  });

  it.each([status, '{}', ''])('gives undefined for a port with no handler in %j', (out) => {
    expect(serveTarget(out, 10000)).toBeUndefined();
  });
});

describe('certAction', () => {
  it('renews an absent certificate and one at the max age, and keeps a newer one', () => {
    expect(certAction(undefined, 0, 12)).toBe('renew');
    expect(certAction(1000, 1000 + 12 * HOUR_MS, 12)).toBe('renew');
    expect(certAction(1000, 999 + 12 * HOUR_MS, 12)).toBe('keep');
  });
});

describe('certArgs', () => {
  it('leaves the socket out for the system daemon', () => {
    expect(certArgs(undefined, { cert: '/c/a.crt', key: '/c/a.key' }, 'a.tailnet.test')).toEqual(['cert', '--cert-file=/c/a.crt', '--key-file=/c/a.key', 'a.tailnet.test']);
  });
});

describe('badGateway', () => {
  it('gives an HTTP 502 answer with one line that names the instance', () => {
    const line = 'local access: the instance shop has no Serve handler on port 443.\n';
    expect(badGateway('shop', 'has no Serve handler on port 443')).toBe(
      `HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${line.length}\r\nConnection: close\r\n\r\n${line}`,
    );
  });
});

describe('checkConfig', () => {
  it('gives a full config back', () => {
    const config = { tailscale: 'tailscale', certDir: '/c', certMaxAgeHours: 12, instances: [SHOP], lan: LAN };
    expect(checkConfig(config)).toBe(config);
  });

  it.each([
    [{ certDir: '/c', certMaxAgeHours: 12, instances: [] }],
    [{ tailscale: 'tailscale', certDir: '/c', certMaxAgeHours: 0, instances: [] }],
    [{ tailscale: 'tailscale', certDir: '/c', certMaxAgeHours: 12, instances: [{ name: 'shop' }] }],
    [{ tailscale: 'tailscale', certDir: '/c', certMaxAgeHours: 12, instances: [], lan: { address: '192.0.2.10' } }],
    [null],
  ])('refuses the config %j', (raw) => {
    expect(() => checkConfig(raw)).toThrow(expect.objectContaining({ code: 'local-access.config' }));
  });
});
