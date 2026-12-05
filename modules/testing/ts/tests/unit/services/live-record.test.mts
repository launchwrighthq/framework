import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeClock } from '../../../src/services/fake-clock.mts';
import { liveRecorder } from '../../../src/services/live-record.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

const SECRET = 'sk_test_51abcdefghijklmnop';

function provider(): typeof fetch {
  return async (input) => {
    const url = new Request(input).url;
    return new Response(JSON.stringify({ id: 're_1', url }), { status: 200, headers: { 'content-type': 'application/json', 'x-request-id': 'req_9' } });
  };
}

describe('liveRecorder', () => {
  it('writes the redacted exchanges of a live run with --record', async () => {
    const root = await tmpDir();
    await writeFile(join(root, 'env.toml'), '[keys.STRIPE_KEY]\nsecret = true\n');
    const keys = join(root, 'keys.env');
    await writeFile(keys, `STRIPE_KEY=${SECRET}\n`);
    const env = { LW_TEST_RECORD_HTTP: '1', LW_TEST_LIVE_ENV: keys };
    const rec = liveRecorder('stripe', 'refund-partial', { root, keys: ['STRIPE_KEY'], env, fetch: provider(), clock: fakeClock('2026-11-11T00:00:00Z') });
    await rec.fetch(`https://api.stripe.com/v1/refunds?key=${SECRET}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'amount=500' });
    const file = await rec.save();
    expect(file).toBe(join(root, 'fixtures', 'http', 'stripe', 'refund-partial.json'));
    const text = await readFile(file as string, 'utf8');
    expect(text).not.toContain(SECRET);
    expect(JSON.parse(text)).toMatchObject({
      format: 1,
      driver: 'stripe',
      recorded: '2026-11-11',
      exchanges: [{ request: { method: 'POST', url: 'https://api.stripe.com/v1/refunds?key=<redacted:STRIPE_KEY>', body: 'amount=500' }, response: { status: 200, headers: { 'content-type': 'application/json' } } }],
    });
  });

  it('redacts the keys of the live env file when the worker env holds none', async () => {
    const root = await tmpDir();
    await writeFile(join(root, 'env.toml'), '[keys.STRIPE_KEY]\nsecret = true\n');
    const keys = join(root, 'keys.env');
    await writeFile(keys, `STRIPE_KEY=${SECRET}\n`);
    const env = { LW_TEST_RECORD_HTTP: '1', LW_TEST_LIVE_ENV: keys };
    const rec = liveRecorder('stripe', 'charge', { root, keys: ['STRIPE_KEY'], env, fetch: provider(), clock: fakeClock() });
    await rec.fetch('https://api.stripe.com/v1/charges', { method: 'POST', headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' }, body: JSON.stringify({ key: SECRET }) });
    const text = await readFile((await rec.save()) as string, 'utf8');
    expect(text).not.toContain(SECRET);
    expect(text).toContain('<redacted:STRIPE_KEY>');
  });

  it('redacts a live key when the root has no env.toml', async () => {
    const root = await tmpDir();
    const keys = join(root, 'keys.env');
    await writeFile(keys, `STRIPE_KEY=${SECRET}\n`);
    const env = { LW_TEST_RECORD_HTTP: '1', LW_TEST_LIVE_ENV: keys };
    const rec = liveRecorder('stripe', 'charge', { root, keys: ['STRIPE_KEY'], env, fetch: provider(), clock: fakeClock() });
    await rec.fetch('https://api.stripe.com/v1/charges', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: SECRET }) });
    const text = await readFile((await rec.save()) as string, 'utf8');
    expect(text).not.toContain(SECRET);
    expect(text).toContain('<redacted:STRIPE_KEY>');
  });

  it.for(['[keys.STRIPE_KEY]\nsecret = false\n', '[keys.OTHER_KEY]\nsecret = true\n'])('redacts a live key that env.toml does not mark secret: %s', async (toml) => {
    const root = await tmpDir();
    await writeFile(join(root, 'env.toml'), toml);
    const keys = join(root, 'keys.env');
    await writeFile(keys, `STRIPE_KEY=${SECRET}\n`);
    const env = { LW_TEST_RECORD_HTTP: '1', LW_TEST_LIVE_ENV: keys };
    const rec = liveRecorder('stripe', 'charge', { root, keys: ['STRIPE_KEY'], env, fetch: provider(), clock: fakeClock() });
    await rec.fetch('https://api.stripe.com/v1/charges', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: SECRET }) });
    const text = await readFile((await rec.save()) as string, 'utf8');
    expect(text).not.toContain(SECRET);
    expect(text).toContain('<redacted:STRIPE_KEY>');
  });

  it('refuses to record when the live env file is missing and the root has no env.toml', async () => {
    const root = await tmpDir();
    const env = { LW_TEST_RECORD_HTTP: '1', LW_TEST_LIVE_ENV: join(root, 'absent.env'), STRIPE_KEY: SECRET };
    const rec = liveRecorder('stripe', 'charge', { root, keys: ['STRIPE_KEY'], env, fetch: provider(), clock: fakeClock() });
    await rec.fetch('https://api.stripe.com/v1/charges');
    await expect(rec.save()).rejects.toMatchObject({ code: 'testing.http', message: expect.stringContaining('STRIPE_KEY') });
    expect(existsSync(join(root, 'fixtures', 'http', 'stripe', 'charge.json'))).toBe(false);
  });

  it('refuses to record when the live env file has no value for a live key', async () => {
    const root = await tmpDir();
    const keys = join(root, 'keys.env');
    await writeFile(keys, 'OTHER_KEY=other\n');
    const env = { LW_TEST_RECORD_HTTP: '1', LW_TEST_LIVE_ENV: keys };
    const rec = liveRecorder('stripe', 'charge', { root, keys: ['STRIPE_KEY'], env, fetch: provider(), clock: fakeClock() });
    await rec.fetch('https://api.stripe.com/v1/charges');
    await expect(rec.save()).rejects.toMatchObject({ code: 'testing.http', message: expect.stringContaining('STRIPE_KEY') });
    expect(existsSync(join(root, 'fixtures', 'http', 'stripe', 'charge.json'))).toBe(false);
  });

  it('refuses to record when env.toml names a secret and no source holds a value', async () => {
    const root = await tmpDir();
    await writeFile(join(root, 'env.toml'), '[keys.STRIPE_KEY]\nsecret = true\n');
    const env = { LW_TEST_RECORD_HTTP: '1', LW_TEST_LIVE_ENV: join(root, 'absent.env') };
    const rec = liveRecorder('stripe', 'charge', { root, keys: ['STRIPE_KEY'], env, fetch: provider(), clock: fakeClock() });
    await rec.fetch('https://api.stripe.com/v1/charges');
    await expect(rec.save()).rejects.toMatchObject({ code: 'testing.http', message: expect.stringContaining('STRIPE_KEY') });
    expect(existsSync(join(root, 'fixtures', 'http', 'stripe', 'charge.json'))).toBe(false);
  });

  it('passes the calls through and writes nothing without --record', async () => {
    const root = await tmpDir();
    const inner = provider();
    const rec = liveRecorder('stripe', 'refund-partial', { root, keys: ['STRIPE_KEY'], env: {}, fetch: inner, clock: fakeClock() });
    expect(rec.fetch).toBe(inner);
    expect(await rec.save()).toBeNull();
  });
});
