import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { createQueueTestDb } from '@launchwrighthq/queue/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { hmacSha256, hmacSha256Hex, lwSignature, lwSignatureHeader, receiveInbound, signLw, standardWebhooks, verifyInbound } from '../../../src/index.mts';

/** The databases that a test opens. afterEach closes them, also when the test fails. */
const opened: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  for (const db of opened.splice(0)) await db.close();
});
function track<T extends { close(): Promise<void> }>(db: T): T {
  opened.push(db);
  return db;
}

const SECRET = 'lwsec_test-secret';
const NOW = 1_800_000_000;
const NOW_MS = NOW * 1000;
const enc = (s: string) => new TextEncoder().encode(s);

/** A body as a sender writes it: spacing, key order and a non-ASCII character that JSON.stringify writes another way. */
const RAW = '{ "type": "order.paid",\n  "data": { "amount": 1000, "note": "caf\\u00e9" } }';
/** The same JSON after a parse and a serialise: the bytes differ. */
const RESERIALISED = JSON.stringify(JSON.parse(RAW));

function code(fn: () => unknown): string | undefined {
  try {
    fn();
    return undefined;
  } catch (e) {
    if (e instanceof LaunchwrightError) return e.code;
    throw e;
  }
}

function standardHeaders(secret: string, id: string, ts: number, body: string): Record<string, string> {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const sig = createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64');
  return { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': `v1,${sig}` };
}

/** The headers of one Lw delivery: the signature and the signed delivery id. */
function lwHeaders(t: number, id: string, body: string | Uint8Array, secret = SECRET): Record<string, string> {
  return { 'lw-signature': lwSignatureHeader(secret, t, id, body), 'lw-delivery': id };
}

describe('A body re-serialised from parsed JSON fails', () => {
  it('fails the lwSignature check for the re-serialised body', () => {
    const headers = lwHeaders(NOW, 'd1', RAW);
    expect(verifyInbound(enc(RAW), headers, lwSignature(SECRET), { now: NOW_MS }).text()).toBe(RAW);
    expect(RESERIALISED).not.toBe(RAW);
    expect(code(() => verifyInbound(enc(RESERIALISED), headers, lwSignature(SECRET), { now: NOW_MS }))).toBe('webhooks.inbound.signature');
  });

  it('fails the hmacSha256Hex check for the re-serialised body', () => {
    const headers = { 'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(RAW).digest('hex')}` };
    expect(verifyInbound(enc(RAW), headers, hmacSha256Hex('x-hub-signature-256', SECRET)).json()).toEqual(JSON.parse(RAW));
    expect(code(() => verifyInbound(enc(RESERIALISED), headers, hmacSha256Hex('x-hub-signature-256', SECRET)))).toBe('webhooks.inbound.signature');
  });

  it('fails the standardWebhooks check for the re-serialised body', () => {
    const secret = `whsec_${Buffer.alloc(24, 3).toString('base64')}`;
    const headers = standardHeaders(secret, 'msg_1', NOW, RAW);
    expect(verifyInbound(enc(RAW), headers, standardWebhooks(secret), { now: NOW_MS }).id).toBe('msg_1');
    expect(code(() => verifyInbound(enc(RESERIALISED), headers, standardWebhooks(secret), { now: NOW_MS }))).toBe('webhooks.inbound.signature');
  });

  it('refuses a string or a parsed object instead of the raw bytes', () => {
    const headers = lwHeaders(NOW, 'd1', RAW);
    expect(code(() => verifyInbound(RAW as unknown as Uint8Array, headers, lwSignature(SECRET), { now: NOW_MS }))).toBe('webhooks.inbound.body');
    expect(code(() => verifyInbound(JSON.parse(RAW) as Uint8Array, headers, lwSignature(SECRET), { now: NOW_MS }))).toBe('webhooks.inbound.body');
  });
});

describe('lwSignature', () => {
  const body = enc('{"id":"e1"}');

  it('accepts a body signed within the tolerance and gives the delivery id, the timestamp and the dedupe key', () => {
    const headers = new Headers({ 'Lw-Signature': lwSignatureHeader(SECRET, NOW - 299, 'del-1', body), 'Lw-Delivery': 'del-1' });
    const v = verifyInbound(body, headers, lwSignature(SECRET), { now: NOW_MS });
    expect(v).toMatchObject({ id: 'del-1', timestamp: NOW - 299, dedupeKey: 'del-1' });
  });

  it('signs the string <t>.<delivery id>.<body>', () => {
    const expected = createHmac('sha256', SECRET).update(`${NOW}.del-1.`).update(body).digest('hex');
    expect(signLw(SECRET, NOW, 'del-1', body)).toBe(expected);
    expect(lwSignatureHeader(SECRET, NOW, 'del-1', body)).toBe(`t=${NOW},v2=${expected}`);
    expect(code(() => signLw(SECRET, NOW, 'a.b', body))).toBe('webhooks.signature.delivery');
    expect(code(() => signLw(SECRET, NOW, '', body))).toBe('webhooks.signature.delivery');
  });

  it('refuses a signed request replayed with another delivery id', () => {
    const headers = { ...lwHeaders(NOW, 'del-1', body), 'lw-delivery': 'del-2' };
    expect(code(() => verifyInbound(body, headers, lwSignature(SECRET), { now: NOW_MS }))).toBe('webhooks.inbound.signature');
  });

  it('refuses the old v1 scheme, which signed no delivery id', () => {
    const v1 = createHmac('sha256', SECRET).update(`${NOW}.`).update(body).digest('hex');
    const headers = { 'lw-signature': `t=${NOW},v1=${v1}`, 'lw-delivery': 'del-1' };
    expect(code(() => verifyInbound(body, headers, lwSignature(SECRET), { now: NOW_MS }))).toBe('webhooks.inbound.header');
  });

  it('refuses a missing or malformed delivery id', () => {
    const signature = lwSignatureHeader(SECRET, NOW, 'del-1', body);
    expect(code(() => verifyInbound(body, { 'lw-signature': signature }, lwSignature(SECRET), { now: NOW_MS }))).toBe('webhooks.inbound.header');
    expect(code(() => verifyInbound(body, { 'lw-signature': signature, 'lw-delivery': 'del.1' }, lwSignature(SECRET), { now: NOW_MS }))).toBe(
      'webhooks.inbound.header',
    );
  });

  it('refuses a timestamp outside the tolerance, before or after now', () => {
    for (const t of [NOW - 301, NOW + 301]) {
      expect(code(() => verifyInbound(body, lwHeaders(t, 'd1', body), lwSignature(SECRET), { now: NOW_MS }))).toBe('webhooks.inbound.timestamp');
    }
    expect(code(() => verifyInbound(body, lwHeaders(NOW - 50, 'd1', body), lwSignature(SECRET, 30), { now: NOW_MS }))).toBe('webhooks.inbound.timestamp');
  });

  it('refuses a timestamp that the signature does not cover', () => {
    const headers = lwHeaders(NOW - 1000, 'd1', body);
    headers['lw-signature'] = (headers['lw-signature'] as string).replace(`t=${NOW - 1000}`, `t=${NOW}`);
    expect(code(() => verifyInbound(body, headers, lwSignature(SECRET), { now: NOW_MS }))).toBe('webhooks.inbound.signature');
  });

  it('refuses a wrong secret, and accepts any one of several v2 entries', () => {
    const good = lwSignatureHeader(SECRET, NOW, 'd1', body);
    const other = lwSignatureHeader('lwsec_other', NOW, 'd1', body);
    expect(code(() => verifyInbound(body, { 'lw-signature': other, 'lw-delivery': 'd1' }, lwSignature(SECRET), { now: NOW_MS }))).toBe(
      'webhooks.inbound.signature',
    );
    const both = `${other},v2=${good.split('v2=')[1]}`;
    expect(verifyInbound(body, { 'lw-signature': both, 'lw-delivery': 'd1' }, lwSignature(SECRET), { now: NOW_MS }).timestamp).toBe(NOW);
  });

  it('refuses a missing or malformed header', () => {
    expect(code(() => verifyInbound(body, {}, lwSignature(SECRET), { now: NOW_MS }))).toBe('webhooks.inbound.header');
    expect(code(() => verifyInbound(body, { 'lw-signature': 'v2=abc', 'lw-delivery': 'd1' }, lwSignature(SECRET), { now: NOW_MS }))).toBe(
      'webhooks.inbound.header',
    );
    expect(code(() => verifyInbound(body, { 'lw-signature': 't=abc,v2=abc', 'lw-delivery': 'd1' }, lwSignature(SECRET), { now: NOW_MS }))).toBe(
      'webhooks.inbound.timestamp',
    );
  });

  it('puts no secret or signature value in the error', () => {
    const headers = lwHeaders(NOW, 'd1', body, 'lwsec_other');
    let caught: unknown;
    try {
      verifyInbound(body, headers, lwSignature(SECRET), { now: NOW_MS });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(LaunchwrightError);
    const text = JSON.stringify({ m: (caught as Error).message, c: (caught as LaunchwrightError).context });
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain((headers['lw-signature'] as string).split('v2=')[1]);
  });
});

describe('hmacSha256Hex', () => {
  const body = enc('payload');
  const hex = createHmac('sha256', SECRET).update('payload').digest('hex');

  it('accepts the hex with or without the sha256= prefix, in any case, and gives the id header as a label', () => {
    for (const value of [hex, `sha256=${hex}`, hex.toUpperCase()]) {
      const v = verifyInbound(body, { 'x-sig': value, 'x-id': 'evt_9' }, hmacSha256Hex('x-sig', SECRET, { idHeader: 'x-id' }));
      expect(v.id).toBe('evt_9');
      expect(v.dedupeKey).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
  });

  it('refuses a missing header and a wrong secret', () => {
    expect(code(() => verifyInbound(body, {}, hmacSha256Hex('x-sig', SECRET)))).toBe('webhooks.inbound.header');
    expect(code(() => verifyInbound(body, { 'x-sig': hex }, hmacSha256Hex('x-sig', 'other')))).toBe('webhooks.inbound.signature');
  });
});

describe('hmacSha256', () => {
  const body = enc('payload');
  const base64 = createHmac('sha256', SECRET).update('payload').digest('base64');
  const hex = createHmac('sha256', SECRET).update('payload').digest('hex');

  it('accepts a base64 signature with or without the sha256= prefix and gives the id label', () => {
    const verifier = hmacSha256('x-signature', SECRET, { encoding: 'base64', idHeader: 'x-id' });
    expect(verifier.name).toBe('hmac-sha256-base64');
    for (const value of [base64, `sha256=${base64}`, ` ${base64} `]) {
      const v = verifyInbound(body, { 'x-signature': value, 'x-id': 'evt_3' }, verifier);
      expect(v).toMatchObject({ id: 'evt_3', dedupeKey: `sha256:${createHash('sha256').update(base64).digest('hex')}` });
    }
  });

  it('refuses a base64 signature in another case, in hex, or of another body', () => {
    const verifier = hmacSha256('x-signature', SECRET, { encoding: 'base64' });
    for (const value of [base64.toLowerCase(), hex]) {
      expect(code(() => verifyInbound(body, { 'x-signature': value }, verifier))).toBe('webhooks.inbound.signature');
    }
    expect(code(() => verifyInbound(enc('other'), { 'x-signature': base64 }, verifier))).toBe('webhooks.inbound.signature');
    expect(code(() => verifyInbound(body, {}, verifier))).toBe('webhooks.inbound.header');
  });

  it('checks hex by default with the dedupe key of hmacSha256Hex', () => {
    const verifier = hmacSha256('x-sig', SECRET);
    expect(verifier.name).toBe('hmac-sha256-hex');
    const v = verifyInbound(body, { 'x-sig': `sha256=${hex.toUpperCase()}` }, verifier);
    expect(v.dedupeKey).toBe(verifyInbound(body, { 'x-sig': hex }, hmacSha256Hex('x-sig', SECRET)).dedupeKey);
    expect(code(() => verifyInbound(body, { 'x-sig': base64 }, verifier))).toBe('webhooks.inbound.signature');
  });

  it('refuses an empty secret when it builds the verifier', () => {
    expect(code(() => hmacSha256('x-sig', '', { encoding: 'base64' }))).toBe('webhooks.inbound.secret');
  });
});

describe('standardWebhooks', () => {
  it('passes the test vector of the Standard Webhooks specification', () => {
    const verifier = standardWebhooks('whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw');
    const headers = {
      'webhook-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek',
      'webhook-timestamp': '1614265330',
      'webhook-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
    };
    const v = verifyInbound(enc('{"test": 2432232314}'), headers, verifier, { now: 1614265330 * 1000 });
    expect(v).toMatchObject({ id: 'msg_p5jXN8AQM9LWM0D4loKWxJek', timestamp: 1614265330, dedupeKey: 'msg_p5jXN8AQM9LWM0D4loKWxJek' });
  });

  it('reads the svix- headers, takes several signatures, and checks the tolerance', () => {
    const secret = `whsec_${Buffer.alloc(32, 5).toString('base64')}`;
    const h = standardHeaders(secret, 'msg_2', NOW, 'x');
    const svix = { 'svix-id': 'msg_2', 'svix-timestamp': String(NOW), 'svix-signature': `v1,AAAA ${h['webhook-signature']}` };
    expect(verifyInbound(enc('x'), svix, standardWebhooks(secret), { now: NOW_MS }).id).toBe('msg_2');
    expect(code(() => verifyInbound(enc('x'), svix, standardWebhooks(secret), { now: (NOW + 301) * 1000 }))).toBe('webhooks.inbound.timestamp');
    expect(code(() => verifyInbound(enc('x'), { 'webhook-id': 'msg_2' }, standardWebhooks(secret), { now: NOW_MS }))).toBe('webhooks.inbound.header');
  });

  it('refuses a signature made with another id', () => {
    const secret = `whsec_${Buffer.alloc(32, 5).toString('base64')}`;
    const h = { ...standardHeaders(secret, 'msg_a', NOW, 'x'), 'webhook-id': 'msg_b' };
    expect(code(() => verifyInbound(enc('x'), h, standardWebhooks(secret), { now: NOW_MS }))).toBe('webhooks.inbound.signature');
  });
});

describe('receiveInbound', () => {
  it('verifies, then dedupes on the signed delivery id', async () => {
    const db = track(await createQueueTestDb());
    const body = enc('{"n":1}');
    const headers = lwHeaders(NOW, 'del-42', body);
    const first = await receiveInbound(db, 'partner', body, headers, lwSignature(SECRET), { now: NOW_MS });
    expect(first).toMatchObject({ id: 'del-42', dedupeKey: 'del-42', duplicate: false });
    expect(first.json()).toEqual({ n: 1 });
    expect((await receiveInbound(db, 'partner', body, headers, lwSignature(SECRET), { now: NOW_MS })).duplicate).toBe(true);
    expect((await receiveInbound(db, 'other', body, headers, lwSignature(SECRET), { now: NOW_MS })).duplicate).toBe(false);
    await expect(receiveInbound(db, 'partner', enc('{"n":2}'), headers, lwSignature(SECRET), { now: NOW_MS })).rejects.toThrow(
      expect.objectContaining({ code: 'webhooks.inbound.signature' }),
    );
  });

  it('treats a replay of the same signed request with another id header as a duplicate', async () => {
    const db = track(await createQueueTestDb());
    const body = enc('{"n":1}');
    const sig = createHmac('sha256', SECRET).update(body).digest('hex');
    const verifier = hmacSha256Hex('x-sig', SECRET, { idHeader: 'x-id' });
    const first = await receiveInbound(db, 'gh', body, { 'x-sig': sig, 'x-id': 'evt_1' }, verifier);
    expect(first).toMatchObject({ id: 'evt_1', duplicate: false });
    const replay = await receiveInbound(db, 'gh', body, { 'x-sig': sig, 'x-id': 'evt_2' }, verifier);
    expect(replay).toMatchObject({ id: 'evt_2', dedupeKey: first.dedupeKey, duplicate: true });
    await expect(receiveInbound(db, 'partner', body, { ...lwHeaders(NOW, 'del-1', body), 'lw-delivery': 'del-2' }, lwSignature(SECRET), { now: NOW_MS })).rejects.toThrow(
      expect.objectContaining({ code: 'webhooks.inbound.signature' }),
    );
  });

  it('dedupes a scheme without an id on the signature', async () => {
    const db = track(await createQueueTestDb());
    const body = enc('x');
    const headers = { 'x-sig': createHmac('sha256', SECRET).update('x').digest('hex') };
    expect((await receiveInbound(db, 'gh', body, headers, hmacSha256Hex('x-sig', SECRET))).duplicate).toBe(false);
    expect((await receiveInbound(db, 'gh', body, headers, hmacSha256Hex('x-sig', SECRET))).duplicate).toBe(true);
  });

  it('needs a verifier that gives a dedupe key', async () => {
    const db = track(await createQueueTestDb());
    const unsigned = { name: 'id-only', verify: () => ({ ok: true as const, id: 'evt_1' }) };
    await expect(receiveInbound(db, 'custom', enc('x'), {}, unsigned)).rejects.toThrow(expect.objectContaining({ code: 'webhooks.inbound.id' }));
  });
});

interface StandardVectors {
  message: { id: string; body: string; nowSec: number; toleranceSec: number; secret: string };
  timestamps: { ts: string; signature: string; timestamp?: number; reason?: string }[];
  secrets: { secret: string; ok?: true; code?: string }[];
  secretSignature: string;
}

/** The vectors that the Python `standard_webhooks` reads too. */
const VECTORS = JSON.parse(readFileSync(new URL('../../../../../../contracts/drift/standard-webhooks.json', import.meta.url), 'utf8')) as StandardVectors;

describe('standardWebhooks drift vectors', () => {
  const { message } = VECTORS;
  const verifyAt = (secret: string, ts: string, signature: string) =>
    standardWebhooks(secret, message.toleranceSec).verify({
      body: enc(message.body),
      headers: new Headers({ 'webhook-id': message.id, 'webhook-timestamp': ts, 'webhook-signature': signature }),
      nowSec: message.nowSec,
    });

  it('gives each signed timestamp the outcome that Python gives', () => {
    const outcomes = VECTORS.timestamps.map((c) => {
      const out = verifyAt(message.secret, c.ts, c.signature);
      return out.ok ? { timestamp: out.timestamp } : { reason: out.reason };
    });
    expect(outcomes).toEqual(VECTORS.timestamps.map((c) => (c.reason === undefined ? { timestamp: c.timestamp } : { reason: c.reason })));
  });

  it('accepts or refuses each whsec_ secret as Python does', () => {
    const outcomes = VECTORS.secrets.map((c) => {
      try {
        return verifyAt(c.secret, String(message.nowSec), VECTORS.secretSignature).ok;
      } catch (error) {
        return (error as LaunchwrightError).code;
      }
    });
    expect(outcomes).toEqual(VECTORS.secrets.map((c) => c.code ?? true));
  });
});
