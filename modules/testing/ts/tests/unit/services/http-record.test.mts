import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type HttpRecording,
  readRecording,
  recordExchanges,
  redactRecording,
  secretsFromEnvToml,
  writeRecording,
} from '../../../src/services/http-record.mts';
import { fakeClock } from '../../../src/services/fake-clock.mts';
import { sweep } from '../../../src/services/sweep.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

const SECRET = 'sk_test_51abcdefSECRET';

const ENV_TOML = `[keys.STRIPE_KEY]
type = "string"
secret = true
block = "Payments"
summary = "Stripe key"

[keys.APP_URL]
type = "url"
secret = false
block = "App"
summary = "Public URL"
`;

function recording(body: unknown, url = 'https://api.example.com/v1/charges'): HttpRecording {
  return {
    format: 1,
    driver: 'example',
    recorded: '2026-11-11',
    exchanges: [
      {
        request: { method: 'POST', url, headers: { 'content-type': 'application/json' }, body: body as object },
        response: { status: 200, headers: { 'content-type': 'application/json' }, body: { ok: true } },
      },
    ],
  };
}

describe('http-record', () => {
  it('reads the shared example recording', async () => {
    const rec = await readRecording(new URL('../../../../fixtures/http/example/refund-partial.json', import.meta.url));
    expect(rec.driver).toBe('example');
    expect(rec.exchanges).toHaveLength(2);
  });

  it('refuses a recording with an unknown format', async () => {
    const dir = await tmpDir();
    const file = join(dir, 'bad.json');
    await writeFile(file, JSON.stringify({ format: 2, driver: 'x', recorded: '2026-11-11', exchanges: [] }));
    await expect(readRecording(file)).rejects.toThrow(expect.objectContaining({ code: 'testing.http' }));
  });

  it('reads the secrets of an env.toml with their values', async () => {
    const dir = await tmpDir();
    const file = join(dir, 'env.toml');
    await writeFile(file, ENV_TOML);
    expect(await secretsFromEnvToml(file, { STRIPE_KEY: SECRET, APP_URL: 'https://x.test' })).toEqual([
      { key: 'STRIPE_KEY', value: SECRET },
    ]);
  });

  it('redacts and refuses every encoding of a secret in a URL, a body and a kept header', async () => {
    const value = 'ab+c/d=e"f';
    const secrets = [{ key: 'API_KEY', value }];
    const encodings: Record<string, string> = {
      raw: value,
      url: encodeURIComponent(value),
      form: new URLSearchParams({ v: value }).toString().slice(2),
      json: JSON.stringify(value).slice(1, -1),
      basic: `Basic ${Buffer.from(`user:${value}`).toString('base64')}`,
    };
    const rows = Object.entries(encodings).flatMap(([encoding, text]) =>
      (['url', 'body', 'header'] as const).map((place) => ({ encoding, place, text })),
    );
    expect(rows).toHaveLength(15);
    const dir = await tmpDir();
    await sweep(rows, async ({ encoding, place, text }) => {
      const rec: HttpRecording = {
        format: 1,
        driver: 'example',
        recorded: '2026-11-11',
        exchanges: [
          {
            request: {
              method: 'POST',
              url: place === 'url' ? `https://api.example.com/v1/x?k=${text}` : 'https://api.example.com/v1/x',
              headers: place === 'header' ? { 'idempotency-key': text } : {},
              body: place === 'body' ? `token=${text}` : '',
            },
            response: { status: 200, headers: {}, body: { ok: true } },
          },
        ],
      };
      const file = join(dir, `${encoding}-${place}.json`);
      await expect(writeRecording(file, rec, secrets)).rejects.toThrow(expect.objectContaining({ code: 'testing.http' }));
      await writeRecording(file, redactRecording(rec, secrets), secrets);
      const written = await readFile(file, 'utf8');
      expect(written).toContain('<redacted:API_KEY>');
      for (const form of Object.values(encodings)) expect(written).not.toContain(form);
    });
  });

  it('redacts and refuses a base64 secret at any byte offset inside a longer run', async () => {
    const value = 'ab+c/d=e"f';
    const secrets = [{ key: 'API_KEY', value }];
    const runs = {
      offset0: Buffer.from(`xyz${value}y`).toString('base64'),
      offset1: Buffer.from(`x${value}y`).toString('base64'),
      offset2: Buffer.from(`xx${value}`).toString('base64'),
    };
    const rows = Object.entries(runs).flatMap(([offset, std]) =>
      (['base64', 'base64url'] as const).flatMap((alphabet) =>
        (['url', 'body', 'header'] as const).map((place) => ({
          offset,
          alphabet,
          place,
          // A leading 'k' moves the start of the base64 run one character before the encoding.
          text: `k${alphabet === 'base64' ? std : std.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`,
        })),
      ),
    );
    expect(rows).toHaveLength(18);
    const dir = await tmpDir();
    await sweep(rows, async ({ offset, alphabet, place, text }) => {
      const rec: HttpRecording = {
        format: 1,
        driver: 'example',
        recorded: '2026-11-11',
        exchanges: [
          {
            request: {
              method: 'POST',
              url: place === 'url' ? `https://api.example.com/v1/x?t=${text}` : 'https://api.example.com/v1/x',
              headers: place === 'header' ? { 'idempotency-key': text } : {},
              body: place === 'body' ? `token=${text}` : '',
            },
            response: { status: 200, headers: {}, body: { ok: true } },
          },
        ],
      };
      const file = join(dir, `${offset}-${alphabet}-${place}.json`);
      await expect(writeRecording(file, rec, secrets)).rejects.toThrow(expect.objectContaining({ code: 'testing.http' }));
      await writeRecording(file, redactRecording(rec, secrets), secrets);
      const written = await readFile(file, 'utf8');
      expect(written).toContain('<redacted:API_KEY>');
      expect(written).not.toContain(text);
    });
  });

  it('writes no secret value', async () => {
    const dir = await tmpDir();
    const file = join(dir, 'charge.json');
    const secrets = [{ key: 'STRIPE_KEY', value: SECRET }];
    const redacted = redactRecording(recording({ key: SECRET, note: `token ${SECRET}` }), secrets);
    await writeRecording(file, redacted, secrets);
    const text = await readFile(file, 'utf8');
    expect(text).not.toContain(SECRET);
    expect(JSON.parse(text).exchanges[0].request.body).toEqual({ key: '<redacted:STRIPE_KEY>', note: 'token <redacted:STRIPE_KEY>' });
  });

  it('refuses a file that still holds a secret value', async () => {
    const dir = await tmpDir();
    const secrets = [{ key: 'STRIPE_KEY', value: SECRET }];
    const leaking = recording({}, `https://api.example.com/v1/charges?key=${SECRET}`);
    await expect(writeRecording(join(dir, 'leak.json'), leaking, secrets)).rejects.toThrow(
      expect.objectContaining({ code: 'testing.http', message: expect.stringContaining('STRIPE_KEY') }),
    );
    expect(redactRecording(leaking, secrets).exchanges[0]?.request.url).toBe('https://api.example.com/v1/charges?key=<redacted:STRIPE_KEY>');
  });

  it('keeps only the allow-listed headers', async () => {
    const inner: typeof fetch = async () =>
      new Response('{"id":"ch_1"}', {
        status: 201,
        headers: { 'content-type': 'application/json', 'set-cookie': 'session=1', 'stripe-version': '2026-01-01' },
      });
    const recorder = recordExchanges('example', inner, fakeClock('2026-11-11T09:30:00Z'));
    await recorder.fetch('https://api.example.com/v1/charges', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}`, 'idempotency-key': 'k1', 'content-type': 'application/json', 'x-trace': 't' },
      body: '{"amount":500}',
    });
    const rec = recorder.recording();
    expect(rec.recorded).toBe('2026-11-11');
    expect(rec.exchanges[0]?.request.headers).toEqual({ 'content-type': 'application/json', 'idempotency-key': 'k1' });
    expect(rec.exchanges[0]?.request.body).toEqual({ amount: 500 });
    expect(rec.exchanges[0]?.response).toEqual({
      status: 201,
      headers: { 'content-type': 'application/json', 'stripe-version': '2026-01-01' },
      body: { id: 'ch_1' },
    });
  });
});
