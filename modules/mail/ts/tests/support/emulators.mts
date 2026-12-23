// Stand-ins for the provider APIs. Each one answers from the recorded fixtures in tests/fixtures,
// keeps the state that the contract needs, and records each request.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'fixtures');

export function fixture<T = any>(path: string): T {
  return JSON.parse(readFileSync(join(FIXTURES, path), 'utf8')) as T;
}

export const MAILGUN = fixture('mailgun/responses.json');
export const RESEND = fixture('resend/responses.json');
export const RAPIDMAIL = fixture('rapidmail/responses.json');

/** One request that an emulator got. `form` holds the multipart fields, `json` a JSON body. */
export interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  json?: any;
  form?: Array<[string, string | { filename: string; type: string; text: string }]>;
}

type Answer = { status: number; body?: unknown; text?: string };

function respond(a: Answer): Response {
  const text = a.text ?? (a.body === undefined ? '' : JSON.stringify(a.body));
  return new Response(text === '' ? null : text, { status: a.status, headers: { 'content-type': a.text ? 'text/plain' : 'application/json' } });
}

async function record(input: Parameters<typeof globalThis.fetch>[0], init: RequestInit | undefined, calls: Call[]): Promise<Call> {
  const headers: Record<string, string> = {};
  new Headers(init?.headers).forEach((v, k) => {
    headers[k] = v;
  });
  const call: Call = { method: init?.method ?? 'GET', url: String(input), headers };
  if (init?.body instanceof FormData) {
    call.form = [];
    for (const [k, v] of init.body.entries()) {
      call.form.push([k, typeof v === 'string' ? v : { filename: v.name, type: v.type, text: await v.text() }]);
    }
  } else if (typeof init?.body === 'string') {
    call.json = JSON.parse(init.body);
  }
  calls.push(call);
  return call;
}

/** Mailgun `POST /v3/<domain>/messages`. A wrong key gets the recorded 401, and a `to` of `refuse` the recorded 400. */
export function emulateMailgun(opts: { apiKey: string; domain: string; host?: string; answer?: Answer; refuse?: string }) {
  const calls: Call[] = [];
  let n = 0;
  const fetchFn = (async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
    const call = await record(input, init, calls);
    const url = new URL(call.url);
    if (`${url.origin}` !== (opts.host ?? 'https://api.mailgun.net') || url.pathname !== `/v3/${opts.domain}/messages`) return respond({ status: 404, text: 'Not Found' });
    if (call.headers.authorization !== `Basic ${Buffer.from(`api:${opts.apiKey}`).toString('base64')}`) return respond(MAILGUN.unauthorized);
    if (opts.answer) return respond(opts.answer);
    if (call.form?.some(([name, value]) => name === 'to' && value === opts.refuse)) return respond(MAILGUN.badTo);
    n += 1;
    const body = { ...MAILGUN.send.body, id: MAILGUN.send.body.id.replace('.1.', `.${n}.`) };
    return respond({ status: MAILGUN.send.status, body });
  }) as typeof globalThis.fetch;
  return { fetch: fetchFn, calls };
}

/** Resend `POST /emails`, with `Idempotency-Key`. A `to` of `refuse` gets the recorded 422. */
export function emulateResend(opts: { apiKey: string; answer?: Answer; refuse?: string }) {
  const calls: Call[] = [];
  const keys = new Map<string, string>();
  let n = 0;
  const fetchFn = (async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
    const call = await record(input, init, calls);
    if (call.url !== 'https://api.resend.com/emails' || call.method !== 'POST') return respond({ status: 404, body: { statusCode: 404, name: 'not_found', message: 'Not found' } });
    if (call.headers.authorization !== `Bearer ${opts.apiKey}`) return respond(RESEND.unauthorized);
    if (opts.answer) return respond(opts.answer);
    if (call.json.to.includes(opts.refuse)) return respond(RESEND.validation);
    const key = call.headers['idempotency-key'];
    if (key && keys.has(key)) return respond({ status: 200, body: { id: keys.get(key) } });
    n += 1;
    const id = RESEND.send.body.id.replace(/.{4}$/, String(n).padStart(4, '0'));
    if (key) keys.set(key, id);
    return respond({ status: 200, body: { id } });
  }) as typeof globalThis.fetch;
  return { fetch: fetchFn, calls };
}

/** One recorded answer of `GET /v1/emails/:id`: the email detail with the status and events of `name`. */
export function rapidmailStatus(name: 'emailQueued' | 'emailAccepted' | 'emailFailed'): Answer {
  return { status: 200, body: { ...RAPIDMAIL.emailDetail, ...RAPIDMAIL[name] } };
}

/** rapidmail.work: `POST /v1/emails` (with `Idempotency-Key`) and `GET /v1/emails/:id`. */
export function emulateRapidmail(opts: { apiKey: string; answer?: Answer; statuses?: Answer[] }) {
  // The answers of `GET /v1/emails/:id`, one per read; the last one repeats. Default: queued.
  const statuses = [...(opts.statuses ?? [rapidmailStatus('emailQueued')])];
  const calls: Call[] = [];
  const keys = new Map<string, string>();
  let sent = 0;
  const fetchFn = (async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
    const call = await record(input, init, calls);
    const url = new URL(call.url);
    if (url.origin !== 'https://api.rapidmail.work') return respond({ status: 404, body: { error: { code: 'not_found', message: 'no route' } } });
    if (call.headers.authorization !== `Bearer ${opts.apiKey}`) return respond({ status: 401, body: { error: { code: 'unauthorized', message: 'bad key' } } });
    const path = url.pathname;
    if (call.method === 'POST' && path === '/v1/emails') {
      if (opts.answer) return respond(opts.answer);
      const key = call.headers['idempotency-key'];
      if (key && keys.has(key)) return respond({ status: 200, body: { id: keys.get(key) } });
      sent += 1;
      const id = `${RAPIDMAIL.send.body.id.slice(0, -2)}${String(sent).padStart(2, '0')}`;
      if (key) keys.set(key, id);
      return respond({ status: 200, body: { id } });
    }
    const email = /^\/v1\/emails\/([^/]+)$/.exec(path);
    if (call.method === 'GET' && email) {
      const answer = statuses.length > 1 ? statuses.shift()! : statuses[0]!;
      if (answer.status !== 200) return respond(answer);
      return respond({ status: 200, body: { ...(answer.body as object), id: decodeURIComponent(email[1]!) } });
    }
    return respond({ status: 404, body: { error: { code: 'not_found', message: 'no route' } } });
  }) as typeof globalThis.fetch;
  return { fetch: fetchFn, calls };
}
