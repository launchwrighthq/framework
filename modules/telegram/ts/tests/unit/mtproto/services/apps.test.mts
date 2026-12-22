import { describe, expect, it } from 'vitest';
import { pickApp, telegramApps } from '../../../../src/mtproto/index.mts';

describe('telegramApps', () => {
  it('gives every pair by its number', () => {
    const env = { TELEGRAM_APP10_ID: '10', TELEGRAM_APP10_HASH: 'h10', TELEGRAM_APP0_ID: '7', TELEGRAM_APP0_HASH: 'h0', TELEGRAM_APPLE_ID: 'x', OTHER: 'y' };
    const apps = telegramApps(env);
    expect(apps).toEqual({ app0: { apiId: 7, apiHash: 'h0' }, app10: { apiId: 10, apiHash: 'h10' } });
    expect(Object.keys(apps)).toEqual(['app0', 'app10']);
  });

  it('gives no app for unset and empty keys', () => {
    expect(telegramApps({ TELEGRAM_APP0_ID: '', TELEGRAM_APP0_HASH: '', TELEGRAM_APP1_ID: undefined })).toEqual({});
  });

  it.each([
    { env: { TELEGRAM_APP3_ID: '7' }, missing: 'TELEGRAM_APP3_HASH' },
    { env: { TELEGRAM_APP3_HASH: 'secret-hash', TELEGRAM_APP3_ID: '' }, missing: 'TELEGRAM_APP3_ID' },
  ])('stops the boot on a half pair and names $missing', ({ env, missing }) => {
    expect(() => telegramApps(env)).toThrow(expect.objectContaining({ code: 'telegram.apps.half', message: expect.stringMatching(new RegExp(`^${missing} is missing`)), context: { key: missing } }));
  });

  it('refuses an id that is not a number', () => {
    expect(() => telegramApps({ TELEGRAM_APP0_ID: '12x', TELEGRAM_APP0_HASH: 'h' })).toThrow(expect.objectContaining({ code: 'telegram.apps.id' }));
  });
});

describe('pickApp', () => {
  it('picks a configured app by the random number', () => {
    const apps = { app0: { apiId: 1, apiHash: 'a' }, app4: { apiId: 2, apiHash: 'b' } };
    expect([pickApp(apps, () => 0), pickApp(apps, () => 0.99)]).toEqual(['app0', 'app4']);
  });

  it('gives undefined when no app is configured', () => {
    expect(pickApp({})).toBeUndefined();
  });
});
