import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { join } from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { localAccessPaths, localAccessProgram, programConfig } from '../../../src/services/local-access-api.mts';
import { makeMachine } from '../../support/local-access.mts';
import { testCertificate } from '../../support/local-access-certificate.mts';
import { BIN } from '../../support/stubs.mts';

const NAME = 'shop-bench.tailnet.test';
const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const children: ChildProcess[] = [];
const servers: http.Server[] = [];
// The HTTP server does not close a socket after its upgrade, so the teardown ends each one.
const upgraded: Duplex[] = [];

afterEach(async () => {
  await Promise.all(
    children.splice(0).map(
      (child) =>
        new Promise((resolve) => {
          child.once('exit', resolve);
          child.kill('SIGKILL');
        }),
    ),
  );
  for (const socket of upgraded.splice(0)) socket.destroy();
  await Promise.all(
    servers.splice(0).map((server) => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    }),
  );
});

/** The one text frame of a websocket stream, or undefined while bytes are missing. Payloads here are under 126 bytes. */
function textFrame(bytes: Buffer): string | undefined {
  if (bytes.length < 2) return undefined;
  const length = (bytes[1] as number) & 0x7f;
  const masked = ((bytes[1] as number) & 0x80) !== 0;
  const start = masked ? 6 : 2;
  if (bytes.length < start + length) return undefined;
  const payload = Buffer.from(bytes.subarray(start, start + length));
  if (masked) payload.forEach((byte, i) => (payload[i] = byte ^ (bytes[2 + (i % 4)] as number)));
  return payload.toString();
}

/** A dev server on a free port of 127.0.0.1: it answers HTTP with the Host header, and echoes each websocket text frame. */
async function devServer(): Promise<number> {
  const server = http.createServer((req, res) => res.end(`dev server for ${req.headers.host} at ${req.url}`));
  server.on('upgrade', (req, socket) => {
    upgraded.push(socket);
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}${WEBSOCKET_GUID}`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let received = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      received = Buffer.concat([received, chunk]);
      const text = textFrame(received);
      if (text !== undefined) socket.write(Buffer.concat([Buffer.from([0x81, Buffer.byteLength(text)]), Buffer.from(text)]));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

interface Program {
  port: number;
  ca: string;
  /** Sets the Serve handler of the instance on the port of the program, or none. */
  serve(target: number | undefined): Promise<void>;
}

/**
 * Starts the program file with the stub `tailscale` on a free port of 127.0.0.1. The certificate
 * of the instance is in place, because the stub has no `cert` command.
 */
async function startProgram(): Promise<Program> {
  const dir = await tmpDir();
  const paths = localAccessPaths('linux', dir);
  const endpoint = join(dir, 'state', 'shop', 'tailscaled.sock');
  const serveFile = join(dir, 'serve.json');
  const certificate = testCertificate(NAME);
  await mkdir(join(dir, 'state', 'shop'), { recursive: true });
  await mkdir(paths.certDir);
  // The stub answers for a socket file that holds this word, as for a daemon that lw did not start.
  await writeFile(endpoint, 'external');
  await writeFile(join(paths.certDir, `${NAME}.crt`), certificate.cert);
  await writeFile(join(paths.certDir, `${NAME}.key`), certificate.key);
  await writeFile(serveFile, '{}');
  await writeFile(paths.config, programConfig(join(BIN, 'tailscale'), paths, makeMachine('linux'), [{ name: 'shop', dnsName: NAME, endpoint }]));
  const child = spawn(process.execPath, [fileURLToPath(localAccessProgram()), '--config', paths.config, '--listen', '127.0.0.1:0'], {
    env: { ...process.env, STUB_SERVE_FILE: serveFile },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  const port = await new Promise<number>((resolve, reject) => {
    let out = '';
    let err = '';
    child.stderr?.on('data', (chunk) => (err += chunk));
    child.stdout?.on('data', (chunk) => {
      out += chunk;
      const listens = /listens on 127\.0\.0\.1:(\d+)/.exec(out);
      if (listens) resolve(Number(listens[1]));
    });
    child.once('exit', (code) => reject(new Error(`the program ended with code ${code}: ${err}`)));
  });
  const serve = async (target: number | undefined): Promise<void> => {
    const web = target === undefined ? {} : { Web: { [`${NAME}:${port}`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${target}` } } } } };
    await writeFile(serveFile, JSON.stringify(web));
  };
  return { port, ca: certificate.cert, serve };
}

/** One HTTPS request to the program for the DNS name of the instance. The client checks the certificate. */
function get(program: Program, path: string): Promise<{ status: number | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    const request = https.get({ host: '127.0.0.1', port: program.port, path, servername: NAME, ca: program.ca, headers: { host: NAME }, agent: false }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    request.on('error', reject);
  });
}

/** Opens a websocket through the program, sends one text frame and resolves with the frame that comes back. */
function websocketEcho(program: Program, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: '127.0.0.1', port: program.port, servername: NAME, ca: program.ca });
    let received = Buffer.alloc(0);
    let open = false;
    socket.on('error', reject);
    socket.on('secureConnect', () => {
      socket.write(`GET /live HTTP/1.1\r\nHost: ${NAME}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    });
    socket.on('data', (chunk) => {
      received = Buffer.concat([received, chunk]);
      const end = received.indexOf('\r\n\r\n');
      if (!open && end >= 0) {
        if (!received.toString().startsWith('HTTP/1.1 101 ')) return reject(new Error(`no upgrade: ${received.toString()}`));
        open = true;
        received = received.subarray(end + 4);
        // A client frame carries a mask. This one is four zero bytes, so the payload stays as it is.
        socket.write(Buffer.concat([Buffer.from([0x81, 0x80 | Buffer.byteLength(text), 0, 0, 0, 0]), Buffer.from(text)]));
      }
      const frame = open ? textFrame(received) : undefined;
      if (frame !== undefined) {
        socket.destroy();
        resolve(frame);
      }
    });
  });
}

describe('the local access program', () => {
  it('sends an HTTPS request for the DNS name of an instance to the target of its Serve handler', async () => {
    const program = await startProgram();
    await program.serve(await devServer());
    expect(await get(program, '/cart?step=2')).toEqual({ status: 200, body: `dev server for ${NAME} at /cart?step=2` });
  });

  it('passes a websocket in both directions', async () => {
    const program = await startProgram();
    await program.serve(await devServer());
    expect(await websocketEcho(program, 'ping from the phone')).toBe('ping from the phone');
  });

  it('answers 502 with the instance name when the port has no Serve handler', async () => {
    const program = await startProgram();
    await program.serve(undefined);
    expect(await get(program, '/')).toEqual({ status: 502, body: `local access: the instance shop has no Serve handler on port ${program.port}. Start its dev run.\n` });
  });

  it('answers 502 with the instance name when no program listens on the target port', async () => {
    const program = await startProgram();
    const target = await devServer();
    await new Promise((resolve) => servers[0]?.close(resolve));
    await program.serve(target);
    expect(await get(program, '/')).toEqual({ status: 502, body: `local access: the instance shop has a Serve handler for port ${target}, and no program listens there. Start its dev run.\n` });
  });

  it('refuses the handshake for a server name that no instance has', async () => {
    const program = await startProgram();
    const failure = await new Promise<Error>((resolve, reject) => {
      const socket = tls.connect({ host: '127.0.0.1', port: program.port, servername: 'other-bench.tailnet.test', ca: program.ca });
      socket.on('secureConnect', () => reject(new Error('the handshake passed')));
      socket.on('error', resolve);
      socket.on('close', () => resolve(new Error('closed')));
    });
    expect(failure).toBeInstanceOf(Error);
  });
});
