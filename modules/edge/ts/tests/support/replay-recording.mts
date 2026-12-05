// Records the cases of a contract suite on a real provider and writes them as the replay fixture
// `fixtures/replay/<provider>/<capability>.json` that the contract test reads.
import { writeFile } from 'node:fs/promises';
import { systemClock } from '@launchwrighthq/kernel';
import type { ContractCase } from '@launchwrighthq/kernel/testing';
import { type HttpExchange, recordExchanges, redactRecording } from '@launchwrighthq/testing';
import type { RecordedExchange, RecordedRequest, RecordedResponse, ReplayFile } from '../../src/testing/index.mts';
import { recorded } from './providers.mts';

export interface ContractRecording<D> {
  provider: 'cloudflare' | 'bunny';
  capability: string;
  cases: ReadonlyArray<ContractCase<D>>;
  make(fetchFn: typeof fetch): D;
  /** The secret live keys by name. No value of them may reach the fixture. */
  secrets: Record<string, string>;
  /** Live values and the fixture values that replace them, for example an account id. */
  replace: ReadonlyArray<[string, string]>;
  /** The response fields that the fixture keeps. Every other field of a response object goes. */
  fields: readonly string[];
  /** Response fields that hold a secret, and the fixture value of each. */
  scrub: Record<string, string>;
  /** The file of the live test, named in `source`. */
  test: string;
  /** True under `lw test --record` (`LW_TEST_RECORD_HTTP=1`). */
  record: boolean;
}

function keep(value: unknown, fields: ReadonlySet<string>, scrub: Record<string, string>): unknown {
  if (Array.isArray(value)) return value.map((v) => keep(v, fields, scrub));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k]) => fields.has(k))
      .map(([k, v]) => [k, Object.hasOwn(scrub, k) ? scrub[k] : keep(v, fields, scrub)]),
  );
}

/** The parts of a multipart body as substrings: each `name="..."` and each line of a part. */
function partsOf(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/\r?\n--/)) {
    const name = /name="[^"]+"/.exec(part)?.[0];
    if (name === undefined) continue;
    const content = part.split(/\r?\n\r?\n/).slice(1).join('\n\n');
    out.push(name, ...content.split(/\r?\n/).filter((l) => l.trim() !== '' && !l.startsWith('--')));
  }
  return out;
}

function requestOf(e: HttpExchange): RecordedRequest {
  const out: RecordedRequest = { method: e.request.method, url: e.request.url };
  const body = e.request.body;
  if (typeof body === 'object') out.body = body;
  else if (typeof body === 'string' && body.includes('Content-Disposition: form-data')) out.bodyContains = partsOf(body);
  else if (typeof body === 'string') out.bodyText = body;
  return out;
}

function responseOf(e: HttpExchange, fields: ReadonlySet<string>, scrub: Record<string, string>): RecordedResponse {
  const body = e.response.body;
  if (body === undefined) return { status: e.response.status };
  return typeof body === 'string' ? { status: e.response.status, bodyText: body } : { status: e.response.status, body: keep(body, fields, scrub) };
}

/**
 * Runs each case on a driver whose fetch reaches the provider. With `record`, it writes the
 * exchanges as the replay fixture and returns its path. Without it, it writes nothing.
 */
export async function recordContract<D>(opts: ContractRecording<D>): Promise<string | null> {
  const recordings: Record<string, HttpExchange[]> = {};
  for (const c of opts.cases) {
    const recorder = recordExchanges(opts.provider, globalThis.fetch, systemClock);
    await c.run(opts.make(recorder.fetch));
    recordings[c.name] = recorder.recording().exchanges;
  }
  if (!opts.record) return null;
  const secrets = Object.entries(opts.secrets).map(([key, value]) => ({ key, value }));
  const fields = new Set(opts.fields);
  const cases: Record<string, RecordedExchange[]> = {};
  for (const [name, exchanges] of Object.entries(recordings)) {
    if (exchanges.length === 0) continue;
    const redacted = redactRecording({ format: 1, driver: opts.provider, recorded: '2000-01-01', exchanges }, secrets).exchanges;
    cases[name] = redacted.map((e) => ({ request: requestOf(e), response: responseOf(e, fields, opts.scrub) }));
  }
  const day = systemClock.date().toISOString().slice(0, 10);
  const file: ReplayFile = { source: `Recorded from ${opts.provider} by ${opts.test} on ${day}. Live ids are replaced with the fixture config.`, cases };
  let text = `${JSON.stringify(file, null, 2)}\n`;
  for (const [live, fixture] of opts.replace) text = text.replaceAll(live, fixture);
  const leaked = secrets.filter((s) => text.includes(s.value)).map((s) => s.key);
  if (leaked.length > 0) throw new Error(`The recording still holds the value of ${leaked.join(', ')}. Nothing was written.`);
  const path = recorded(opts.provider, opts.capability);
  await writeFile(path, text);
  return path;
}
