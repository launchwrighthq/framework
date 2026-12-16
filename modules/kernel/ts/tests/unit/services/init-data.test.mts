import { createHmac, generateKeyPairSync, sign as signEd25519 } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { initDataCheckString, TELEGRAM_INIT_DATA_KEYS, verifyInitData, verifyInitDataSignature } from '../../../src/services/crypto.mts';

const BOT_TOKEN = '123456:test-token-not-real-aaaaaaaaaaaa';
const AUTH_DATE = 1_700_000_000;
const NOW_MS = (AUTH_DATE + 60) * 1000;
const USER = JSON.stringify({ id: 42, first_name: 'Ann' });

/** Signs fields the way Telegram does, computed here with node:crypto. */
function sign(fields: Record<string, string>, token = BOT_TOKEN): string {
  const params = new URLSearchParams(fields);
  const check = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}

const valid = (extra: Record<string, string> = {}) => sign({ auth_date: String(AUTH_DATE), user: USER, query_id: 'q1', ...extra });

describe('verifyInitData', () => {
  it('returns auth_date and the fields of signed initData', () => {
    expect(verifyInitData(valid({ signature: 'sig' }), BOT_TOKEN, { nowMs: NOW_MS })).toEqual({
      authDate: AUTH_DATE,
      fields: { auth_date: String(AUTH_DATE), user: USER, query_id: 'q1' },
    });
  });

  it('throws signature for another bot token or a changed field', () => {
    expect(() => verifyInitData(valid(), '123456:other-token-aaaaaaaaaaaaaaaaa', { nowMs: NOW_MS })).toThrowError(
      expect.objectContaining({ code: 'kernel.initdata.signature', context: { reason: 'signature' } }),
    );
    const changed = valid().replace('q1', 'q2');
    expect(() => verifyInitData(changed, BOT_TOKEN, { nowMs: NOW_MS })).toThrowError(expect.objectContaining({ code: 'kernel.initdata.signature' }));
  });

  it('throws expired past maxAgeSec and future past the skew', () => {
    expect(() => verifyInitData(valid(), BOT_TOKEN, { nowMs: NOW_MS, maxAgeSec: 59 })).toThrowError(expect.objectContaining({ code: 'kernel.initdata.expired' }));
    expect(() => verifyInitData(valid(), BOT_TOKEN, { nowMs: (AUTH_DATE - 61) * 1000 })).toThrowError(expect.objectContaining({ code: 'kernel.initdata.future' }));
  });

  it('skips the age check when maxAgeSec is 0', () => {
    expect(verifyInitData(valid(), BOT_TOKEN, { nowMs: NOW_MS + 10 * 86_400_000, maxAgeSec: 0 }).authDate).toBe(AUTH_DATE);
  });

  it('throws malformed for no hash, a repeated field or no auth_date', () => {
    const cases = ['', `user=${encodeURIComponent(USER)}`, `${valid()}&user=x`, sign({ user: USER })];
    for (const raw of cases) {
      expect(() => verifyInitData(raw, BOT_TOKEN, { nowMs: NOW_MS })).toThrowError(expect.objectContaining({ code: 'kernel.initdata.malformed' }));
    }
  });
});

describe('initDataCheckString', () => {
  it('sorts the fields and leaves out the skipped keys', () => {
    expect(initDataCheckString(new URLSearchParams('b=2&hash=h&a=1&signature=s'), ['hash', 'signature'])).toBe('a=1\nb=2');
  });
});

describe('verifyInitDataSignature', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const publicHex = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32).toString('hex');
  const BOT_ID = 777000;
  const fields = { auth_date: String(AUTH_DATE), user: USER, start_param: 'ref-7' };

  /** Signs fields the way Telegram does for third-party use, computed here with node:crypto. */
  function signed(botId: number): string {
    const check = Object.entries(fields)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const signature = signEd25519(null, Buffer.from(`${botId}:WebAppData\n${check}`), privateKey).toString('base64url');
    return new URLSearchParams({ ...fields, signature, hash: 'f'.repeat(64) }).toString();
  }

  it('returns auth_date and the fields of a launch signed for the bot id', () => {
    expect(verifyInitDataSignature(signed(BOT_ID), BOT_ID, { nowMs: NOW_MS, publicKey: publicHex })).toEqual({ authDate: AUTH_DATE, fields });
  });

  it('throws signature for another bot id, another key or a changed field', () => {
    const raw = signed(BOT_ID);
    const refused = expect.objectContaining({ code: 'kernel.initdata.signature' });
    expect(() => verifyInitDataSignature(raw, BOT_ID + 1, { nowMs: NOW_MS, publicKey: publicHex })).toThrowError(refused);
    expect(() => verifyInitDataSignature(raw, BOT_ID, { nowMs: NOW_MS })).toThrowError(refused);
    expect(() => verifyInitDataSignature(raw, BOT_ID, { nowMs: NOW_MS, publicKey: 'test' })).toThrowError(refused);
    expect(() => verifyInitDataSignature(raw.replace('ref-7', 'ref-8'), BOT_ID, { nowMs: NOW_MS, publicKey: publicHex })).toThrowError(refused);
  });

  it('checks auth_date after the signature', () => {
    const raw = signed(BOT_ID);
    expect(() => verifyInitDataSignature(raw, BOT_ID, { nowMs: NOW_MS, maxAgeSec: 59, publicKey: publicHex })).toThrowError(
      expect.objectContaining({ code: 'kernel.initdata.expired' }),
    );
    expect(() => verifyInitDataSignature(raw, BOT_ID, { nowMs: (AUTH_DATE - 61) * 1000, publicKey: publicHex })).toThrowError(
      expect.objectContaining({ code: 'kernel.initdata.future' }),
    );
  });

  it('throws malformed without a signature and refuses a key that is not 32 bytes', () => {
    expect(() => verifyInitDataSignature(valid(), BOT_ID, { nowMs: NOW_MS, publicKey: publicHex })).toThrowError(
      expect.objectContaining({ code: 'kernel.initdata.malformed' }),
    );
    expect(() => verifyInitDataSignature(signed(BOT_ID), BOT_ID, { nowMs: NOW_MS, publicKey: 'abc' })).toThrowError(
      expect.objectContaining({ context: { reason: 'key' } }),
    );
    expect(TELEGRAM_INIT_DATA_KEYS.production).toMatch(/^[0-9a-f]{64}$/);
  });
});
