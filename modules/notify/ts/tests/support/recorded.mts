// A fetch that answers from fixtures/<provider>/responses.json and records each request.
import { createECDH, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import webpush from 'web-push';
import type { ContractAnswer, ContractHooks } from '../../src/testing/index.mts';

interface Fixture {
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
  bytes: Uint8Array | undefined;
}

export interface Recorded {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  requests: RecordedRequest[];
  /** The next request gets this fixture, or `unreachable` (a thrown TypeError). */
  next(name: string): void;
  /** Contract hooks over this stub. */
  hooks(address: string, extra?: Partial<ContractHooks>): ContractHooks;
}

export function fixtures(provider: string): Record<string, Fixture> {
  return JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', provider, 'responses.json'), 'utf8')) as Record<string, Fixture>;
}

export function recorded(provider: string): Recorded {
  const data = fixtures(provider);
  const queue: string[] = [];
  const requests: RecordedRequest[] = [];
  const fetchFn = async (url: string, init: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    for (const [k, v] of new Headers(init.headers).entries()) headers[k] = v;
    const raw = init.body;
    const bytes = raw instanceof Uint8Array ? raw : undefined;
    requests.push({ url, method: init.method ?? 'GET', headers, body: typeof raw === 'string' ? raw : bytes ? Buffer.from(bytes).toString('base64') : '', bytes });
    const name = queue.shift() ?? 'ok';
    if (name === 'unreachable') throw new TypeError('fetch failed');
    const f = data[name];
    if (!f) throw new Error(`no fixture ${provider}/${name}`);
    const body = typeof f.body === 'string' ? f.body : JSON.stringify(f.body);
    return new Response(f.status === 204 ? null : body, { status: f.status, headers: f.headers ?? {} });
  };
  return {
    fetch: fetchFn,
    requests,
    next: (name) => void queue.push(name),
    hooks(address, extra = {}) {
      return {
        address,
        next: (answer: ContractAnswer) => {
          queue.push(answer);
          return true;
        },
        requests: () => requests.map((r) => `${r.url} ${r.body}`),
        ...extra,
      };
    },
  };
}

/** A browser push subscription with real P-256 keys, and VAPID keys, for the webpush driver. */
export function pushKeys(endpoint = 'https://fcm.googleapis.com/fcm/send/contract-device-1') {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const subscription = {
    endpoint,
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
  };
  const vapid = webpush.generateVAPIDKeys();
  return { subscription, vapid: { subject: 'mailto:ops@example.com', publicKey: vapid.publicKey, privateKey: vapid.privateKey } };
}
