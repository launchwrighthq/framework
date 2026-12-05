// The project extends the framework with no framework edit. It adds a cache driver with
// `extend()`, replaces the MAIL binding, overrides a module mail template, and changes a config
// default. The stub and the no-edit checks read source files: they are in
// tests/guards/extension.test.mts.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CACHE, MemoryCacheDriver } from '@launchwrighthq/cache';
import { CONFIG } from '@launchwrighthq/kernel';
import { MAIL, MailManager } from '@launchwrighthq/mail';
import { afterEach, describe, expect, it } from 'vitest';
import { bindings, type Booted, bootPlayground, configWith, request, signedIn } from '../support/playground.mts';

/** A project driver: the memory cache that counts its reads. */
class CountingCache extends MemoryCacheDriver {
  reads = 0;
  override async get<T = unknown>(key: string): Promise<T | undefined> {
    this.reads += 1;
    return super.get<T>(key);
  }
}

/** A project replacement of the mail manager binding. */
class TaggedMailManager extends MailManager {}

const open: Booted[] = [];
afterEach(async () => {
  for (const b of open.splice(0)) await b.app.shutdown();
});


describe('extension without a framework edit', () => {
  it('adds a driver with extend(), replaces a binding and changes a config default', async () => {
    const counting = new CountingCache();
    const project = bindings('extension', ['cache', 'mail'], (app) => {
      app.get(CACHE).extend('counting', () => counting);
      app.singleton(MAIL, (c) => new TaggedMailManager(c.get(CONFIG).section('mail'), c));
    });
    const config = configWith((c) => {
      c.drivers['local'] = { ...c.drivers['local'], cache: 'counting' };
      c.modules['http'] = { ...c.modules['http'], bodyLimit: '1kb' };
    });
    const booted = await bootPlayground({ config, extra: [project] });
    open.push(booted);

    const cache = booted.app.get(CACHE).driver();
    await cache.set('k', 1);
    expect(await cache.get('k')).toBe(1);
    expect(counting.reads).toBeGreaterThan(0);

    expect(booted.app.get(MAIL)).toBeInstanceOf(TaggedMailManager);
    expect(booted.app.bindings().find((b) => b.token === 'mail')?.boundBy).toBe('extension');

    const big = JSON.stringify({ title: 'x'.repeat(4096) });
    const { cookie } = await signedIn(booted.app, ['notes.write']);
    const csrf = 'e'.repeat(32);
    const headers = { 'content-type': 'application/json', cookie: `${cookie}; __Host-lw_csrf=${csrf}`, 'x-csrf-token': csrf };
    const res = await request(booted.hono, '/v1/notes', { method: 'POST', body: big, headers });
    expect(res.status).toBe(413);
  });

  it('overrides the auth mail template with a project file, and an override row beats both', async () => {
    const vars = { url: 'https://playground.test/account/auth/magic-link/confirm?t=abc', minutes: 15 };
    // An empty templates folder in the worker temp folder: only the module files remain.
    const empty = await mkdtemp(join(tmpdir(), 'lw-mail-'));
    const moduleOnly = await bootPlayground({ config: configWith((c) => void (c.modules['mail'] = { ...c.modules['mail'], templates: { dir: empty } })) });
    open.push(moduleOnly);
    const fromModule = await moduleOnly.app.get(MAIL).render('auth.magic-link', 'en', vars);
    expect(fromModule.subject).toBe('Your sign-in link');
    expect(fromModule.text).toContain('expires in 15 minutes');

    // The playground owns mail/templates/auth.magic-link/: the project file replaces the module file.
    const booted = await bootPlayground();
    open.push(booted);
    const mail = booted.app.get(MAIL);
    const fromProject = await mail.render('auth.magic-link', 'en', vars);
    expect(fromProject.subject).toBe('Sign in to the playground');
    expect(fromProject.html).toContain('Your playground sign-in link');
    expect(fromProject.html).toContain('href="https://playground.test/account/auth/magic-link/confirm?t=abc"');

    // A row of mail_templates replaces the subject; the body still comes from the project file.
    await mail.templates.publish('auth.magic-link', { messages: { en: { subject: 'Sign in (console edit)' } } });
    const fromRow = await mail.render('auth.magic-link', 'en', vars);
    expect(fromRow.subject).toBe('Sign in (console edit)');
    expect(fromRow.html).toContain('Your playground sign-in link');
  });
});
