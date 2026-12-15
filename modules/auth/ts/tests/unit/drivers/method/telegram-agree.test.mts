// The `initData` check of `auth` and the one of `telegram` both call the kernel check, and agree on one vector.
import { createHmac } from 'node:crypto';
import { HttpError } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import * as miniapp from '@launchwrighthq/telegram/miniapp';
import { describe, expect, it } from 'vitest';
import { TelegramInitDataMethod, verifyInitData, verifySignedInitData } from '../../../../src/index.mts';
import { initDataKeyPair, signInitDataForBot, testMethodContext } from '../../../../src/testing/index.mts';

const BOT = '123456:AAE-test-bot-token-abcdefghij';
const OTHER_BOT = '654321:AAE-other-bot-token-abcdefghij';
const cfg = { botToken: BOT, maxAgeSeconds: 86_400, futureSkewSeconds: 60 };
const NOW = 1_800_000_000;
const user = JSON.stringify({ id: 4242, first_name: 'Ada', last_name: 'L', username: 'ada', language_code: 'pt-br' });

/** Signs fields with node:crypto, apart from every signer of the framework. */
function sign(fields: Record<string, string>, token = BOT): string {
  const params = new URLSearchParams(fields);
  const check = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}

const VECTOR = sign({ auth_date: String(NOW), user, start_param: 'ref-7' });

function causeOf(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    if (err instanceof LaunchwrightError || err instanceof HttpError) return err.cause;
    throw err;
  }
  return undefined;
}

describe('initData: auth and telegram call the kernel check', () => {
  it('both read the same user, auth_date and start_param from one vector', () => {
    const fromAuth = verifyInitData(VECTOR, cfg, NOW);
    const fromTelegram = miniapp.verifyInitData(VECTOR, BOT, { now: NOW });
    expect(fromAuth).toEqual({
      user: { id: 4242, firstName: 'Ada', lastName: 'L', username: 'ada', languageCode: 'pt-br' },
      authDate: NOW,
      startParam: 'ref-7',
    });
    expect(fromTelegram).toMatchObject({ user: fromAuth.user, authDate: fromAuth.authDate, startParam: fromAuth.startParam });
  });

  it.each([
    ['other bot', sign({ auth_date: String(NOW), user }, OTHER_BOT), 'signature'],
    ['too old', sign({ auth_date: String(NOW - 86_401), user }), 'expired'],
    ['from the future', sign({ auth_date: String(NOW + 61), user }), 'future'],
    ['no hash', new URLSearchParams({ auth_date: String(NOW), user }).toString(), 'malformed'],
  ])('both refuse the fixture %s with the kernel error as the cause', (_name, raw, reason) => {
    expect(causeOf(() => verifyInitData(raw, cfg, NOW))).toMatchObject({ code: `kernel.initdata.${reason}` });
    expect(causeOf(() => miniapp.verifyInitData(raw, BOT, { now: NOW }))).toMatchObject({ code: `kernel.initdata.${reason}` });
  });

  it('the method answers 401 auth.credentials.invalid with the kernel cause', async () => {
    const method = new TelegramInitDataMethod({ botToken: BOT });
    const ctx = testMethodContext({ now: () => new Date(NOW * 1000) });
    await expect(method.verify({ initData: VECTOR }, ctx)).resolves.toMatchObject({ provider: 'telegram', subject: '4242', displayName: 'Ada L' });
    const err = await method.verify({ initData: sign({ auth_date: String(NOW), user }, OTHER_BOT) }, ctx).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ status: 401, code: 'auth.credentials.invalid', cause: { code: 'kernel.initdata.signature' } });
  });
});

describe('initData signature form: auth and telegram', () => {
  it('both take one launch signed for a bot and refuse it for another bot', () => {
    const keys = initDataKeyPair();
    const raw = signInitDataForBot({ auth_date: String(NOW), user, start_param: 'ref-7' }, 777000, keys.privateKey);
    const fromAuth = verifySignedInitData(raw, 777000, { signatureKey: keys.publicHex, maxAgeSeconds: 86_400, futureSkewSeconds: 60 }, NOW);
    const fromTelegram = miniapp.verifyInitDataSignature(raw, 777000, { publicKey: keys.publicHex, now: NOW });
    expect(fromTelegram).toMatchObject({ user: fromAuth.user, authDate: NOW, startParam: 'ref-7' });
    expect(() => miniapp.verifyInitDataSignature(raw, 777001, { publicKey: keys.publicHex, now: NOW })).toThrow(LaunchwrightError);
  });
});
