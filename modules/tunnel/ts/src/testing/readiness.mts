// A recorded DoH resolver and a loopback HTTP stub for the readiness check. The check
// then runs in full in a test: DoH query, pinned request, retry, and no socket leaves this machine.
import { createServer, request as httpRequest, type Server } from 'node:http';
import { type AddressInfo, Socket } from 'node:net';
import type { PinnedRequest, ReadinessDeps } from '../services/readiness.mts';

/**
 * The JSON that `https://dns.google/resolve?name=<name>&type=A` gives for a name with one A record,
 * with the name and the address as placeholders.
 */
const RECORDED_A = {
  Status: 0,
  TC: false,
  RD: true,
  RA: true,
  AD: false,
  CD: false,
  Question: [{ name: '{name}.', type: 1 }],
  Answer: [{ name: '{name}.', type: 1, TTL: 300, data: '{address}' }],
};

/** The same answer for a name that does not exist yet (a fresh quick tunnel name). */
const RECORDED_NXDOMAIN = {
  Status: 3,
  TC: false,
  RD: true,
  RA: true,
  AD: false,
  CD: false,
  Question: [{ name: '{name}.', type: 1 }],
  Authority: [{ name: 'trycloudflare.com.', type: 6, TTL: 1800, data: 'ns1.example.net. hostmaster.example.net. 1 10000 2400 604800 1800' }],
};

function fill(template: object, vars: Record<string, string>): string {
  let text = JSON.stringify(template);
  for (const [k, v] of Object.entries(vars)) text = text.split(`{${k}}`).join(v);
  return text;
}

export interface ReadinessStubOptions {
  /** DoH answers NXDOMAIN to the first N queries of each name. Default 0. */
  nxdomainFirst?: number;
  /** The stub answers 530 to the first N requests of each host. Default 0. */
  failFirst?: number;
  /** Every request gets this status; the URL then never becomes ready. */
  always?: number;
  /**
   * The first N requests of each host fail as on a host with no route to the pinned address: the
   * socket gets `connect ENETUNREACH <address>:<port>` after the lookup. Default 0.
   */
  unreachableFirst?: number;
}

/** A loopback stub of every tunnel URL, the recorded resolver in front of it, and a fake clock. */
export interface ReadinessStub {
  /** The deps to give a tool driver: `{ readiness: stub.deps }`. */
  deps: ReadinessDeps;
  /** Each DoH query: the name and the type. */
  queries: Array<{ name: string; type: string }>;
  /**
   * Each request that the check sent: the Host header, the address that the lookup pinned, and the
   * `family` and `autoSelectFamily` options of the request.
   */
  requests: Array<{ host: string; pinned: string; family: number | undefined; autoSelectFamily: boolean | undefined }>;
  /** The time of the fake clock in ms. Each `clock.sleep` moves it. */
  now(): number;
  close(): Promise<void>;
}

/**
 * Starts the stub on 127.0.0.1 with port 0. The resolver gives 127.0.0.1 for every name. Each
 * request goes to the stub with the Host header of the tunnel URL, and `requests` keeps the address
 * that the lookup pinned. `clock.sleep` moves the fake clock and does not wait.
 */
export async function readinessStub(opts: ReadinessStubOptions = {}): Promise<ReadinessStub> {
  const queries: ReadinessStub['queries'] = [];
  const requests: ReadinessStub['requests'] = [];
  const seenNames = new Map<string, number>();
  const seenHosts = new Map<string, number>();
  const server: Server = createServer((req, res) => {
    const host = req.headers.host ?? '';
    const n = (seenHosts.get(host) ?? 0) + 1;
    seenHosts.set(host, n);
    const status = opts.always ?? (n <= (opts.failFirst ?? 0) ? 530 : 200);
    res.writeHead(status, { 'content-type': 'text/plain', connection: 'close' });
    res.end(status === 200 ? 'ok' : 'error 1033');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  let clock = 0;

  const fetchDoh = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const name = url.searchParams.get('name') ?? '';
    const type = url.searchParams.get('type') ?? 'A';
    queries.push({ name, type });
    const n = (seenNames.get(name) ?? 0) + 1;
    seenNames.set(name, n);
    const nx = n <= (opts.nxdomainFirst ?? 0) || type !== 'A';
    const body = fill(nx ? RECORDED_NXDOMAIN : RECORDED_A, { name, address: '127.0.0.1' });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/dns-json' } });
  }) as typeof fetch;

  const seenRequests = new Map<string, number>();
  const request: PinnedRequest = (options, onResponse) => {
    const hostHeader = options.port === 443 ? String(options.hostname) : `${String(options.hostname)}:${String(options.port)}`;
    const record: ReadinessStub['requests'][number] = { host: hostHeader, pinned: '', family: options.family, autoSelectFamily: options.autoSelectFamily };
    requests.push(record);
    const n = (seenRequests.get(hostHeader) ?? 0) + 1;
    seenRequests.set(hostHeader, n);
    const lookup = (onAddress: (address: string) => void): void => {
      options.lookup?.(String(options.hostname), { family: options.family }, (err, address) => {
        if (err) throw err;
        record.pinned = typeof address === 'string' ? address : (address[0]?.address ?? '');
        onAddress(record.pinned);
      });
    };
    const base = { host: '127.0.0.1', port, path: options.path ?? '/', method: options.method ?? 'GET', headers: { ...(options.headers as Record<string, string>), host: hostHeader } };
    if (n > (opts.unreachableFirst ?? 0)) {
      lookup(() => undefined);
      return httpRequest({ ...base, agent: false }, onResponse);
    }
    // As net.connect does: the socket is connecting (the request queues its writes), the lookup
    // gives the address, then the connect fails and the socket emits the error. With a lookup that
    // calls back at once, the error comes before the request listens on the socket.
    return httpRequest(
      {
        ...base,
        createConnection: () => {
          const socket = Object.assign(new Socket(), { connecting: true });
          lookup((address) => {
            socket.destroy(Object.assign(new Error(`connect ENETUNREACH ${address}:${String(options.port)}`), { code: 'ENETUNREACH' }));
          });
          return socket;
        },
      },
      onResponse,
    );
  };

  return {
    deps: {
      fetch: fetchDoh,
      request,
      clock: {
        now: () => clock,
        date: () => new Date(clock),
        sleep: async (ms) => {
          clock += ms;
        },
      },
    },
    queries,
    requests,
    now: () => clock,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
