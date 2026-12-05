// The package root exports the helpers that the probes of the module use, so a project probe
// that `extend()` adds reads a supplier with the same body reader, default fetch and balance reading.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { balanceReading, type FetchLike, globalFetch, type JsonRequest, money, readBody, requestJson } from '../../src/index.mts';

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise((done) => server!.close(done));
  server = undefined;
});

/** A fetch that answers every request with `body` as JSON. */
function answering(body: unknown): FetchLike {
  return async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

/** The probe of a project supplier, built only from root exports. */
async function projectProbe(fetchFn: FetchLike, floor: number) {
  const req: JsonRequest = { url: 'https://api.supplier.invalid/v1/balance', headers: { authorization: 'Bearer test-key' } };
  const { body } = await requestJson(fetchFn, 'status', 'supplier', req);
  const read = readBody(z.object({ balance: z.string() }), body, 'status', 'supplier', 'balance');
  return balanceReading(money(read.balance, 'USD'), floor);
}

describe('the probe helpers of the package root', () => {
  it('builds a project probe reading from requestJson, readBody and balanceReading', async () => {
    expect(await projectProbe(answering({ balance: '12.50' }), 20)).toEqual({
      ok: false,
      balance: { minor: 1250, currency: 'USD' },
      detail: '12.50 USD left, below the floor of 20',
    });
  });

  it('refuses an unreadable body with ops.status.read and no value of the body', async () => {
    const err = await projectProbe(answering({ balance: 1250, token: 'body-secret' }), 20).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'ops.status.read', message: 'supplier: unreadable balance body (at balance)' });
    expect(String((err as Error).message)).not.toContain('body-secret');
  });

  it('returns a redirect from globalFetch without following it', async () => {
    server = createServer((_req, res) => {
      res.writeHead(302, { location: 'http://127.0.0.1:9/elsewhere' });
      res.end();
    });
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    const res = await globalFetch(`http://127.0.0.1:${port}/balance`, { method: 'GET', headers: {} });
    expect([res.status, res.headers.get('location')]).toEqual([302, 'http://127.0.0.1:9/elsewhere']);
  });
});
