// Mini App initData: the HMAC form, the Ed25519 signature form, max age, future skew; the startapp codec.
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyInitData, verifyInitDataSignature } from '../../../../src/miniapp/services/init-data.mts';
import { decodeStartApp, encodeStartApp, miniAppLink } from '../../../../src/miniapp/services/startapp.mts';
import { signInitDataForTest } from '../../../../src/testing/index.mts';

const TOKEN = '111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const NOW = 1_800_000_000;
const user = JSON.stringify({ id: 42, first_name: 'Ada', username: 'ada', language_code: 'en', is_premium: true, allows_write_to_pm: true });

function fields(extra: Record<string, string> = {}): Record<string, string> {
  return { auth_date: String(NOW - 10), query_id: 'AAE', user, start_param: 'ref-abc', ...extra };
}

describe('verifyInitData (HMAC)', () => {
  it('accepts initData that Telegram signed with the bot token', () => {
    const out = verifyInitData(signInitDataForTest(fields(), TOKEN), TOKEN, { now: NOW });
    expect(out.user).toMatchObject({ id: 42, firstName: 'Ada', username: 'ada', isPremium: true, allowsWriteToPm: true });
    expect(out).toMatchObject({ startParam: 'ref-abc', authDate: NOW - 10, queryId: 'AAE' });
    expect(out.fields).not.toHaveProperty('hash');
  });

  it('includes a signature field in the HMAC check, as Telegram does', () => {
    const raw = signInitDataForTest(fields({ signature: 'x'.repeat(86) }), TOKEN);
    expect(verifyInitData(raw, TOKEN, { now: NOW }).fields.signature).toBeUndefined();
  });

  it('refuses a changed field, another token, a missing hash and a repeated field', () => {
    const raw = signInitDataForTest(fields(), TOKEN);
    expect(() => verifyInitData(raw.replace('Ada', 'Eve'), TOKEN, { now: NOW })).toThrow(expect.objectContaining({ code: 'telegram.initdata.signature' }));
    expect(() => verifyInitData(raw, '222222:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', { now: NOW })).toThrow(expect.objectContaining({ code: 'telegram.initdata.signature' }));
    expect(() => verifyInitData(raw.replace(/&?hash=[0-9a-f]+/, ''), TOKEN, { now: NOW })).toThrow(expect.objectContaining({ code: 'telegram.initdata.malformed' }));
    expect(() => verifyInitData(`${raw}&user=x`, TOKEN, { now: NOW })).toThrow(expect.objectContaining({ code: 'telegram.initdata.malformed' }));
    expect(() => verifyInitData('', TOKEN)).toThrow(expect.objectContaining({ code: 'telegram.initdata.malformed' }));
  });

  it('refuses old initData and initData from the future beyond the skew', () => {
    const old = signInitDataForTest(fields({ auth_date: String(NOW - 7200) }), TOKEN);
    expect(() => verifyInitData(old, TOKEN, { now: NOW, maxAgeSec: 3600 })).toThrow(expect.objectContaining({ code: 'telegram.initdata.expired' }));
    expect(verifyInitData(old, TOKEN, { now: NOW, maxAgeSec: 0 }).authDate).toBe(NOW - 7200);
    const soon = signInitDataForTest(fields({ auth_date: String(NOW + 30) }), TOKEN);
    expect(verifyInitData(soon, TOKEN, { now: NOW }).authDate).toBe(NOW + 30);
    const future = signInitDataForTest(fields({ auth_date: String(NOW + 600) }), TOKEN);
    expect(() => verifyInitData(future, TOKEN, { now: NOW })).toThrow(expect.objectContaining({ code: 'telegram.initdata.future' }));
    expect(() => verifyInitData(future, TOKEN, { now: NOW, futureSkewSec: 900 })).not.toThrow();
  });

  it('refuses initData without a valid user', () => {
    const noUser = signInitDataForTest({ auth_date: String(NOW) }, TOKEN);
    expect(() => verifyInitData(noUser, TOKEN, { now: NOW })).toThrow(expect.objectContaining({ code: 'telegram.initdata.no_user' }));
    const badUser = signInitDataForTest(fields({ user: '{"id":0}' }), TOKEN);
    expect(() => verifyInitData(badUser, TOKEN, { now: NOW })).toThrow(expect.objectContaining({ code: 'telegram.initdata.no_user' }));
  });
});

describe('verifyInitDataSignature (Ed25519)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const publicHex = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32).toString('hex');

  function signed(botId: number, f: Record<string, string>): string {
    const check = Object.entries(f)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const signature = sign(null, Buffer.from(`${botId}:WebAppData\n${check}`), privateKey).toString('base64url');
    const params = new URLSearchParams({ ...f, signature, hash: 'f'.repeat(64) });
    return params.toString();
  }

  it('accepts a signature by the key, for the bot id, with no bot token', () => {
    const raw = signed(111111, fields());
    expect(verifyInitDataSignature(raw, 111111, { publicKey: publicHex, now: NOW }).user.id).toBe(42);
  });

  it('refuses another bot id, another key and a changed field', () => {
    const raw = signed(111111, fields());
    expect(() => verifyInitDataSignature(raw, 222222, { publicKey: publicHex, now: NOW })).toThrow(expect.objectContaining({ code: 'telegram.initdata.signature' }));
    expect(() => verifyInitDataSignature(raw, 111111, { now: NOW })).toThrow(expect.objectContaining({ code: 'telegram.initdata.signature' }));
    expect(() => verifyInitDataSignature(raw.replace('AAE', 'AAF'), 111111, { publicKey: publicHex, now: NOW })).toThrow(expect.objectContaining({ code: 'telegram.initdata.signature' }));
  });
});

describe('startapp codec', () => {
  it('writes short fields readable and reads them back', () => {
    const value = encodeStartApp({ ref: 'abc123', c: 'spring' });
    expect(value).toBe('ref-abc123_c-spring');
    expect(decodeStartApp(value)).toEqual({ ref: 'abc123', c: 'spring' });
  });

  it('packs any other value as base64url JSON within the allowed characters', () => {
    const fields = { path: '/articles/42?section=3', name: 'Ünïcode' };
    const value = encodeStartApp(fields);
    expect(value).toMatch(/^_[A-Za-z0-9_-]+$/);
    expect(decodeStartApp(value)).toEqual(fields);
  });

  it('throws over 512 characters instead of truncating', () => {
    expect(() => encodeStartApp({ blob: 'x'.repeat(600) })).toThrow(expect.objectContaining({ code: 'telegram.startapp.too_long' }));
  });

  it('refuses a value it did not write', () => {
    expect(() => decodeStartApp('has space')).toThrow(expect.objectContaining({ code: 'telegram.startapp.invalid' }));
    expect(() => decodeStartApp('novalue')).toThrow(expect.objectContaining({ code: 'telegram.startapp.invalid' }));
    expect(decodeStartApp('')).toEqual({});
  });

  it('builds Mini App links', () => {
    expect(miniAppLink('@brand_bot', { ref: 'x1' })).toBe('https://t.me/brand_bot?startapp=ref-x1');
    expect(miniAppLink('brand_bot', { ref: 'x1' }, { app: 'play', mode: 'compact' })).toBe('https://t.me/brand_bot/play?startapp=ref-x1&mode=compact');
    expect(miniAppLink('brand_bot', {}, { app: 'play' })).toBe('https://t.me/brand_bot/play');
  });
});
