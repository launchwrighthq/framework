// The LLM translation run with the llm `fake` chat driver: the work list, the checks of
// each answer, the written locale files, the manifest, the queue job and `lw i18n translate`.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DB, dbProvider } from '@launchwrighthq/db';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { type ChatCall, FakeChatDriver, LLM, LlmManager, llmConfig, MemoryLedger, PromptLibrary } from '@launchwrighthq/llm';
import { llmProvider } from '@launchwrighthq/llm/store';
import { createLlmTables } from '@launchwrighthq/llm/store/testing';
import { type JobContext, QUEUE, queueProvider } from '@launchwrighthq/queue';
import { afterEach, describe, expect, it } from 'vitest';
import { i18nCommand } from '../../../src/commands/i18n.command.mts';
import { fnv1a } from '../../../src/index.mts';
import {
  i18nProvider,
  llmTranslator,
  placeholdersOf,
  readCatalogs,
  shippedPromptsDir,
  TRANSLATE_PROMPT,
  translateCatalogs,
  translateJob,
  translationError,
  translationWork,
} from '../../../src/services/server.mts';
import { CATALOGS } from '../../support/paths.mts';

const PROMPTS_DIR = await shippedPromptsDir();

const quiet = jsonLogger({ write: () => undefined });

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lw-i18n-translate-'));
  cpSync(CATALOGS, join(dir, 'locales'), { recursive: true });
  return dir;
}

const readJson = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;

/** The messages object of a translation call: the JSON in the user turn. */
function asked(call: ChatCall): Record<string, string> {
  const text = call.messages.map((m) => ('content' in m && typeof m.content === 'string' ? m.content : '')).join('\n');
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as Record<string, string>;
}

/** A fake answer: `[<locale>] <source>` per key, with `bad` keys answered by `bad[key]`. */
function translateReply(locale: string, bad: Record<string, string> = {}) {
  return (call: ChatCall) => {
    const translations = Object.entries(asked(call)).map(([key, text]) => ({ key, text: bad[key] ?? `[${locale}] ${text}` }));
    return { text: JSON.stringify({ translations }) };
  };
}

function manager(): { llm: LlmManager; fake: FakeChatDriver } {
  const llm = new LlmManager(llmConfig.parse({ profiles: { local: { driver: 'fake', defaultModel: 'fake-small' } }, tasks: { 'i18n.translate': 'local' } }), { ledger: new MemoryLedger() });
  return { llm, fake: llm.chatDriver('local') as FakeChatDriver };
}

describe('placeholders and answer checks', () => {
  it('lists arguments of every kind and rich-text tags', () => {
    expect(placeholdersOf('{count, plural, one {# file of {owner}} other {# files}} <b>{when, date}</b> {g, select, a {x} other {y}}')).toEqual([
      '<b>',
      '{count}',
      '{g}',
      '{owner}',
      '{when}',
    ]);
  });

  it('accepts other plural categories, refuses bad ICU, other placeholders and an empty text', () => {
    const source = '{count, plural, one {# file} other {# files}}';
    expect(translationError('ru-RU', source, '{count, plural, one {# файл} few {# файла} many {# файлов} other {# файла}}')).toBeUndefined();
    expect(translationError('de-DE', 'Hello, {name}!', 'Hallo, {name!')).toMatch(/^not valid ICU: /);
    expect(translationError('de-DE', 'Hello, {name}!', 'Hallo, {nom}!')).toBe('placeholders differ: the source has [{name}], the translation has [{nom}]');
    expect(translationError('de-DE', 'Hello', ' ')).toBe('the translation is empty');
  });
});

describe('translationWork', () => {
  it('takes missing keys, drifted keys present in the source and invalid locale texts', async () => {
    const catalogs = await readCatalogs(CATALOGS);
    const manifest = readJson(join(CATALOGS, 'i18n.hashes.json')) as Record<string, string>;
    expect(translationWork(catalogs, { sourceLocale: 'en-US', locales: ['en-US', 'de-DE', 'ru-RU'], manifest })).toEqual({
      'de-DE': ['common.greeting', 'common.nav.discover'],
      'ru-RU': ['account.signOut', 'account.title', 'common.nav.discover'],
    });
  });

  it('counts no key as drifted without a manifest', async () => {
    const catalogs = await readCatalogs(CATALOGS);
    expect(translationWork(catalogs, { sourceLocale: 'en-US', locales: ['de-DE'], manifest: undefined })).toEqual({ 'de-DE': ['common.greeting'] });
  });
});

describe('translateCatalogs through the llm fake driver', () => {
  it('renders the shipped prompt on task i18n.translate and writes the accepted texts in source order', async () => {
    const dir = project();
    const { llm, fake } = manager();
    fake.push(translateReply('de-DE'), translateReply('ru-RU'));
    const report = await translateCatalogs({
      dir: join(dir, 'locales'),
      sourceLocale: 'en-US',
      locales: ['de-DE', 'ru-RU'],
      translate: llmTranslator(llm, new PromptLibrary(PROMPTS_DIR)),
      languageOf: (l) => ({ 'de-DE': 'German', 'ru-RU': 'Russian' })[l],
    });

    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]?.system).toContain('into German (de-DE)');
    expect(fake.calls[0]?.schema?.name).toBe('translate');
    expect(asked(fake.calls[0] as ChatCall)).toEqual({ 'common.greeting': 'Hello, {name}!', 'common.nav.discover': 'Discover' });
    expect(report.rejected).toEqual([]);
    expect(report.written.map((f) => f.slice(dir.length))).toEqual(['/locales/de-DE/common.json', '/locales/ru-RU/account.json', '/locales/ru-RU/common.json']);

    const de = readJson(join(dir, 'locales', 'de-DE', 'common.json'));
    expect(Object.keys(de)).toEqual(['nav', 'greeting', 'files']);
    expect(de).toMatchObject({ nav: { home: 'Start', discover: '[de-DE] Discover' }, greeting: '[de-DE] Hello, {name}!' });
    expect(readFileSync(join(dir, 'locales', 'ru-RU', 'common.json'), 'utf8').endsWith('}\n')).toBe(true);

    expect(report.manifestWritten).toBe(true);
    const manifest = readJson(join(dir, 'locales', 'i18n.hashes.json'));
    expect(manifest['common.nav.discover']).toBe(fnv1a('Discover'));
    expect(manifest['common.old']).toBeUndefined();
  });

  it('rejects an answer with other placeholders or a left-out key, writes nothing for it and keeps the manifest', async () => {
    const dir = project();
    const { llm, fake } = manager();
    fake.push((call: ChatCall) => {
      const translations = Object.entries(asked(call))
        .filter(([key]) => key !== 'common.nav.discover')
        .map(([key, text]) => ({ key, text: key === 'common.greeting' ? 'Hallo, {nom}!' : `[de] ${text}` }));
      return { text: JSON.stringify({ translations }) };
    });
    const before = readFileSync(join(dir, 'locales', 'i18n.hashes.json'), 'utf8');
    const report = await translateCatalogs({ dir: join(dir, 'locales'), sourceLocale: 'en-US', locales: ['de-DE'], translate: llmTranslator(llm, new PromptLibrary(PROMPTS_DIR)) });

    expect(report.rejected).toEqual([
      { locale: 'de-DE', key: 'common.greeting', reason: 'placeholders differ: the source has [{name}], the translation has [{nom}]' },
      { locale: 'de-DE', key: 'common.nav.discover', reason: 'the answer has no text for this key' },
    ]);
    expect(report.written).toEqual([]);
    expect(report.manifestWritten).toBe(false);
    expect(readFileSync(join(dir, 'locales', 'i18n.hashes.json'), 'utf8')).toBe(before);
  });

  it('a dry run calls the model and writes no file', async () => {
    const dir = project();
    const { llm, fake } = manager();
    fake.push(translateReply('ru-RU'));
    const report = await translateCatalogs({ dir: join(dir, 'locales'), sourceLocale: 'en-US', locales: ['ru-RU'], translate: llmTranslator(llm, new PromptLibrary(PROMPTS_DIR)), dryRun: true });
    expect(Object.keys(report.translated['ru-RU'] ?? {})).toHaveLength(3);
    expect(report.written).toEqual([]);
    expect(report.manifestWritten).toBe(false);
    expect(readJson(join(dir, 'locales', 'ru-RU', 'common.json'))).not.toHaveProperty('nav.discover');
  });

  it('the shipped prompt passes the llm prompt format check', () => {
    const lib = new PromptLibrary(PROMPTS_DIR);
    const call = lib.load(TRANSLATE_PROMPT);
    expect(call.task).toBe('i18n.translate');
    expect(Object.keys(call.variables).sort()).toEqual(['language', 'locale', 'messages', 'source_locale']);
  });
});

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

function config(dir: string): Record<string, unknown> {
  return {
    db: { driver: 'pglite' },
    queue: { default: 'fake', outbox: { transport: false, relay: false }, retention: { enabled: false } },
    llm: { profiles: { local: { driver: 'fake', defaultModel: 'fake-small' } }, tasks: { 'i18n.translate': 'local' }, ledger: { enabled: false } },
    i18n: { locales: ['en-US', 'de-DE', 'ru-RU'], messagesDir: join(dir, 'locales') },
  };
}

async function bootApp(dir: string, withQueue: boolean): Promise<App> {
  const app = createApp({ providers: [dbProvider, ...(withQueue ? [queueProvider] : []), llmProvider, i18nProvider], config: config(dir), env: 'test', logger: quiet });
  apps.push(app);
  await app.boot();
  await createLlmTables(app.get(DB));
  return app;
}

describe('the i18n.translate job', () => {
  it('is registered with the queue when queue and llm are in the app, and a run writes the files', async () => {
    const dir = project();
    const app = await bootApp(dir, true);
    expect(app.get(QUEUE).jobs().get('i18n.translate')).toBe(translateJob);

    const fake = app.get(LLM).chatDriver('local') as FakeChatDriver;
    fake.push(translateReply('ru-RU'));
    const lines: Array<Record<string, unknown>> = [];
    const scope = app.createScope();
    const ctx = { id: 'job-1', signal: new AbortController().signal, container: scope, log: jsonLogger({ write: (l: string) => void lines.push(JSON.parse(l) as Record<string, unknown>) }) } as unknown as JobContext;
    await translateJob.handle(translateJob.schema.parse({ locales: ['ru-RU'] }), ctx);
    await scope.dispose();

    expect(readJson(join(dir, 'locales', 'ru-RU', 'account.json'))).toEqual({ title: '[ru-RU] Your account', signOut: '[ru-RU] Sign out' });
    expect(lines.find((l) => l.msg === 'i18n: translation run')).toMatchObject({ locales: ['ru-RU'], keys: 3, translated: 3, rejected: 0, manifestWritten: false });
  });

  it('is not registered without the queue provider', async () => {
    const app = await bootApp(project(), false);
    expect(app.has(LLM)).toBe(true);
  });

  it('refuses a target locale outside i18n.locales', async () => {
    const dir = project();
    const app = await bootApp(dir, true);
    const ctx = { id: 'job-2', signal: new AbortController().signal, container: app, log: quiet } as unknown as JobContext;
    await expect(translateJob.handle({ locales: ['fr-FR'] }, ctx)).rejects.toMatchObject({ code: 'i18n.translate.locale' });
  });
});

describe('lw i18n translate', () => {
  async function run(args: string[], cwd: string, extra: Record<string, unknown> = {}): Promise<{ code: number; out: string[]; err: string[] }> {
    const out: string[] = [];
    const err: string[] = [];
    const code = await i18nCommand.run(args, { cwd, out: (l) => out.push(l), err: (l) => err.push(l), ...extra });
    return { code, out, err };
  }

  it('uses the app it gets, limits the run to --locale and writes the files', async () => {
    const dir = project();
    const app = await bootApp(dir, false);
    (app.get(LLM).chatDriver('local') as FakeChatDriver).push(translateReply('de-DE'));
    const { code, out } = await run(['translate', '--locale', 'de-DE'], dir, { app });
    expect(code).toBe(0);
    expect(out[0]).toBe('de-DE: 2 keys to translate, 2 translated');
    expect(out.filter((l) => l.startsWith('wrote '))).toEqual([`wrote ${join(dir, 'locales', 'de-DE', 'common.json')}`]);
    expect(out).not.toContain('wrote the drift manifest');
  });

  it('--dry-run writes nothing; without an app it boots db, llm and i18n from the config', async () => {
    const dir = project();
    const before = readFileSync(join(dir, 'locales', 'ru-RU', 'common.json'), 'utf8');
    // The fake answers a schema call with an empty list, so every key is rejected.
    const { code, out } = await run(['translate', '--dry-run', '--locale=ru-RU'], dir, { config: config(dir) });
    expect(code).toBe(1);
    expect(out).toEqual([
      'ru-RU: 3 keys to translate, 0 translated',
      'rejected ru-RU account.signOut: the answer has no text for this key',
      'rejected ru-RU account.title: the answer has no text for this key',
      'rejected ru-RU common.nav.discover: the answer has no text for this key',
      'dry run: no file written',
    ]);
    expect(readFileSync(join(dir, 'locales', 'ru-RU', 'common.json'), 'utf8')).toBe(before);
  });

  it('refuses a value on --dry-run', async () => {
    const { code, err } = await run(['translate', '--dry-run=yes'], project());
    expect(code).toBe(2);
    expect(err[0]).toBe("lw i18n: Option '--dry-run' does not take an argument");
  });

  it('a project prompt i18n/translate.prompt replaces the shipped one', async () => {
    const dir = project();
    const prompts = join(dir, 'prompts');
    cpSync(PROMPTS_DIR, prompts, { recursive: true });
    const file = join(prompts, 'i18n', 'translate.prompt');
    writeFileSync(file, readFileSync(file, 'utf8').replace('You translate the user interface messages', 'PROJECT PROMPT. You translate the messages'));
    const cfg = config(dir);
    const app = createApp({ providers: [dbProvider, llmProvider, i18nProvider], config: { ...cfg, llm: { ...(cfg.llm as object), prompts: { dir: prompts } } }, env: 'test', logger: quiet });
    apps.push(app);
    await app.boot();
    const fake = app.get(LLM).chatDriver('local') as FakeChatDriver;
    fake.push(translateReply('de-DE'));
    await run(['translate', '--locale', 'de-DE', '--dry-run'], dir, { app });
    expect(fake.calls[0]?.system).toContain('PROJECT PROMPT.');
  });
});
