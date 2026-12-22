// The settings routes with a key family and the custom scope `team`.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AUDIT } from '@launchwrighthq/audit';
import { CONFIG_REGISTRY, type ConfigDocument, configDocumentText, defineConfigRegistry, DYNAMIC_CONFIG } from '@launchwrighthq/config';
import { LaunchwrightError, provider, z } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { SettingField } from '../../../src/http/settings.mts';
import { bootConsole, json, OWNER, SYSTEM, T1, type TestConsole, VIEWER } from '../../support/console.mts';

const FAMILY = 'mail.share.{provider}';

const scopedRegistry = defineConfigRegistry(
  z.object({
    mail: z.object({
      share: z.object({ '{provider}': z.number().min(0).max(1).describe('The traffic share of one mail provider').meta({ scopes: ['team'] }) }),
      region: z.string().describe('The mail region').meta({ scopes: ['tenant'] }),
    }),
  }),
  { mail: { share: { '{provider}': 0.5 }, region: 'eu' } },
);

/** Binds the registry above in place of the one of `bootConsole`. */
const scopedProject = provider({
  name: 'scoped-config',
  register(app) {
    app.instance(CONFIG_REGISTRY, scopedRegistry);
  },
});

let t: TestConsole;
afterEach(async () => {
  await t.close();
});

const boot = async (): Promise<TestConsole> => bootConsole({ providers: [scopedProject], config: { config: { refreshMs: 0, listen: false, scopes: ['team'] } } });

async function fields(query = ''): Promise<SettingField[]> {
  return (await (await t.call(VIEWER.userId, `/v1/console/settings${query}`)).json()) as SettingField[];
}

describe('GET /v1/console/settings', () => {
  it('describes the family with its scopes and reads the custom scope id of the query', async () => {
    t = await boot();
    expect((await fields()).find((f) => f.key === FAMILY)).toMatchObject({ family: FAMILY, scopes: ['team'], effective: 0.5, source: 'default' });
    const put = await t.call(OWNER.userId, '/v1/console/settings/mail.share.resend', json('PUT', { value: 0.8, reason: 'pilot', scope: 'team', id: 'a1' }));
    expect(put.status).toBe(200);
    expect((await fields('?scope=team&id=a1')).find((f) => f.key === 'mail.share.resend')).toMatchObject({ family: FAMILY, effective: 0.8, source: 'team' });
    expect((await fields()).find((f) => f.key === 'mail.share.resend')).toMatchObject({ effective: 0.5, source: 'default' });
  });

  it('refuses a query scope that the project does not have', async () => {
    t = await boot();
    const bad = await t.call(VIEWER.userId, '/v1/console/settings?scope=group&id=g1');
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: 'config.scope.invalid' } });
  });
});

describe('PUT /v1/console/settings/:key', () => {
  it('writes a custom scope row and an audit row with the scope id', async () => {
    t = await boot();
    await t.call(OWNER.userId, '/v1/console/settings/mail.share.resend', json('PUT', { value: 0.8, reason: 'pilot', scope: 'team', id: 'a1' }));
    expect(t.app.get(DYNAMIC_CONFIG).forScope({ team: 'a1' }).get('mail.share.resend')).toBe(0.8);
    const page = await t.app.get(AUDIT).query({ tenantId: T1, entity: 'config', limit: 10 });
    expect(page.rows.map((r) => ({ entityId: r.entityId, before: r.before, after: r.after, meta: r.meta }))).toEqual([
      { entityId: 'mail.share.resend', before: { value: 0.5 }, after: { value: 0.8 }, meta: { reason: 'pilot', scope: 'team', scopeId: 'a1' } },
    ]);
  });

  it('refuses an unknown scope, a machine row, a missing scope id and the family pattern', async () => {
    t = await boot();
    const put = (key: string, body: Record<string, unknown>) => t.call(OWNER.userId, `/v1/console/settings/${encodeURIComponent(key)}`, json('PUT', { value: 0.1, reason: 'r', ...body }));
    const answers = [
      await put('mail.share.resend', { scope: 'region', id: 'r1' }),
      await put('mail.share.resend', { scope: 'machine' }),
      await put('mail.share.resend', { scope: 'team' }),
      await put(FAMILY, {}),
    ];
    expect(answers.map((r) => r.status)).toEqual([400, 400, 400, 400]);
    const codes = await Promise.all(answers.map(async (r) => ((await r.json()) as { error: { code: string } }).error.code));
    expect(codes).toEqual(['config.scope.invalid', 'api.input.invalid', 'config.scope.invalid', 'config.family.key']);
  });
});

describe('PUT /v1/console/settings/:key with an expected row', () => {
  it('answers 409 config.conflict when the row changed since the read', async () => {
    t = await boot();
    const put = (body: Record<string, unknown>) => t.call(OWNER.userId, '/v1/console/settings/mail.region', json('PUT', { reason: 'move', ...body }));
    expect((await put({ value: 'us', expected: null })).status).toBe(200);
    const late = await put({ value: 'ap', expected: null });
    expect(late.status).toBe(409);
    expect(await late.json()).toMatchObject({ error: { code: 'config.conflict' } });
    expect((await put({ value: 'ap', expected: { value: 'eu' } })).status).toBe(409);
    expect((await put({ value: 'ap', expected: { value: 'us' } })).status).toBe(200);
    expect(t.app.get(DYNAMIC_CONFIG).get('mail.region')).toBe('ap');
  });
});

describe('POST /v1/console/settings/:key/reset', () => {
  it('removes the row of the custom scope id', async () => {
    t = await boot();
    await t.call(OWNER.userId, '/v1/console/settings/mail.share.resend', json('PUT', { value: 0.8, reason: 'pilot', scope: 'team', id: 'a1' }));
    const reset = await t.call(OWNER.userId, '/v1/console/settings/mail.share.resend/reset', json('POST', { reason: 'done', scope: 'team', id: 'a1' }));
    expect(await reset.json()).toEqual({ key: 'mail.share.resend', removed: true });
    expect(t.app.get(DYNAMIC_CONFIG).forScope({ team: 'a1' }).get('mail.share.resend')).toBe(0.5);
  });

  it('answers 409 config.conflict when the row no longer holds the expected value', async () => {
    t = await boot();
    const reset = (expected: unknown) => t.call(OWNER.userId, '/v1/console/settings/mail.region/reset', json('POST', { reason: 'back', expected }));
    await t.call(OWNER.userId, '/v1/console/settings/mail.region', json('PUT', { value: 'us', reason: 'move' }));
    const stale = await reset({ value: 'eu' });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: 'config.conflict' } });
    expect((await reset(null)).status).toBe(409);
    expect(t.app.get(DYNAMIC_CONFIG).get('mail.region')).toBe('us');
    expect(await (await reset({ value: 'us' })).json()).toEqual({ key: 'mail.region', removed: true });
  });
});

describe('the settings routes with a key that only Python declares', () => {
  const BATCH = 'gpu.batch_size';
  const pythonDoc: ConfigDocument = {
    version: 1,
    entries: [{ key: BATCH, module: 'gpu', scope: 'global', schema: { type: 'integer', minimum: 1 }, default: 8, summary: 'Images in one batch' }],
  };

  async function bootPython(): Promise<TestConsole> {
    const file = join(await tmpDir(), 'config.json');
    await writeFile(file, configDocumentText(pythonDoc));
    return bootConsole({ providers: [scopedProject], config: { config: { refreshMs: 0, listen: false, scopes: ['team'], pythonKeys: ['app.keys'], document: file } } });
  }

  it('lists the Python key with its default and JSON Schema', async () => {
    t = await bootPython();
    expect((await fields()).find((f) => f.key === BATCH)).toMatchObject({ effective: 8, source: 'default', schema: { type: 'integer', minimum: 1 } });
  });

  it('checks a change of the Python key against its JSON Schema', async () => {
    t = await bootPython();
    const bad = await t.call(OWNER.userId, `/v1/console/settings/${BATCH}`, json('PUT', { value: 0, reason: 'r' }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: 'config.value.invalid' } });
    const good = await t.call(OWNER.userId, `/v1/console/settings/${BATCH}`, json('PUT', { value: 16, reason: 'bigger batches' }));
    expect(good.status).toBe(200);
    expect((await fields()).find((f) => f.key === BATCH)).toMatchObject({ effective: 16, source: 'global' });
  });
});

describe('the settings routes with a Python family per environment', () => {
  const FAMILY_KEY = 'gpu.group.{group}.daily';
  const MEMBER = 'gpu.group.video.daily';
  const LIMIT = { amount: '20', currency: 'USD' };
  const daily: ConfigDocument = {
    version: 1,
    entries: [
      {
        key: FAMILY_KEY,
        module: 'gpu',
        scope: 'global',
        scopes: ['environment'],
        schema: { anyOf: [{ type: 'object', properties: { amount: { type: 'string' }, currency: { type: 'string' } }, required: ['amount', 'currency'] }, { const: 'none' }, { type: 'null' }] },
        default: null,
        summary: 'The daily limit of one group',
      },
    ],
  };

  async function bootDaily(): Promise<TestConsole> {
    const file = join(await tmpDir(), 'config.json');
    await writeFile(file, configDocumentText(daily));
    return bootConsole({ providers: [scopedProject], config: { config: { refreshMs: 0, listen: false, scopes: ['team'], pythonKeys: ['app.keys'], document: file } } });
  }

  const put = (body: Record<string, unknown>) => t.call(OWNER.userId, `/v1/console/settings/${MEMBER}`, json('PUT', { reason: 'pilot', scope: 'environment', ...body }));
  const member = async (query = '') => (await fields(query)).find((f) => f.key === MEMBER);

  it('writes an object, the text none and null to the environment of the app', async () => {
    t = await bootDaily();
    expect((await fields()).find((f) => f.key === FAMILY_KEY)).toMatchObject({ type: 'json', nullable: true, scopes: ['environment'], environment: 'test' });
    for (const value of [LIMIT, 'none', null]) {
      expect((await put({ value })).status).toBe(200);
      expect(await member()).toMatchObject({ effective: value, source: 'environment', environment: 'test' });
    }
    expect((await put({ value: 'all' })).status).toBe(400);
    const page = await t.app.get(AUDIT).query({ tenantId: T1, entity: 'config', limit: 1 });
    expect(page.rows[0]?.meta).toEqual({ reason: 'pilot', scope: 'environment', scopeId: 'test' });
  });

  it('writes and reads the environment that the request names', async () => {
    t = await bootDaily();
    expect((await put({ value: LIMIT, id: 'production' })).status).toBe(200);
    expect(await member('?scope=environment&id=production')).toMatchObject({ effective: LIMIT, source: 'environment', environment: 'production' });
    expect(await member()).toMatchObject({ effective: null, source: 'default', environment: 'test' });
  });

  it('refuses a shared value from a writer whose role belongs to one tenant', async () => {
    t = await bootDaily();
    const rbac = t.app.get(RBAC);
    const role = await rbac.createRole(SYSTEM, { slug: 'settings', label: 'Settings', tenantId: T1 });
    await rbac.grant(SYSTEM, role.id, ['console.settings.write']);
    await rbac.assign(SYSTEM, VIEWER.userId, role.id, T1);
    const write = (path: string, init: RequestInit): Promise<Response> => t.call(VIEWER.userId, `/v1/console/settings/${path}`, init);
    const denied = [
      await write(MEMBER, json('PUT', { value: 'none', reason: 'pilot', scope: 'environment' })),
      await write(MEMBER, json('PUT', { value: 'none', reason: 'pilot' })),
      await write(`${MEMBER}/reset`, json('POST', { reason: 'back', scope: 'environment' })),
    ];
    const codes = await Promise.all(denied.map(async (res) => [res.status, ((await res.json()) as { error: { code: string } }).error.code]));
    expect(codes).toEqual(denied.map(() => [403, 'console.settings.write.global']));
    expect(await t.app.get(DYNAMIC_CONFIG).history(MEMBER)).toEqual([]);
    expect((await write('mail.region', json('PUT', { value: 'us', reason: 'move', scope: 'tenant' }))).status).toBe(200);
  });

  it('answers 400 with the message of a guard and writes no audit row', async () => {
    t = await bootDaily();
    t.app.get(DYNAMIC_CONFIG).guard('gpu.', () => Promise.reject(new LaunchwrightError('gpu.limit.shares', 'The shares are above the total.')));
    const refused = await put({ value: LIMIT });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: 'gpu.limit.shares', message: 'The shares are above the total.' } });
    expect(await t.app.get(DYNAMIC_CONFIG).history(MEMBER)).toEqual([]);
    expect((await t.app.get(AUDIT).query({ tenantId: T1, entity: 'config', limit: 10 })).rows).toEqual([]);
  });
});

describe('the settings routes with console.settings.auditActions', () => {
  it('writes the audit actions of the config for a change and a reset', async () => {
    const auditActions = { set: 'config.set', reset: 'config.reset' };
    t = await bootConsole({ providers: [scopedProject], config: { config: { refreshMs: 0, listen: false, scopes: ['team'] }, console: { settings: { auditActions } } } });
    expect((await t.call(OWNER.userId, '/v1/console/settings/mail.region', json('PUT', { value: 'us', reason: 'move' }))).status).toBe(200);
    expect((await t.call(OWNER.userId, '/v1/console/settings/mail.region/reset', json('POST', { reason: 'back' }))).status).toBe(200);
    const page = await t.app.get(AUDIT).query({ tenantId: T1, entity: 'config', limit: 10 });
    expect(page.rows.map((r) => r.action)).toEqual([auditActions.reset, auditActions.set]);
  });
});
