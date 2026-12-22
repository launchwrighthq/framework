// The link over a fake GramJS client. The schema classes are those of the real vendored package.
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { allowOnly, connectLink, type GramJsClient, type GramJsLibrary, loadGramJs, readSelf, type TelegramLink } from '../../../../src/mtproto/index.mts';
import { fakeTelegramLink } from '../../../../src/testing/index.mts';
import { recordingLogger } from '../../../support/recording-logger.mts';

const APP = { apiId: 123, apiHash: 'hash' };
const never = (): Promise<never> => new Promise(() => undefined);

/** The values of GramJS that the tests read back. */
interface Wire {
  className: string;
  resolve(): Promise<unknown>;
  getBytes(): Buffer;
  [field: string]: unknown;
}

interface Script {
  connect?: () => Promise<unknown>;
  destroy?: () => Promise<unknown>;
  invoke?: (request: Wire, lib: GramJsLibrary) => unknown;
}

function gram(script: Script = {}) {
  const seen: { options: Record<string, unknown>; requests: Wire[]; updates: unknown[]; destroyed: number } = { options: {}, requests: [], updates: [], destroyed: 0 };
  const loader = async (): Promise<GramJsLibrary> => {
    const lib = await loadGramJs();
    const TelegramClient = class {
      session = { save: () => 'renewed', processEntities: (update: unknown) => void seen.updates.push(update) };
      constructor(_session: unknown, _id: number, _hash: string, options: Record<string, unknown>) {
        seen.options = options;
      }
      connect = script.connect ?? (async () => true);
      destroy = () => {
        seen.destroyed += 1;
        return script.destroy ? script.destroy() : Promise.resolve();
      };
      async invoke(request: Wire) {
        seen.requests.push(request);
        return script.invoke?.(request, lib);
      }
    } as unknown as new (...args: unknown[]) => GramJsClient;
    return { ...lib, TelegramClient };
  };
  return { seen, loader };
}

/** A schema object of GramJS, as an answer of Telegram holds it. */
function wire(lib: GramJsLibrary, name: string, args: Record<string, unknown>): unknown {
  return new (lib.Api[name] as new (a: Record<string, unknown>) => unknown)(args);
}

describe('connectLink', () => {
  it('sends the request class with its values and gives a plain answer', async () => {
    const { seen, loader } = gram({
      invoke: (_r, lib) => [wire(lib, 'User', { id: lib.toLong(9_007_199_254_740_993n), firstName: 'Ann', username: null, flags: 3, photo: wire(lib, 'UserProfilePhoto', { photoId: lib.toLong(-5n), strippedThumb: Buffer.from([1, 2]), dcId: 2 }) })],
    });
    const link = await connectLink(APP, '', { loader });
    const answer = await link.invoke('users.GetUsers', { id: [{ className: 'InputUser', userId: 9_007_199_254_740_993n, accessHash: -7n }] });
    expect(answer).toEqual([{ className: 'User', id: 9_007_199_254_740_993n, firstName: 'Ann', photo: { className: 'UserProfilePhoto', photoId: -5n, strippedThumb: new Uint8Array([1, 2]), dcId: 2 } }]);
    const [user] = seen.requests[0]?.['id'] as Record<string, unknown>[];
    expect(seen.requests[0]?.className).toBe('users.GetUsers');
    expect([String(user?.['userId']), String(user?.['accessHash'])]).toEqual(['9007199254740993', '-7']);
    expect(link.save()).toBe('renewed');
  });

  it('refuses a username in a peer field, so GramJS sends no lookup of its own', async () => {
    const { loader } = gram({
      invoke: async (request) => {
        await request.resolve();
        return request.getBytes();
      },
    });
    const link = await connectLink(APP, '', { loader });
    await expect(link.invoke('channels.GetFullChannel', { channel: 'acme_news' })).rejects.toMatchObject({ code: 'telegram.mtproto.call', telegram: null });
  });

  it('refuses a class that the schema does not have', async () => {
    const { loader, seen } = gram();
    const link = await connectLink(APP, '', { loader });
    await expect(link.invoke('users.GetNothing')).rejects.toMatchObject({ code: 'telegram.mtproto.class' });
    await expect(link.invoke('InputUserSelf')).rejects.toMatchObject({ code: 'telegram.mtproto.class' });
    expect(seen.requests).toEqual([]);
  });

  it('sleeps through no flood wait, opens no lost connection again and logs nothing', async () => {
    const { seen, loader } = gram();
    await connectLink(APP, '', { loader, proxy: 'socks5://u:p@192.0.2.9:1080' });
    expect(seen.options).toMatchObject({ floodSleepThreshold: 0, autoReconnect: false, connectionRetries: 2, proxy: { ip: '192.0.2.9', username: 'u' } });
    expect((seen.options['baseLogger'] as { canSend(): boolean }).canSend()).toBe(false);
  });

  it('gives the error name of Telegram and the seconds of a flood wait', async () => {
    const { errors } = (await import('@launchwrighthq/gramjs')) as unknown as { errors: { RPCMessageToError(e: { errorMessage: string; errorCode: number }, r: unknown): Error } };
    const names = ['FLOOD_WAIT_42', 'SESSION_REVOKED'];
    const { loader } = gram({ invoke: (request) => Promise.reject(errors.RPCMessageToError({ errorMessage: names.shift() as string, errorCode: 420 }, request)) });
    const link = await connectLink(APP, '', { loader });
    await expect(link.invoke('users.GetUsers', { id: [] })).rejects.toMatchObject({ telegram: 'FLOOD_WAIT', seconds: 42 });
    await expect(link.invoke('users.GetUsers', { id: [] })).rejects.toMatchObject({ telegram: 'SESSION_REVOKED', seconds: null });
  });

  it('names the data centre that a file moved to', async () => {
    const { errors } = (await import('@launchwrighthq/gramjs')) as unknown as { errors: { RPCMessageToError(e: { errorMessage: string; errorCode: number }, r: unknown): Error } };
    const { loader } = gram({ invoke: (request) => Promise.reject(errors.RPCMessageToError({ errorMessage: 'FILE_MIGRATE_4', errorCode: 303 }, request)) });
    const link = await connectLink(APP, '', { loader });
    await expect(link.invoke('users.GetUsers', { id: [] })).rejects.toMatchObject({ telegram: 'FILE_MIGRATE', dc: 4 });
  });

  it('fails a pending request at once when the server forgot the key of the session', async () => {
    const lib = await loadGramJs();
    const { _handleUpdate } = (await import('@launchwrighthq/gramjs/client/updates.js' as string)) as { _handleUpdate(client: unknown, update: unknown): void };
    const { UpdateConnectionState } = (await import('@launchwrighthq/gramjs/network/index.js' as string)) as { UpdateConnectionState: { new (state: number): object; broken: number } };
    const TelegramClient = class extends lib.TelegramClient {
      override connect = async () => true;
      override destroy = async () => undefined;
      override invoke = (): Promise<never> => {
        _handleUpdate(this, new UpdateConnectionState(UpdateConnectionState.broken));
        return never();
      };
    };
    const link = await connectLink(APP, '', { loader: async () => ({ ...lib, TelegramClient }) });
    await expect(link.invoke('users.GetUsers', { id: [] })).rejects.toMatchObject({ code: 'telegram.mtproto.key', telegram: 'AUTH_KEY_UNREGISTERED' });
  });

  it('ends a connect after 15 s and closes the client', async () => {
    const clock = fakeClock();
    let dialed = (): void => undefined;
    const dialing = new Promise<void>((resolve) => (dialed = resolve));
    const { seen, loader } = gram({
      connect: () => {
        dialed();
        return never();
      },
    });
    const failed = connectLink(APP, '', { loader, clock }).catch((err: unknown) => err);
    await dialing;
    await clock.advance(14_999);
    expect(seen.destroyed).toBe(0);
    await clock.advance(1);
    expect(await failed).toMatchObject({ code: 'telegram.mtproto.timeout', telegram: null });
    expect(seen.destroyed).toBe(1);
  });

  it('fails when GramJS reaches no server', async () => {
    const { loader } = gram({ connect: async () => false });
    await expect(connectLink(APP, '', { loader })).rejects.toMatchObject({ code: 'telegram.mtproto.connect', telegram: null });
  });

  it('ends a request after 10 s', async () => {
    const clock = fakeClock();
    const { loader } = gram({ invoke: never });
    const link = await connectLink(APP, '', { loader, clock });
    const failed = link.invoke('users.GetUsers', { id: [] }).catch((err: unknown) => err);
    await clock.advance(10_000);
    expect(await failed).toMatchObject({ code: 'telegram.mtproto.timeout', telegram: null });
  });

  it('ends a close after 5 s and logs it', async () => {
    const clock = fakeClock();
    const logger = recordingLogger();
    const { loader } = gram({ destroy: never });
    const link = await connectLink(APP, '', { loader, clock, logger });
    const closed = link.close();
    await clock.advance(5_000);
    await closed;
    expect(logger.lines.map((l) => l.message)).toEqual(['telegram.mtproto.close']);
  });

  it('refuses a session that GramJS cannot read and shows no part of it', async () => {
    const { loader } = gram();
    const err: unknown = await connectLink(APP, 'zz-secret', { loader }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'telegram.mtproto.session' });
    expect(String(err)).not.toContain('zz-secret');
  });
});

describe('allowOnly', () => {
  it('refuses a request outside the list before it is sent', async () => {
    const inner = fakeTelegramLink({ 'users.GetUsers': [], 'messages.SendMessage': {} });
    const link: TelegramLink = allowOnly(inner, ['users.GetUsers']);
    await expect(link.invoke('messages.SendMessage', { message: 'hi' })).rejects.toMatchObject({ code: 'telegram.mtproto.method' });
    expect(await link.invoke('users.GetUsers')).toEqual([]);
    expect(inner.calls.map((c) => c.method)).toEqual(['users.GetUsers']);
  });
});

describe('readSelf', () => {
  it('reads the account of the session', async () => {
    const link = fakeTelegramLink({ 'users.GetUsers': [{ className: 'User', id: 42n, firstName: 'Ann' }] });
    expect(await readSelf(link)).toEqual({ id: '42', username: null, firstName: 'Ann' });
    expect(link.calls[0]?.params).toEqual({ id: [{ className: 'InputUserSelf' }] });
  });

  it('throws when Telegram gives no account', async () => {
    await expect(readSelf(fakeTelegramLink({ 'users.GetUsers': [] }))).rejects.toMatchObject({ code: 'telegram.mtproto.self' });
  });
});
