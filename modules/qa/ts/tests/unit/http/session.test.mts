// The loopback GET of the persona sign-in check: it gives up after the timeout of
// config `qa.sessionCheckTimeoutMs`.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { qaConfig } from '../../../src/config.mts';
import { loopbackGet } from '../../../src/http/session.mts';

let server: Server | undefined;

/** A loopback server that holds each request open and never answers. */
async function silentServer(): Promise<string> {
  server = createServer(() => undefined);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/me`;
}

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

describe('loopbackGet', () => {
  it('fails after config qa.sessionCheckTimeoutMs when the route does not answer', async () => {
    const { sessionCheckTimeoutMs } = qaConfig.parse({ sessionCheckTimeoutMs: 50 });
    const url = await silentServer();
    await expect(loopbackGet(url, {}, sessionCheckTimeoutMs)).rejects.toThrow('no answer in 50 ms');
  });
});
