// Markup tokens: each reader gets the value of each token, the HTML body gets it escaped, the
// preview gets the example, and a page reads the values of a token once.
import { users } from '@launchwrighthq/auth/schema';
import { inArray } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { BROADCAST_MARKUP, defineMarkupToken, MarkupRegistry } from '../../../src/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp | undefined;
afterEach(async () => {
  await t?.app.shutdown();
  t = undefined;
});

/** Token `mail`: the email address of each reader, read in one query per page. */
function mailToken(reads: string[][]) {
  return defineMarkupToken({
    key: 'mail',
    label: 'Email address',
    example: 'ada@example.com',
    async values({ db, userIds }) {
      reads.push([...userIds]);
      const rows = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.id, [...userIds]));
      return new Map(rows.map((r) => [r.id, r.email ?? '']));
    },
  });
}

describe('MarkupRegistry', () => {
  it('fills each reader with its own value and reads a page once', async () => {
    const reads: string[][] = [];
    t = await testApp();
    t.app.get(BROADCAST_MARKUP).register(mailToken(reads));
    const a = await t.user({ email: 'a@example.com' });
    const b = await t.user({ email: 'b@example.com' });
    const c = await t.campaigns.create(TENANT, { name: 'Mail', channels: ['telegram'], audience: { criteria: {} }, words: { fallback: 'en', byLocale: { en: { text: 'Hi {mail}, {other}' } } } });
    await t.campaigns.send(TENANT, c.id);
    await t.pump();
    const textOf = (userId: string) => t?.tg.sent.find((d) => d.recipient.userId === userId)?.message.text;
    expect([textOf(a), textOf(b)]).toEqual(['Hi a@example.com, {other}', 'Hi b@example.com, {other}']);
    expect(reads).toHaveLength(1);
  });

  it('escapes the value in the HTML body and keeps the link as written', async () => {
    const registry = new MarkupRegistry().register(
      defineMarkupToken({ key: 'name', label: 'Name', example: 'Ada', values: () => Promise.resolve(new Map([['u1', '<b>Bo</b>']])) }),
    );
    const message = { text: 'Hi {name}', html: '<p>Hi {name}</p>', action: { label: 'Go {name}', url: '/a?n={name}' } };
    const [filled] = await registry.fill(undefined as never, TENANT, [{ userId: 'u1', message }]);
    expect(filled).toEqual({ text: 'Hi <b>Bo</b>', html: '<p>Hi &lt;b&gt;Bo&lt;/b&gt;</p>', action: { label: 'Go <b>Bo</b>', url: '/a?n={name}' } });
  });

  it('gives the example of each token for the preview', () => {
    const registry = new MarkupRegistry().register(defineMarkupToken({ key: 'name', label: 'Name', example: 'Ada', values: () => Promise.resolve(new Map()) }));
    expect(registry.example({ title: 'For {name}', text: '{name}!' })).toEqual({ title: 'For Ada', text: 'Ada!' });
    expect(registry.list()).toEqual([{ key: 'name', label: 'Name', example: 'Ada' }]);
  });

  it('refuses a second token of one key', () => {
    const token = defineMarkupToken({ key: 'name', label: 'Name', example: 'Ada', values: () => Promise.resolve(new Map()) });
    expect(() => new MarkupRegistry().register(token).register(token)).toThrow(expect.objectContaining({ code: 'broadcasts.markup.exists' }));
  });
});
