// Replays recorded HTTP exchanges. The TS and the Python tests read the same fixture files.
import { readFileSync } from 'node:fs';

/**
 * One recorded exchange. `match` picks the request: the method, the end of the URL path, the host
 * when given, and a text that the body must contain (a JSON body as sent, or the text fields of a form).
 * `response` gives `json`, `sse` (the raw event stream text), `text` or `base64` (binary).
 */
export interface RecordedExchange {
  name?: string;
  match: { method: string; path: string; bodyIncludes?: string; host?: string };
  response: { status: number; headers?: Record<string, string>; json?: unknown; sse?: string; text?: string; base64?: string };
}

/** One request that the replay received. */
export interface ReplayedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  /** The body as text: JSON as sent, or `name=value` lines of the text fields of a form. */
  body: string;
  /** The parsed JSON body, when the body is JSON. */
  json?: any;
}

export interface Replay {
  fetch: typeof fetch;
  /** Every request, in order. */
  requests: ReplayedRequest[];
}

/** Reads a fixture file: a JSON array of recorded exchanges. */
export function loadExchanges(path: string): RecordedExchange[] {
  return JSON.parse(readFileSync(path, 'utf8')) as RecordedExchange[];
}

async function bodyText(body: unknown): Promise<string> {
  if (body === undefined || body === null) return '';
  if (typeof body === 'string') return body;
  if (body instanceof FormData) {
    const lines: string[] = [];
    for (const [name, value] of body.entries()) lines.push(typeof value === 'string' ? `${name}=${value}` : `${name}=<file ${value.size} bytes>`);
    return lines.join('\n');
  }
  if (body instanceof Uint8Array || body instanceof ArrayBuffer) return new TextDecoder().decode(body);
  if (body instanceof ReadableStream) return await new Response(body).text();
  return String(body);
}

function headersOf(h: RequestInit['headers']): Record<string, string> {
  const out: Record<string, string> = {};
  // A Headers object of another realm (the SDK's) has forEach but copies as an empty record.
  const each = h && typeof (h as Headers).forEach === 'function' ? (h as Headers) : new Headers(h ?? {});
  each.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

/** A fetch that answers from the recorded exchanges. A request that no exchange matches throws. */
export function replay(exchanges: RecordedExchange[]): Replay {
  const requests: ReplayedRequest[] = [];
  const doFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : undefined;
    const url = req ? req.url : String(input);
    const method = (init?.method ?? req?.method ?? 'GET').toUpperCase();
    const body = await bodyText(init?.body ?? (req ? await req.text() : undefined));
    const headers = headersOf(init?.headers ?? req?.headers);
    // A form or a binary body has no JSON content type: `body` holds its text.
    const json: unknown = body && (headers['content-type'] ?? '').includes('json') ? JSON.parse(body) : undefined;
    requests.push({ method, url, headers, body, ...(json === undefined ? {} : { json }) });
    const { pathname: path, host } = new URL(url);
    const hit = exchanges.find(
      (e) =>
        e.match.method.toUpperCase() === method &&
        path.endsWith(e.match.path) &&
        (!e.match.host || e.match.host === host) &&
        (!e.match.bodyIncludes || body.includes(e.match.bodyIncludes)),
    );
    if (!hit) throw new Error(`no recorded exchange matches ${method} ${path} (body starts: ${body.slice(0, 120)})`);
    const r = hit.response;
    const contentType = r.sse !== undefined ? 'text/event-stream' : r.base64 !== undefined ? 'application/octet-stream' : r.json !== undefined ? 'application/json' : 'text/plain';
    const payload = r.sse ?? (r.base64 !== undefined ? Buffer.from(r.base64, 'base64') : r.json !== undefined ? JSON.stringify(r.json) : (r.text ?? ''));
    return new Response(payload, { status: r.status, headers: { 'content-type': contentType, ...r.headers } });
  };
  return { fetch: doFetch as typeof fetch, requests };
}
