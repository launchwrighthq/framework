// The Bot API client and the one error classification.
import { describe, expect, it } from 'vitest';
import { BotApi, botIdOfToken } from '../../../../src/engine/services/api.mts';
import { classify, classifyError, redactToken, TelegramApiError } from '../../../../src/engine/services/errors.mts';
import { inputFile } from '../../../../src/engine/services/types.mts';
import { FAKE_API_URL, FakeBotApi } from '../../../../src/testing/index.mts';

const TOKEN = '111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

describe('classify', () => {
  it.each([
    [{ status: 429, error_code: 429, parameters: { retry_after: 7 } }, { kind: 'retry', reason: 'rate_limited', afterMs: 7000 }],
    [{ status: 429, error_code: 429 }, { kind: 'retry', reason: 'rate_limited' }],
    [{ status: 500, error_code: 500 }, { kind: 'retry', reason: 'server' }],
    [{ status: 502 }, { kind: 'retry', reason: 'server' }],
    [{ status: 0 }, { kind: 'retry', reason: 'maybe_sent' }],
    [{ status: 0, network: 'not_connected' as const }, { kind: 'retry', reason: 'not_connected' }],
  ])('classifies %j as a retry', (failure, expected) => {
    expect(classify(failure)).toEqual(expected);
  });

  it.each([
    [{ status: 403, error_code: 403, description: 'Forbidden: bot was blocked by the user' }, { kind: 'permanent', reason: 'blocked' }],
    [{ status: 403, error_code: 403, description: 'Forbidden: user is deactivated' }, { kind: 'permanent', reason: 'blocked' }],
    [{ status: 403, error_code: 403, description: 'Forbidden: not enough rights' }, { kind: 'permanent', reason: 'forbidden' }],
    [{ status: 400, error_code: 400, description: 'Bad Request: chat not found' }, { kind: 'permanent', reason: 'not_found' }],
    [{ status: 400, error_code: 400, description: 'Bad Request: message is not modified' }, { kind: 'permanent', reason: 'not_modified' }],
    [{ status: 400, error_code: 400, parameters: { migrate_to_chat_id: -1001 } }, { kind: 'permanent', reason: 'migrated', migrateTo: -1001 }],
    [{ status: 400, error_code: 400, description: 'Bad Request: can\'t parse entities' }, { kind: 'permanent', reason: 'bad_request' }],
    [{ status: 401, error_code: 401 }, { kind: 'permanent', reason: 'unauthorized' }],
    [{ status: 409, error_code: 409 }, { kind: 'permanent', reason: 'conflict' }],
    [{ status: 413, error_code: 413 }, { kind: 'permanent', reason: 'too_large' }],
  ])('classifies %j as permanent', (failure, expected) => {
    expect(classify(failure)).toEqual(expected);
  });

  it('treats an error that is not from the Bot API as permanent', () => {
    expect(classifyError(new Error('bug'))).toEqual({ kind: 'permanent', reason: 'unknown' });
  });
});

describe('redactToken', () => {
  it('strips a token in the Bot API shape from any text', () => {
    expect(redactToken(`GET /bot${TOKEN}/sendMessage failed`)).toBe('GET /bot[redacted]/sendMessage failed');
  });

  it('strips the exact token given even when its shape is odd', () => {
    expect(redactToken('secret=abc123 here', 'abc123')).toBe('secret=[redacted] here');
  });

  it('redacts a bot token that a Bot API description echoes', () => {
    const failure = { status: 400, error_code: 400, description: `Bad Request: bad value near ${TOKEN}` };
    const error = new TelegramApiError('sendMessage', failure, { kind: 'permanent', reason: 'bad_request' });
    expect(error.message).not.toContain('AAAAAAAA');
    expect(error.description).not.toContain('AAAAAAAA');
    expect(error.message).toContain('[redacted]');
  });
});

describe('BotApi', () => {
  it('reads the bot id from the token and refuses a token without one', () => {
    expect(botIdOfToken(TOKEN)).toBe(111111);
    expect(() => botIdOfToken('nonsense')).toThrow(expect.objectContaining({ code: 'telegram.token.invalid' }));
  });

  it('returns the result of an ok answer', async () => {
    const fake = new FakeBotApi();
    const api = new BotApi({ token: TOKEN, apiUrl: FAKE_API_URL, fetch: fake.fetch });
    expect(await api.getMe()).toMatchObject({ id: 111111, is_bot: true });
    await api.setMyCommands([{ command: 'a', description: 'b' }], { type: 'all_private_chats' }, 'ru');
    expect(fake.callsOf('setMyCommands')).toEqual([{ commands: [{ command: 'a', description: 'b' }], scope: { type: 'all_private_chats' }, language_code: 'ru' }]);
  });

  it('throws a classified error that never holds the token', async () => {
    const fake = new FakeBotApi().fail('sendMessage', { error_code: 429, description: 'Too Many Requests: retry after 5', parameters: { retry_after: 5 } });
    const api = new BotApi({ token: TOKEN, apiUrl: FAKE_API_URL, fetch: fake.fetch });
    const error = (await api.sendMessage(1, 'x').catch((e: unknown) => e)) as TelegramApiError;
    expect(error).toBeInstanceOf(TelegramApiError);
    expect(error).toMatchObject({ code: 'telegram.api.rate_limited', retryable: true, retryAfterMs: 5000, method: 'sendMessage' });
    expect(`${error.message} ${JSON.stringify(error.context)}`).not.toContain('AAAAAAAA');
  });

  it('turns a network failure into a retryable error', async () => {
    const fake = new FakeBotApi().fail('getMe', 'not_connected');
    const api = new BotApi({ token: TOKEN, apiUrl: FAKE_API_URL, fetch: fake.fetch });
    await expect(api.getMe()).rejects.toMatchObject({ code: 'telegram.api.not_connected', retryable: true });
  });

  it('turns an answer that is not JSON into an error with the HTTP status', async () => {
    const api = new BotApi({ token: TOKEN, apiUrl: FAKE_API_URL, fetch: async () => new Response('<html>bad gateway</html>', { status: 502 }) });
    await expect(api.getMe()).rejects.toMatchObject({ code: 'telegram.api.server', status: 502 });
  });

  it('refuses a redirect without following it', async () => {
    const modes: Array<RequestInit['redirect']> = [];
    const fetchFn = async (_url: string, init?: RequestInit) => {
      modes.push(init?.redirect);
      return new Response(null, { status: 302, headers: { location: 'https://elsewhere.test/' } });
    };
    const api = new BotApi({ token: TOKEN, apiUrl: FAKE_API_URL, fetch: fetchFn });
    const error = (await api.getMe().catch((e: unknown) => e)) as TelegramApiError;
    expect(error).toMatchObject({ code: 'telegram.api.unknown', status: 302, retryable: false });
    expect(`${error.message} ${JSON.stringify(error.context)}`).not.toContain('AAAAAAAA');
    expect(modes).toEqual(['manual']);
  });

  it('sends a file as multipart', async () => {
    const fake = new FakeBotApi();
    const api = new BotApi({ token: TOKEN, apiUrl: FAKE_API_URL, fetch: fake.fetch });
    await api.sendPhoto(5, inputFile(new Uint8Array([1, 2, 3]), 'card.png', 'image/png'), { caption: 'hi', reply_markup: { inline_keyboard: [] } });
    expect(fake.callsOf('sendPhoto')).toEqual([{ chat_id: 5, photo: { filename: 'card.png', size: 3, type: 'image/png' }, caption: 'hi', reply_markup: { inline_keyboard: [] } }]);
  });
});
