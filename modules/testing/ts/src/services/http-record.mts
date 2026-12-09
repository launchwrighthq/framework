import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { type Clock, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { parse as parseToml } from 'smol-toml';

/** One request and its answer in the recorded HTTP format. */
export interface HttpExchange {
  request: { method: string; url: string; headers: Record<string, string>; body?: string | object | undefined };
  response: { status: number; headers: Record<string, string>; body?: string | object | undefined };
}

/** One recorded HTTP file. TS and Python read the same files. */
export interface HttpRecording {
  format: 1;
  driver: string;
  recorded: string;
  exchanges: HttpExchange[];
}

/** A secret from `env.toml` and its value at record time. */
export interface Secret {
  key: string;
  value: string;
}

const body = z.union([z.string(), z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional();
const headers = z.record(z.string(), z.string());
const recordingSchema = z.object({
  format: z.literal(1),
  driver: z.string().min(1),
  recorded: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  exchanges: z.array(
    z.object({
      request: z.object({ method: z.string().min(1), url: z.string().url(), headers, body }),
      response: z.object({ status: z.number().int(), headers, body }),
    }),
  ),
});

/** Headers that a recording keeps: these two and every provider version header (`*-version`). */
export function keepsHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === 'content-type' || lower === 'idempotency-key' || lower.endsWith('-version');
}

function pathOf(file: string | URL): string {
  return file instanceof URL ? fileURLToPath(file) : file;
}

function parseRecording(text: string, path: string): HttpRecording {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    throw new LaunchwrightError('testing.http', `${path} is not JSON. Record it again with lw test --live <provider> --record.`, { cause });
  }
  const result = recordingSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new LaunchwrightError('testing.http', `${path} is not a recorded HTTP file of format 1: ${problems}`, { context: { path } });
  }
  return result.data as HttpRecording;
}

export async function readRecording(file: string | URL): Promise<HttpRecording> {
  const path = pathOf(file);
  return parseRecording(await readFile(path, 'utf8'), path);
}

export function readRecordingSync(file: string | URL): HttpRecording {
  const path = pathOf(file);
  return parseRecording(readFileSync(path, 'utf8'), path);
}

/** The keys that `env.toml` marks `secret = true`. */
export async function secretKeys(file: string): Promise<string[]> {
  const doc = parseToml(await readFile(file, 'utf8')) as { keys?: Record<string, { secret?: boolean }> };
  return Object.entries(doc.keys ?? {})
    .filter(([, spec]) => spec.secret === true)
    .map(([key]) => key);
}

/** The keys that `env.toml` marks `secret = true`, with their values from `env`. Empty values are left out. */
export async function secretsFromEnvToml(file: string, env: Record<string, string | undefined>): Promise<Secret[]> {
  return (await secretKeys(file)).filter((key) => (env[key] ?? '') !== '').map((key) => ({ key, value: env[key] as string }));
}

/** Characters of a base64 group that a prefix of 0, 1 or 2 bytes influences. */
const PREFIX_CHARS = [0, 2, 3];

/**
 * The base64 and base64url text of `value` at each of the 3 byte offsets inside a longer run,
 * without the characters that the bytes before and after it influence. A match needs no run
 * alignment, so `base64('x' + secret + 'y')` and `Basic base64('user:' + secret)` hold one.
 */
export function base64Fragments(value: string): string[] {
  const out: string[] = [];
  for (const [offset, start] of PREFIX_CHARS.entries()) {
    const bytes = Buffer.concat([Buffer.alloc(offset, 'x'), Buffer.from(value)]);
    const text = bytes.toString('base64').replace(/=+$/, '');
    const fragment = text.slice(start, bytes.length % 3 === 0 ? text.length : text.length - 1);
    if (fragment === '') continue;
    out.push(fragment, fragment.replaceAll('+', '-').replaceAll('/', '_'));
  }
  return out;
}

/**
 * The forms in which a secret value can appear in a recording: raw, URL-encoded, form-encoded,
 * JSON-escaped, and base64 or base64url at any byte offset. Longer forms come first, so a
 * replace never leaves a part behind.
 */
export function secretVariants(value: string): string[] {
  const form = new URLSearchParams({ v: value }).toString().slice(2);
  const forms = [value, encodeURIComponent(value), form, JSON.stringify(value).slice(1, -1), Buffer.from(value).toString('base64'), ...base64Fragments(value)];
  return [...new Set(forms)].filter((v) => v !== '').sort((a, b) => b.length - a.length);
}

/** Runs of base64 text, standard or URL-safe, long enough to hold a credential. */
const BASE64_RUN = /[A-Za-z0-9+/_-]{8,}={0,2}/g;

function decodesToSecret(run: string, value: string): boolean {
  const decoded = Buffer.from(run.replaceAll('-', '+').replaceAll('_', '/'), 'base64').toString('utf8');
  return decoded.includes(`:${value}`) || decoded.includes(value);
}

/** Replaces every form of every secret in `text` with `<redacted:KEY>`, base64 runs that decode to one included. */
export function redactText(text: string, secrets: Secret[]): string {
  let out = text;
  for (const s of secrets.filter((x) => x.value !== '')) {
    const mark = `<redacted:${s.key}>`;
    out = out.replace(BASE64_RUN, (run) => (decodesToSecret(run, s.value) ? mark : run));
    for (const variant of secretVariants(s.value)) out = out.replaceAll(variant, mark);
  }
  return out;
}

/** The keys of the secrets that `text` still holds in any form. */
export function leakedKeys(text: string, secrets: Secret[]): string[] {
  return secrets
    .filter((s) => s.value !== '')
    .filter((s) => secretVariants(s.value).some((v) => text.includes(v)) || (text.match(BASE64_RUN) ?? []).some((run) => decodesToSecret(run, s.value)))
    .map((s) => s.key);
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

function redactSecrets(value: unknown, secrets: Secret[]): unknown {
  if (typeof value === 'string') return redactText(value, secrets);
  if (Array.isArray(value)) return value.map((v) => redactSecrets(v, secrets));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactSecrets(v, secrets)]));
  }
  return value;
}

function redactHeaders(headers: Record<string, string>, secrets: Secret[]): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, redactText(v, secrets)]));
}

/** Replaces each secret value in the URLs, the kept headers and the bodies with `<redacted:KEY>`. */
export function redactRecording(recording: HttpRecording, secrets: Secret[]): HttpRecording {
  const redact = <B,>(b: B): B => (b === undefined ? b : (redactSecrets(b, secrets) as B));
  return {
    ...recording,
    exchanges: recording.exchanges.map((e) => ({
      request: { ...e.request, url: redactText(e.request.url, secrets), headers: redactHeaders(e.request.headers, secrets), body: redact(e.request.body) },
      response: { ...e.response, headers: redactHeaders(e.response.headers, secrets), body: redact(e.response.body) },
    })),
  };
}

/** Writes a recording. It refuses a file whose text still holds a secret in any form and names the key. */
export async function writeRecording(path: string, recording: HttpRecording, secrets: Secret[]): Promise<void> {
  const text = `${JSON.stringify(recording, null, 2)}\n`;
  // The file text escapes each quote and backslash once more, so each string value is checked as it is too.
  const leaked = [...new Set([text, ...strings(recording)].flatMap((t) => leakedKeys(t, secrets)))];
  if (leaked.length > 0) {
    throw new LaunchwrightError('testing.http', `The recording for ${path} still holds the value of ${leaked.join(', ')}. Nothing was written. Pass it through redactRecording first.`, {
      context: { path, keys: leaked },
    });
  }
  await writeFile(path, text);
}

function keptHeaders(source: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  source.forEach((value, name) => {
    if (keepsHeader(name)) out[name] = value;
  });
  return out;
}

function bodyOf(text: string, contentType: string | null): string | object | undefined {
  if (text === '') return undefined;
  if (contentType?.includes('json')) {
    try {
      return JSON.parse(text) as object;
    } catch (cause) {
      throw new LaunchwrightError('testing.http', `A body with content-type ${contentType} is not JSON.`, { cause });
    }
  }
  return text;
}

/**
 * Wraps a real `fetch` and keeps each exchange in the recorded HTTP format. Only the allow-listed
 * headers stay. Pass the result through `redactRecording` and `writeRecording`.
 */
export function recordExchanges(driver: string, inner: typeof fetch, clock: Clock): { fetch: typeof fetch; recording(): HttpRecording } {
  const exchanges: HttpExchange[] = [];
  const recordingFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const requestText = await request.clone().text();
    const response = await inner(request);
    const responseText = await response.clone().text();
    const requestBody = bodyOf(requestText, request.headers.get('content-type'));
    const responseBody = bodyOf(responseText, response.headers.get('content-type'));
    exchanges.push({
      request: {
        method: request.method,
        url: request.url,
        headers: keptHeaders(request.headers),
        ...(requestBody === undefined ? {} : { body: requestBody }),
      },
      response: {
        status: response.status,
        headers: keptHeaders(response.headers),
        ...(responseBody === undefined ? {} : { body: responseBody }),
      },
    });
    return response;
  };
  return {
    fetch: recordingFetch,
    recording: () => ({ format: 1, driver, recorded: clock.date().toISOString().slice(0, 10), exchanges: [...exchanges] }),
  };
}
