import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOCALE_RESOLVER as HTTP_LOCALE_RESOLVER, httpProvider } from '@launchwrighthq/http';
import { BootError, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { LOCALE_REGISTRY, LOCALE_RESOLVER, MESSAGES } from '../../src/index.mts';
import { i18nProvider } from '../../src/services/server.mts';
import { CATALOGS } from '../support/paths.mts';

const silent = jsonLogger({ write: () => undefined });

async function boot(i18n: Record<string, unknown> | undefined) {
  const app = createApp({ providers: [i18nProvider], config: i18n === undefined ? {} : { i18n }, env: 'local', logger: silent });
  await app.boot();
  return app;
}

async function bootError(i18n: Record<string, unknown> | undefined): Promise<BootError> {
  const err = await boot(i18n).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('i18nProvider', () => {
  it('binds the resolver, the messages and the registry', async () => {
    const app = await boot({ locales: ['en-US', 'ru-RU', 'de-DE'], messagesDir: CATALOGS, legacy: { deu: 'de-DE' } });
    const resolver = app.get(LOCALE_RESOLVER);
    expect(resolver.resolve({ path: '/deu/x' })).toBe('de-DE');
    expect(resolver.resolve({ path: '/', acceptLanguage: 'ru' })).toBe('ru-RU');
    const messages = app.get(MESSAGES);
    expect(messages.sourceLocale).toBe('en-US');
    await messages.loadNamespace('de-DE', 'account');
    expect(messages.t('de-DE', 'account.signOut')).toBe('Abmelden');
    expect(app.get(LOCALE_REGISTRY).dir('he-IL')).toBe('rtl');
  });

  it('fails boot with BootError that names the missing locales key', async () => {
    const err = await bootError(undefined);
    expect(err.context).toMatchObject({ module: 'i18n', key: 'i18n.locales', envFile: '.env.local' });
    expect(err.message).toContain('i18n.locales');
  });

  it('fails boot for a default or source locale outside the list, and for an unknown tag', async () => {
    const def = await bootError({ locales: ['en-US'], defaultLocale: 'de-DE' });
    expect(def.context.key).toBe('i18n.defaultLocale');
    expect(def.message).toContain('i18n.defaultLocale');
    expect((await bootError({ locales: ['en-US'], sourceLocale: 'en-GB' })).context.key).toBe('i18n.sourceLocale');
    expect((await bootError({ locales: ['en-US', 'xx-YY'] })).context.key).toBe('i18n.locales');
    expect((await bootError({ locales: ['zh-CN', 'zh-TW'], legacy: { zh: 'zh-HK' } })).context.key).toBe('i18n.legacy.zh');
  });

  it('accepts an unknown tag that the project adds with extraLocales', async () => {
    const app = await boot({ locales: ['en-US', 'xx-YY'], extraLocales: [{ tag: 'xx-YY', name: 'Test', endonym: 'Test', dir: 'rtl' }] });
    expect(app.get(LOCALE_RESOLVER).dir('xx-YY')).toBe('rtl');
  });
});

describe('i18n binds the http locale resolver', () => {
  it('gives http the same locale list and segments', async () => {
    const app = createApp({ providers: [httpProvider, i18nProvider], config: { i18n: { locales: ['en', 'pt-BR', 'zh-CN', 'zh-TW'] } } });
    await app.boot();
    const http = app.get(HTTP_LOCALE_RESOLVER);
    expect(http.supported).toEqual(['en', 'pt-BR', 'zh-CN', 'zh-TW']);
    expect(http.segment('pt-BR')).toBe('pt');
    expect(http.segment('zh-TW')).toBe('zh-tw');
    expect(http.resolve(new Request('https://x.test/', { headers: { 'accept-language': 'zh-TW,zh;q=0.9' } }))).toBe('zh-TW');
  });

  it('keeps a resolver that the project bound', async () => {
    const own = { supported: ['en'], segment: () => 'en', resolve: () => 'en' };
    const project = provider({ name: 'app', requires: ['http'], register: (a) => a.instance(HTTP_LOCALE_RESOLVER, own) });
    const app = createApp({ providers: [httpProvider, project, i18nProvider], config: { i18n: { locales: ['en', 'ru'] } } });
    await app.boot();
    expect(app.get(HTTP_LOCALE_RESOLVER)).toBe(own);
  });
});

describe('the README example', () => {
  it('resolves the locale and formats a plural message', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-i18n-readme-'));
    for (const [locale, text] of [
      ['en-US', '{count, plural, one {# file} other {# files}}'],
      ['ru-RU', '{count, plural, one {# файл} few {# файла} many {# файлов} other {# файла}}'],
    ] as const) {
      mkdirSync(join(dir, locale));
      writeFileSync(join(dir, locale, 'common.json'), JSON.stringify({ files: text }));
    }
    const app = createApp({
      providers: [i18nProvider],
      config: { i18n: { locales: ['en-US', 'ru-RU', 'zh-CN', 'zh-TW'], legacy: { zh: 'zh-TW' }, messagesDir: dir } },
      logger: jsonLogger({ write: () => undefined }),
    });
    await app.boot();

    const locale = app.get(LOCALE_RESOLVER).resolve({ path: '/ru/explore', acceptLanguage: 'de' });
    expect(locale).toBe('ru-RU');
    const messages = app.get(MESSAGES);
    await messages.loadNamespace(locale, 'common');
    expect(messages.t(locale, 'common.files', { count: 5 })).toBe('5 файлов');
  });
});
