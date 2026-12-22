import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { loadGramJs } from '../../../../src/mtproto/index.mts';

function missing(name: string): never {
  throw Object.assign(new Error(`Cannot find package '${name}' imported from /app/x.mjs`), { code: 'ERR_MODULE_NOT_FOUND' });
}

/** The import of a project that has only the packages of `names`. */
const onlyWith = (...names: string[]) => async (name: string): Promise<unknown> => (names.includes(name) ? import(name) : missing(name));

describe('loadGramJs', () => {
  it('takes @launchwrighthq/gramjs before telegram', async () => {
    const lib = await loadGramJs();
    expect(lib.packageName).toBe('@launchwrighthq/gramjs');
    expect(new lib.StringSession('')).toBeInstanceOf(lib.StringSession);
  });

  it('takes the npm package telegram when it is the only one', async () => {
    const lib = await loadGramJs(onlyWith('telegram'));
    expect(lib.packageName).toBe('telegram');
    expect(lib.TelegramClient).toBeTypeOf('function');
  });

  it('names the package to add when the project has neither', async () => {
    await expect(loadGramJs(onlyWith())).rejects.toMatchObject({ code: 'telegram.mtproto.missing', message: expect.stringContaining('"@launchwrighthq/gramjs"') });
  });

  it('reports a package that fails to load instead of taking the other one', async () => {
    const broken = async (): Promise<never> => Promise.reject(new Error('bad build'));
    await expect(loadGramJs(broken)).rejects.toMatchObject({ code: 'kernel.peer.load' });
  });
});

describe('@launchwrighthq/gramjs', () => {
  it('speaks the API layer that its version names', () => {
    const require = createRequire(import.meta.url);
    const { version } = require('@launchwrighthq/gramjs/package.json') as { version: string };
    const { LAYER } = require('@launchwrighthq/gramjs/tl/AllTLObjects.js') as { LAYER: number };
    expect(version).toBe(`2.26.22-layer${LAYER}`);
    expect(LAYER).toBe(229);
  });

  it('has the read requests of a user account', async () => {
    const { Api } = await loadGramJs();
    const names = ['users.GetFullUser', 'contacts.ResolveUsername', 'channels.GetFullChannel', 'messages.GetHistory', 'messages.Search', 'stories.GetPeerStories', 'upload.GetFile'];
    const has = (name: string): boolean => {
      const [space = '', cls = ''] = name.split('.');
      return typeof (Api[space] as Record<string, unknown> | undefined)?.[cls] === 'function';
    };
    expect(names.filter((n) => !has(n))).toEqual([]);
  });
});
