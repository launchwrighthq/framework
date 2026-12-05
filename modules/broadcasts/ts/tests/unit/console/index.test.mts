// The console endpoints of broadcasts (`broadcastsConsole`): the composer options, the live count,
// the translation draft, the templates, and a campaign write with its audit row.
import { randomBytes } from 'node:crypto';
import { auditLog } from '@launchwrighthq/audit';
import { authProvider, authTables, USERS } from '@launchwrighthq/auth';
import { cacheProvider } from '@launchwrighthq/cache';
import { bootConsoleTest, type ConsoleTest, json, T1 } from '@launchwrighthq/console/testing';
import { DB } from '@launchwrighthq/db';
import { mailProvider } from '@launchwrighthq/mail';
import { notifyProvider, notifyTables } from '@launchwrighthq/notify';
import { queueProvider } from '@launchwrighthq/queue';
import { createQueueTables } from '@launchwrighthq/queue/testing';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { broadcastsConsole } from '../../../src/console/index.mts';
import { BROADCAST_TRANSLATOR, broadcastsProvider, broadcastsTables, type CampaignView } from '../../../src/index.mts';
import { fakeTranslator, makeWords } from '../../../src/testing/index.mts';

const WRITER = 'u-writer';
const READER = 'u-reader';

let t: ConsoleTest;
afterEach(async () => {
  await t.close();
});

async function boot(withTranslator = true): Promise<ConsoleTest> {
  t = await bootConsoleTest({
    providers: [queueProvider, secretsProvider, mailProvider, cacheProvider, notifyProvider, authProvider, broadcastsProvider],
    tables: [...authTables, ...notifyTables, ...broadcastsTables],
    extensions: [broadcastsConsole],
    config: {
      queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: 'a-test-secret-that-is-long-enough-1234', methods: { default: 'fake', drivers: { fake: {} } } },
      notify: { digest: { enabled: false }, retention: { enabled: false } },
    },
    seed: async (app) => {
      await createQueueTables(app.get(DB));
      if (withTranslator) app.instance(BROADCAST_TRANSLATOR, fakeTranslator());
    },
  });
  await t.grant(WRITER, ['broadcasts.read', 'broadcasts.write', 'broadcasts.send', 'broadcasts.templates.write']);
  await t.grant(READER, ['broadcasts.read']);
  return t;
}

const bodyOf = async <T,>(res: Response): Promise<T> => (await res.json()) as T;

describe('GET /v1/console/broadcasts/options', () => {
  it('lists the core criteria, the channels and the translation switch', async () => {
    await boot();
    const opts = await bodyOf<{ criteria: Array<{ key: string }>; channels: string[]; translate: boolean; abtests: boolean }>(await t.call(READER, '/v1/console/broadcasts/options'));
    expect(opts.criteria.map((c) => c.key)).toEqual(['locales', 'channels', 'signupAge', 'lastSeen', 'tenants', 'roles']);
    expect([opts.channels, opts.translate, opts.abtests]).toEqual([['in-app'], true, false]);
  });
});

describe('POST /v1/console/broadcasts/audience/count', () => {
  it('counts the people of the criteria in the tenant of the operator', async () => {
    await boot();
    await t.app.get(USERS).create(T1, { email: 'ada@example.com', locale: 'de' });
    await t.app.get(USERS).create(T1, { email: 'bob@example.com', locale: 'en' });
    const res = await t.call(READER, '/v1/console/broadcasts/audience/count', json('POST', { criteria: { locales: ['de'] } }));
    expect(await bodyOf(res)).toEqual({ count: 1 });
  });
});

describe('POST /v1/console/broadcasts/translate', () => {
  it('gives a draft per target locale', async () => {
    await boot();
    const res = await t.call(WRITER, '/v1/console/broadcasts/translate', json('POST', { from: 'en', to: ['de'], message: { text: 'Hello' } }));
    expect(await bodyOf(res)).toEqual({ drafts: { de: { text: '[de] Hello' } } });
  });

  it('answers 501 without the llm module', async () => {
    await boot(false);
    const res = await t.call(WRITER, '/v1/console/broadcasts/translate', json('POST', { from: 'en', to: ['de'], message: { text: 'Hello' } }));
    expect([res.status, (await bodyOf<{ error: { code: string } }>(res)).error.code]).toEqual([501, 'broadcasts.translate.unavailable']);
  });
});

describe('/v1/console/broadcasts/templates', () => {
  it('saves a template, lists it, and refuses a second one with the same name in another case', async () => {
    await boot();
    const tpl = { name: 'Weekly', channels: ['in-app'], words: makeWords({ en: 'This week' }) };
    expect((await t.call(WRITER, '/v1/console/broadcasts/templates', json('POST', tpl))).status).toBe(201);
    const again = await t.call(WRITER, '/v1/console/broadcasts/templates', json('POST', { ...tpl, name: 'WEEKLY' }));
    expect([again.status, (await bodyOf<{ error: { code: string } }>(again)).error.code]).toEqual([409, 'broadcasts.template.exists']);
    const { rows } = await bodyOf<{ rows: Array<{ name: string }> }>(await t.call(READER, '/v1/console/broadcasts/templates'));
    expect(rows.map((r) => r.name)).toEqual(['Weekly']);
  });

  it('refuses a template write without broadcasts.templates.write', async () => {
    await boot();
    const res = await t.call(READER, '/v1/console/broadcasts/templates', json('POST', { name: 'X', channels: ['in-app'], words: makeWords({ en: 'x' }) }));
    expect(res.status).toBe(403);
  });
});

describe('POST /v1/console/broadcasts', () => {
  it('creates a draft and writes an audit row', async () => {
    await boot();
    const res = await t.call(WRITER, '/v1/console/broadcasts', json('POST', { name: 'Hello all', channels: ['in-app'], words: makeWords({ en: 'Hello' }) }));
    const made = await bodyOf<CampaignView>(res);
    expect([res.status, made.state]).toEqual([201, 'draft']);
    const audit = await t.app.get(DB).select().from(auditLog);
    expect(audit.map((a) => a.action)).toContain('broadcasts.write');
  });
});
