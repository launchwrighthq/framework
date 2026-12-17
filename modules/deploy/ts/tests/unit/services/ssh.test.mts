import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { type AddressInfo, createConnection, createServer, type Server as TcpServer } from 'node:net';
import { join } from 'node:path';
import { Server, utils } from 'ssh2';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fingerprintOf, Ssh2Client, sshCredentials, writeRemote } from '../../../src/index.mts';

// An SSH server in this test process on 127.0.0.1 and a random port. It accepts one client key,
// and answers each command with `ran:<command>:<stdin>` on stdout, `warn` on stderr and exit 3.
// The keys are fixed: ssh2 1.17 `utils.generateKeyPairSync('ed25519')` strips a leading zero byte
// of the public key, so about 1 key in 256 has 31 bytes and `utils.parseKey` refuses it.
type KeyPair = { public: string; private: string };
const KEYS_FIXTURE = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'ssh', 'key-pairs.json');
const keys = JSON.parse(readFileSync(KEYS_FIXTURE, 'utf8')) as { host: KeyPair; client: KeyPair; stranger: KeyPair };
const hostKey = keys.host;
const clientKey = keys.client;
const allowed = utils.parseKey(clientKey.public);
if (allowed instanceof Error) throw allowed;
const hostPublic = utils.parseKey(hostKey.public);
if (hostPublic instanceof Error) throw hostPublic;
const hostFingerprint = fingerprintOf(hostPublic.getPublicSSH());

let server: Server;
let port = 0;

beforeAll(async () => {
  server = new Server({ hostKeys: [hostKey.private] }, (client) => {
    client
      .on('authentication', (ctx) => {
        if (ctx.method !== 'publickey') return ctx.reject(['publickey']);
        const want = allowed.getPublicSSH();
        const same = ctx.key.algo === allowed.type && ctx.key.data.length === want.length && timingSafeEqual(ctx.key.data, want);
        if (!same || (ctx.signature && allowed.verify(ctx.blob as Buffer, ctx.signature, ctx.hashAlgo) !== true)) return ctx.reject();
        return ctx.accept();
      })
      .on('ready', () => {
        client.on('session', (accept) => {
          accept().on('exec', (acceptExec, _reject, info) => {
            const stream = acceptExec();
            let input = '';
            stream.on('data', (d: Buffer) => (input += d.toString('utf8')));
            stream.on('end', () => {
              stream.write(`ran:${info.command}:${input}`);
              stream.stderr.write('warn');
              stream.exit(info.command.startsWith('umask') ? 0 : 3);
              stream.end();
            });
          });
        });
      })
      .on('error', () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Sessions that a test opened and did not close; afterEach closes them. */
const open: Array<{ close(): Promise<void> }> = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.close()));
});

const host = () => ({ name: 'box-1', host: '127.0.0.1', port, user: 'deploy' });
const creds = (extra: Record<string, unknown> = {}) => sshCredentials.parse({ privateKey: clientKey.private, readyTimeoutMs: 5000, ...extra });

/** A port on 127.0.0.1 that nothing listens on: a listener takes a free one, then closes. */
async function closedPort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', () => resolve()));
  const free = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return free;
}

describe('Ssh2Client on a host that refuses connections', () => {
  it('tries a refused connection again and fails with deploy.ssh.connect after connectAttempts', async () => {
    const waits: number[] = [];
    const client = new Ssh2Client(creds({ connectAttempts: 3, connectRetryMs: 7 }), async (ms) => void waits.push(ms));
    await expect(client.connect({ ...host(), port: await closedPort() })).rejects.toMatchObject({ code: 'deploy.ssh.connect' });
    expect(waits).toEqual([7, 7]);
  });

  it('connects once the host accepts again, as after a rate limit window', async () => {
    const free = await closedPort();
    let relay: TcpServer | undefined;
    // The first wait opens the port: a TCP relay to the in-process SSH server.
    const sleep = async () => {
      if (relay !== undefined) return;
      relay = createServer((socket) => socket.pipe(createConnection(port, '127.0.0.1')).pipe(socket));
      await new Promise<void>((resolve) => relay?.listen(free, '127.0.0.1', () => resolve()));
    };
    try {
      const session = await new Ssh2Client(creds({ hostKeys: { 'box-1': hostFingerprint }, connectRetryMs: 1 }), sleep).connect({ ...host(), port: free });
      try {
        expect((await session.exec('true')).stdout).toBe('ran:true:');
      } finally {
        await session.close();
      }
    } finally {
      await new Promise<void>((resolve) => (relay ? relay.close(() => resolve()) : resolve()));
    }
  });

  it('does not try a refused login again', async () => {
    const waits: number[] = [];
    const client = new Ssh2Client(creds({ privateKey: keys.stranger.private, hostKeys: { 'box-1': hostFingerprint } }), async (ms) => void waits.push(ms));
    await expect(client.connect(host())).rejects.toMatchObject({ code: 'deploy.ssh.connect' });
    expect(waits).toEqual([]);
  });
});

describe('Ssh2Client against an in-process ssh2 server', () => {
  it('runs a command with stdin and returns stdout, stderr and the exit code', async () => {
    const session = await new Ssh2Client(creds({ hostKeys: { 'box-1': hostFingerprint } })).connect(host());
    try {
      expect(await session.exec('uname -a', { stdin: 'hello' })).toEqual({ code: 3, stdout: 'ran:uname -a:hello', stderr: 'warn' });
      expect(await session.exec('true')).toMatchObject({ code: 3, stdout: 'ran:true:' });
      await writeRemote(session, '/srv/app/.env', 'A=1\n', 'box-1');
    } finally {
      await session.close();
    }
  });

  it('gives each chunk of stdout and stderr to onOutput as it arrives', async () => {
    const session = await new Ssh2Client(creds({ hostKeys: { 'box-1': hostFingerprint } })).connect(host());
    open.push(session);
    const got = { stdout: '', stderr: '' };
    await session.exec('migrate', { onOutput: (text, stream) => void (got[stream] += text) });
    expect(got).toEqual({ stdout: 'ran:migrate:', stderr: 'warn' });
  });

  it('refuses a host key that does not match hostKeys', async () => {
    const wrong = `SHA256:${'A'.repeat(43)}`;
    await expect(new Ssh2Client(creds({ hostKeys: { '127.0.0.1': wrong } })).connect(host())).rejects.toMatchObject({ code: 'deploy.ssh.host-key' });
  });

  it('refuses an unknown host key unless acceptUnknownHostKeys is set', async () => {
    await expect(new Ssh2Client(creds()).connect(host())).rejects.toMatchObject({ code: 'deploy.ssh.host-key', message: expect.stringContaining(hostFingerprint) });
    const session = await new Ssh2Client(creds({ acceptUnknownHostKeys: true })).connect(host());
    open.push(session);
  });

  it('a refused login is deploy.ssh.connect, and the message holds no key', async () => {
    const err = await new Ssh2Client(creds({ privateKey: keys.stranger.private, hostKeys: { 'box-1': hostFingerprint } })).connect(host()).then(
      () => undefined,
      (e: unknown) => e as Error & { code: string },
    );
    expect(err?.code).toBe('deploy.ssh.connect');
    expect(err?.message).not.toContain('PRIVATE KEY');
  });

  it('a write that the host refuses throws deploy.ssh.write with the path only', async () => {
    const failing = { exec: async () => ({ code: 1, stdout: '', stderr: 'Permission denied' }), close: async () => undefined };
    await expect(writeRemote(failing, '/root/x', 'secret-value', 'box-1')).rejects.toMatchObject({ code: 'deploy.ssh.write', message: expect.not.stringContaining('secret-value') });
  });
});
