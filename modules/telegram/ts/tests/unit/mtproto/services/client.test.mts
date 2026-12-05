// The optional MTProto user client. The wrapper runs against a fake GramJS, and the loader against
// a fake importer.
import { describe, expect, it } from 'vitest';
import { type GramJsClient, type GramJsModule, loadGramJs, UserClient } from '../../../../src/mtproto/index.mts';

function fakeGramJs() {
  const calls: string[] = [];
  class FakeClient implements GramJsClient {
    session = { save: () => 'saved-session' };
    constructor(
      readonly s: unknown,
      readonly apiId: number,
      readonly apiHash: string,
      readonly opts: Record<string, unknown>,
    ) {
      calls.push(`new:${apiId}:${(s as { value: string }).value}:${String(opts.connectionRetries)}`);
    }
    async connect() {
      calls.push('connect');
      return true;
    }
    async disconnect() {
      calls.push('disconnect');
      return true;
    }
    async getMe() {
      return { id: 5, username: 'me' };
    }
    async sendMessage(peer: unknown, params: { message: string }) {
      calls.push(`send:${String(peer)}:${params.message}`);
      return { id: 1 };
    }
    async getMessages(peer: unknown, params: Record<string, unknown>) {
      calls.push(`history:${String(peer)}:${JSON.stringify(params)}`);
      return params.ids ? [{ id: 7 }, undefined] : [{ id: 1 }, { id: 2 }];
    }
    async downloadMedia(message: unknown) {
      return (message as { id: number }).id === 7 ? new Uint8Array([1, 2, 3]) : undefined;
    }
    async invoke() {
      return null;
    }
  }
  class FakeSession {
    constructor(readonly value: string) {}
  }
  const mod: GramJsModule = { TelegramClient: FakeClient, StringSession: FakeSession };
  return { calls, loader: async () => mod };
}

describe('mtproto user client (fake GramJS)', () => {
  it('connects with a string session, sends, saves the session and closes', async () => {
    const { calls, loader } = fakeGramJs();
    const client = await UserClient.connect({ apiId: 123, apiHash: 'hash', session: 'sess', loader });
    expect(await client.me()).toEqual({ id: 5, username: 'me' });
    await client.sendMessage('@channel', 'hello');
    expect(client.session()).toBe('saved-session');
    await client.close();
    expect(calls).toEqual(['new:123:sess:5', 'connect', 'send:@channel:hello', 'disconnect']);
  });

  it('dials through a SOCKS5 proxy given as a URL', async () => {
    const seen: Record<string, unknown>[] = [];
    const { loader } = fakeGramJs();
    const mod = await loader();
    const Spy = class extends mod.TelegramClient {
      constructor(s: unknown, apiId: number, apiHash: string, opts: Record<string, unknown>) {
        super(s, apiId, apiHash, opts);
        seen.push(opts);
      }
    };
    const proxy = 'socks5://u%40x:p%3Aw@192.0.2.9:1080';
    await UserClient.connect({ apiId: 1, apiHash: 'h', session: 's', proxy, loader: async () => ({ ...mod, TelegramClient: Spy }) });
    expect(seen[0]?.proxy).toEqual({ ip: '192.0.2.9', port: Number(new URL(proxy).port), socksType: 5, username: 'u@x', password: 'p:w' });
  });

  it('refuses a proxy that is not socks5 and names no part of it', async () => {
    const { loader } = fakeGramJs();
    const err = await UserClient.connect({ apiId: 1, apiHash: 'h', session: 's', proxy: 'http://u:secret-pw@h:8080', loader }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'telegram.mtproto.proxy' });
    expect(String((err as Error).message)).not.toContain('secret-pw');
  });

  it('reads history and messages by id and downloads media', async () => {
    const { calls, loader } = fakeGramJs();
    const client = await UserClient.connect({ apiId: 123, apiHash: 'hash', session: 'sess', loader });
    expect(await client.history(-100, { minId: 5, reverse: true, limit: 50 })).toEqual([{ id: 1 }, { id: 2 }]);
    expect(await client.messages(-100, [7, 8])).toEqual([{ id: 7 }]);
    expect(await client.downloadMedia({ id: 7 })).toEqual(new Uint8Array([1, 2, 3]));
    await expect(client.downloadMedia({ id: 1 })).rejects.toMatchObject({ code: 'telegram.mtproto.download' });
    expect(calls).toContain('history:-100:{"minId":5,"reverse":true,"limit":50}');
    expect(calls).toContain('history:-100:{"ids":[7,8]}');
  });

  it('refuses a missing apiId or apiHash', async () => {
    const { loader } = fakeGramJs();
    await expect(UserClient.connect({ apiId: 0, apiHash: '', session: '', loader })).rejects.toMatchObject({ code: 'telegram.mtproto.config' });
  });
});

describe('loadGramJs', () => {
  it('names the missing package when GramJS is not installed', async () => {
    const missing = async (name: string): Promise<never> => {
      throw Object.assign(new Error(`Cannot find package '${name}'`), { code: 'ERR_MODULE_NOT_FOUND' });
    };
    await expect(loadGramJs(missing)).rejects.toMatchObject({ code: 'telegram.mtproto.missing', message: expect.stringContaining('"telegram"') });
  });

  it('loads the TelegramClient and StringSession of GramJS', async () => {
    class TelegramClient {}
    class StringSession {}
    const packages: Record<string, unknown> = { telegram: { TelegramClient }, 'telegram/sessions': { StringSession } };
    const mod = await loadGramJs(async (name) => packages[name]);
    expect(mod.TelegramClient).toBe(TelegramClient);
    expect(mod.StringSession).toBe(StringSession);
  });
});
