import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { type Catalog, createMessages, formatMessage, messageSyntaxError } from '../../../src/index.mts';
import { fileLoader } from '../../../src/services/server.mts';
import { CATALOGS, fixture, type IcuCase } from '../../support/paths.mts';

const DATA: Record<string, Record<string, Catalog>> = {
  'en-US': {
    common: { nav: { home: 'Home', discover: 'Discover' }, files: '{count, plural, one {# file} other {# files}}' },
    shop: { buy: 'Buy' },
  },
  'ru-RU': { common: { nav: { home: 'Главная' }, files: '{count, plural, one {# файл} few {# файла} many {# файлов} other {# файла}}' } },
};

function setup() {
  const calls: string[] = [];
  const missing: Array<{ locale: string; key: string; fellBackTo: string | null }> = [];
  const messages = createMessages({
    sourceLocale: 'en-US',
    loader: async (locale, ns) => {
      calls.push(`${locale}/${ns}`);
      await Promise.resolve();
      return DATA[locale]?.[ns];
    },
    onMissing: (info) => missing.push(info),
  });
  return { messages, calls, missing };
}

async function codeOf(promise: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof promise === 'function' ? promise() : promise);
  } catch (error) {
    expect(error).toBeInstanceOf(LaunchwrightError);
    return (error as LaunchwrightError).code;
  }
  throw new Error('expected a LaunchwrightError');
}

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected an error');
}

describe('messages', () => {
  it('loads a namespace once per locale, with the source locale, and dedupes parallel calls', async () => {
    const { messages, calls } = setup();
    await Promise.all([messages.loadNamespace('ru-RU', 'common'), messages.loadNamespace('ru-RU', 'common')]);
    await messages.loadNamespace('ru-RU', 'common');
    expect(calls.sort()).toEqual(['en-US/common', 'ru-RU/common']);
    expect(messages.isLoaded('ru-RU', 'shop')).toBe(false);
  });

  it('formats ICU plural rules of the locale', async () => {
    const { messages } = setup();
    await messages.loadNamespace('ru-RU', 'common');
    const t = messages.translator('ru-RU');
    expect([1, 3, 5].map((count) => t('common.files', { count }))).toEqual(['1 файл', '3 файла', '5 файлов']);
    expect(t('common.nav.home')).toBe('Главная');
  });

  it('falls back to the source locale per key and reports it', async () => {
    const { messages, missing } = setup();
    await messages.loadNamespace('ru-RU', 'common');
    expect(messages.t('ru-RU', 'common.nav.discover')).toBe('Discover');
    expect(messages.has('ru-RU', 'common.nav.discover')).toBe(false);
    expect(missing).toEqual([{ locale: 'ru-RU', key: 'common.nav.discover', fellBackTo: 'en-US' }]);
  });

  it('falls back for a whole namespace that a locale does not have', async () => {
    const { messages } = setup();
    await messages.loadNamespace('ru-RU', 'shop');
    expect(messages.t('ru-RU', 'shop.buy')).toBe('Buy');
  });

  it('returns the key when no locale has it', async () => {
    const { messages, missing } = setup();
    await messages.loadNamespace('en-US', 'common');
    expect(messages.t('en-US', 'common.nope')).toBe('common.nope');
    expect(missing).toEqual([{ locale: 'en-US', key: 'common.nope', fellBackTo: null }]);
  });

  it('fails fast for a namespace that is not loaded, a bad key, and a source without the namespace', async () => {
    const { messages } = setup();
    expect(await codeOf(() => messages.t('ru-RU', 'common.nav.home'))).toBe('i18n.namespace.not_loaded');
    expect(await codeOf(() => messages.t('ru-RU', 'nokey'))).toBe('i18n.key.invalid');
    expect(await codeOf(messages.loadNamespace('ru-RU', 'none'))).toBe('i18n.namespace.missing');
    expect(await codeOf(messages.loadNamespace('ru-RU', '../etc'))).toBe('i18n.namespace.invalid');
  });

  it('wraps a loader failure and lets a later call retry', async () => {
    let fail = true;
    const messages = createMessages({
      sourceLocale: 'en',
      loader: async () => {
        if (fail) throw new Error('network down');
        return { a: 'A' };
      },
    });
    expect(await codeOf(messages.loadNamespace('en', 'x'))).toBe('i18n.namespace.load');
    fail = false;
    await messages.loadNamespace('en', 'x');
    expect(messages.t('en', 'x.a')).toBe('A');
  });

  it('takes catalogs that are already in memory', () => {
    const messages = createMessages({ sourceLocale: 'en' });
    messages.add('en', 'app', { hi: 'Hi {name}' });
    expect(messages.t('en', 'app.hi', { name: 'Ada' })).toBe('Hi Ada');
    messages.add('en', 'app', { hi: 'Hello {name}' });
    expect(messages.t('en', 'app.hi', { name: 'Ada' })).toBe('Hello Ada');
  });

  it('reads <dir>/<locale>/<namespace>.json with the file loader', async () => {
    const messages = createMessages({ sourceLocale: 'en-US', loader: fileLoader(CATALOGS) });
    await messages.loadNamespace('ru-RU', 'account');
    expect(messages.t('ru-RU', 'account.title')).toBe('Your account');
    await messages.loadNamespace('ru-RU', 'common');
    expect(messages.t('ru-RU', 'common.greeting', { name: 'Ада' })).toBe('Привет, Ада!');
  });
});

const ICU_CASES = fixture<IcuCase[]>('icu-cases.json');

describe('ICU messages (shared fixtures with the Python side)', () => {
  for (const c of ICU_CASES) {
    it(`${c.locale} ${c.message} ${JSON.stringify(c.values ?? {})}`, () => {
      expect(formatMessage(c.locale, c.message, c.values ?? {})).toBe(c.expected);
    });
  }
});

describe('ICU errors', () => {
  it('names a parse error', () => {
    expect(messageSyntaxError('en', 'Hello, {name')).toBeTypeOf('string');
    expect(messageSyntaxError('en', '{n, plural, one {x}}')).toBeTypeOf('string');
    expect(messageSyntaxError('en', 'Hello, {name}')).toBeUndefined();
  });

  it('wraps a missing value with the key and the cause', () => {
    const error = thrown(() => formatMessage('en', 'Hello, {name}', {}, 'common.greeting'));
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).code).toBe('i18n.message.format');
    expect((error as LaunchwrightError).context).toEqual({ key: 'common.greeting', locale: 'en' });
    expect((error as Error).cause).toBeInstanceOf(Error);
  });
});
