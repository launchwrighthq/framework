import { join } from 'node:path';
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { localeChain, mailConfig, MailRenderer, mailTemplates, type MailTemplatesConfig, TemplateVersions, textDirection } from '../../../src/index.mts';

const FIXTURES = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures');
const TENANT_A = '0190f0f0-0000-7000-8000-00000000000a';
const TENANT_B = '0190f0f0-0000-7000-8000-00000000000b';
const VARS = { name: 'Ada <script>', count: 1, url: 'https://app.example.com/start?a=1&b=2' };

function templates(extra: Partial<MailTemplatesConfig> = {}): MailTemplatesConfig {
  return mailConfig.parse({
    templates: { dir: join(FIXTURES, 'templates'), layouts: { brand: join(FIXTURES, 'layouts', 'brand') }, ...extra },
  }).templates;
}

async function failure(promise: Promise<unknown>): Promise<any> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('MailRenderer with file templates', () => {
  const r = new MailRenderer(templates());

  it('renders subject, html and text in English with ICU plurals and escaped values', async () => {
    const mail = await r.render('welcome', 'en', VARS);
    expect(mail.subject).toBe('Welcome, Ada <script>');
    expect(mail.html).toContain('Hello Ada &lt;script&gt;');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('You have 1 new message.');
    expect(mail.html).toContain('href="https://app.example.com/start?a=1&amp;b=2"');
    expect(mail.html).toContain('<title>Welcome, Ada &lt;script&gt;</title>');
    expect(mail.html).toContain('lang="en"');
    expect(mail.text).toContain('Hello Ada <script>');
    expect(mail.text).toContain('You have 1 new message.');
    expect(mail.text).toContain('Open the app [https://app.example.com/start?a=1&b=2]');
    expect(mail.text).not.toContain('Your account is ready');
    expect(mail.html).toContain('Your account is ready');
  });

  it('falls back to English per key and along the locale chain', async () => {
    const de = await r.render('welcome', 'de', { ...VARS, count: 2 });
    expect(de.subject).toBe('Willkommen, Ada <script>');
    expect(de.html).toContain('Sie haben 2 neue Nachrichten.');
    expect(de.html).toContain('Open the app');
    expect(de.html).toContain('lang="de"');
    const deAt = await r.render('welcome', 'de-AT', VARS);
    expect(deAt.subject).toBe('Willkommen, Ada <script>');
    const pt = await r.render('welcome', 'pt-BR', VARS);
    expect(pt.subject).toBe('Welcome, Ada <script>');
    expect(localeChain('pt-BR', 'en')).toEqual(['pt-BR', 'pt', 'en']);
  });

  it('sets dir="rtl" for a right-to-left locale', async () => {
    expect(textDirection('ar-EG')).toBe('rtl');
    expect(textDirection('de')).toBe('ltr');
    expect((await r.render('welcome', 'ar', VARS)).html).toContain('dir="rtl"');
  });

  it('uses text.txt without escaping, and the layout of template.json from the theme', async () => {
    const mail = await r.render('receipt', 'en', { id: 'R-1', total: 12.5, order: { id: '42', url: 'https://shop.example/o/42?x=1&y=2' } }, { theme: 'brand' });
    expect(mail.subject).toBe('Receipt R-1');
    expect(mail.text).toBe('Total: €12.50\nOrder: 42 <https://shop.example/o/42?x=1&y=2>\n');
    expect(mail.html).toContain('brand-plain');
  });

  it('takes a layout from the theme folder, and from the built-in default theme when the folder lacks it', async () => {
    const brand = await r.render('welcome', 'en', VARS, { theme: 'brand' });
    expect(brand.html).toContain('brand-header');
    const def = await r.render('welcome', 'en', VARS);
    expect(def.html).not.toContain('brand-header');
    const err = await failure(r.render('receipt', 'en', { id: '1', total: 1, order: { id: '1', url: 'u' } }));
    expect(err).toMatchObject({ code: 'mail.layout.unknown' });
  });

  it('names the problem: unknown template, theme, variable, placeholder, message', async () => {
    expect(await failure(r.render('nope', 'en', {}))).toMatchObject({ code: 'mail.template.unknown' });
    expect(await failure(r.render('../etc', 'en', {}))).toMatchObject({ code: 'mail.template.id' });
    expect(await failure(r.render('welcome', 'en', VARS, { theme: 'neon' }))).toMatchObject({ code: 'mail.theme.unknown' });
    expect(await failure(r.render('welcome', 'en', { name: 'A', count: 1 }))).toMatchObject({ code: 'mail.template.var', context: { variable: 'url' } });
    expect(await failure(r.render('welcome', 'en', { url: 'u', count: 1 }))).toMatchObject({ code: 'mail.template.message', context: { key: 'subject' } });
  });

  it('check() accepts a good template and refuses bad MJML, bad ICU and an unknown placeholder', async () => {
    await r.check('welcome');
    expect(await failure(r.check('welcome', { parts: { body: '<mj-bogus>x</mj-bogus>' } }))).toMatchObject({ code: 'mail.template.mjml' });
    expect(await failure(r.check('welcome', { parts: { messages: { en: { cta: 'Open {' } } } }))).toMatchObject({ code: 'mail.template.message' });
    expect(await failure(r.check('welcome', { parts: { body: '<mj-text>{{ name }}</mj-text>' } }))).toMatchObject({ code: 'mail.template.placeholder' });
  });

  it('gives the sample variables of preview.json', async () => {
    expect(await r.previewVars('welcome')).toEqual({ name: 'Ada', count: 3, url: 'https://app.example.com/start?ref=mail&lang=en' });
    expect(await r.previewVars('receipt')).toEqual({});
  });

  it('reads a module template folder after the project folder', async () => {
    const withModule = new MailRenderer(templates());
    withModule.files.addModuleDir(join(FIXTURES, 'module-templates'));
    expect(withModule.files.dirs).toEqual([join(FIXTURES, 'templates'), join(FIXTURES, 'module-templates')]);
    expect((await withModule.render('welcome', 'en', VARS)).subject).toBe('Welcome, Ada <script>');
    const only = await withModule.render('module.only', 'en', { name: 'Ada' });
    expect(only.subject).toBe('Module only, Ada');
    expect(only.html).toContain('Only the module has it');
    expect((await failure(r.render('module.only', 'en'))).code).toBe('mail.template.unknown');
  });
});

describe('MailRenderer with overrides in mail_templates', () => {
  let db: Db | undefined;
  afterEach(async () => {
    await db?.close();
    db = undefined;
  });

  async function setup(extra: Partial<MailTemplatesConfig> = {}) {
    db = await createTestDb([mailTemplates]);
    const versions = new TemplateVersions(db);
    return { versions, r: new MailRenderer(templates(extra), () => versions) };
  }

  it('the newest active row wins; its messages come first, key by key', async () => {
    const { versions, r } = await setup();
    const v1 = await versions.publish('welcome', { messages: { en: { heading: 'Hi {name}, v1' } } });
    const v2 = await versions.publish('welcome', { body: '<mj-text>{{ t.heading }} / {{ t.cta }}</mj-text>', messages: { de: { cta: 'App öffnen' } } }, { createdBy: 'u1' });
    expect([v1.version, v2.version]).toEqual([1, 2]);
    const en = await r.render('welcome', 'en', VARS);
    expect(en.html).toContain('Hello Ada &lt;script&gt; / Open the app');
    const de = await r.render('welcome', 'de', VARS);
    expect(de.html).toContain('Hallo Ada &lt;script&gt; / App öffnen');
    await versions.setActive('welcome', 2, false);
    expect((await r.render('welcome', 'en', VARS)).html).toContain('Hi Ada &lt;script&gt;, v1');
    expect((await versions.versions('welcome')).map((v) => [v.version, v.active, v.createdBy])).toEqual([
      [2, false, 'u1'],
      [1, true, null],
    ]);
    expect(await failure(versions.setActive('welcome', 9, true))).toMatchObject({ code: 'mail.template.version' });
  });

  it('a tenant row wins over the row for every tenant, only in that tenant', async () => {
    const { versions, r } = await setup();
    await versions.publish('welcome', { messages: { en: { subject: 'Global {name}' } } });
    await versions.publish('welcome', { messages: { en: { subject: 'Tenant A {name}' } } }, { tenantId: TENANT_A });
    expect((await r.render('welcome', 'en', VARS, { tenantId: TENANT_A })).subject).toBe('Tenant A Ada <script>');
    expect((await r.render('welcome', 'en', VARS, { tenantId: TENANT_B })).subject).toBe('Global Ada <script>');
    expect((await r.render('welcome', 'en', VARS)).subject).toBe('Global Ada <script>');
    expect((await versions.publish('welcome', {}, { tenantId: TENANT_A })).version).toBe(2);
  });

  it('a row makes a template that has no files', async () => {
    const { versions, r } = await setup();
    await versions.publish('promo.spring', { body: '<mj-text>{{ t.line }}</mj-text>', messages: { en: { subject: 'Spring', line: 'Sale for {name}' } } });
    const mail = await r.render('promo.spring', 'fr', VARS);
    expect(mail.subject).toBe('Spring');
    expect(mail.text).toContain('Sale for Ada <script>');
  });

  it('overrides: false reads only the files', async () => {
    const { versions, r } = await setup({ overrides: false });
    await versions.publish('welcome', { messages: { en: { subject: 'From the table' } } });
    expect((await r.render('welcome', 'en', VARS)).subject).toBe('Welcome, Ada <script>');
  });
});
