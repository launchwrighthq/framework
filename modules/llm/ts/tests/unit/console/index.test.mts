// The console endpoints of `llm` through `bootConsoleTest`: routes, leaves, the tenant rule of the
// ledger, the price table with a reason and an audit row, and prompt versions with their hashes.
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AUDIT } from '@launchwrighthq/audit';
import { bootConsoleTest, type ConsoleTest, json, OWNER_USER, SYSTEM, T1, T2 } from '@launchwrighthq/console/testing';
import { RBAC } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { type CallPageView, llmConsole, type PriceView, type PriceWriteResultView, type PromptFolderView, type PromptVersionsView, type PromptWriteResultView } from '../../../src/console/index.mts';
import type { LedgerRow } from '../../../src/index.mts';
import { LLM_LEDGER, llmProvider, llmTables } from '../../../src/store/index.mts';

const PROMPTS = join(import.meta.dirname, '../../../../fixtures/prompts');

/** Holds every llm leaf through a global role. */
const ADMIN = 'u-admin';
/** Holds every llm leaf through a role of tenant T1 only. */
const LOCAL = 'u-local';
/** Holds the read leaves only, through a global role. */
const READER = 'u-reader';
const NOBODY = 'u-nobody';

const ALL = ['console.enter', 'llm.calls.read', 'llm.prices.read', 'llm.prices.write', 'llm.prompts.read', 'llm.prompts.write'];

let t: ConsoleTest | undefined;
let seq = 0;

afterEach(async () => {
  await t?.close();
  t = undefined;
});

function promptDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lw-llm-console-'));
  cpSync(join(PROMPTS, 'demo'), join(dir, 'demo'), { recursive: true });
  return dir;
}

async function grantGlobal(test: ConsoleTest, userId: string, leaves: string[]): Promise<void> {
  const rbac = test.app.get(RBAC);
  seq += 1;
  const role = await rbac.createRole(SYSTEM, { slug: `llm-global-${seq}`, label: `Global ${seq}` });
  await rbac.grant(SYSTEM, role.id, leaves);
  await rbac.assign(SYSTEM, userId, role.id);
}

function row(over: Partial<LedgerRow>): LedgerRow {
  return {
    startedAt: new Date('2026-11-01T10:00:00Z'),
    task: 'chat.reply',
    modality: 'chat',
    profile: 'main',
    driver: 'anthropic',
    model: 'm1',
    chainPosition: 0,
    attempt: 1,
    status: 'ok',
    inputTokens: 100,
    outputTokens: 50,
    images: 0,
    requestChars: 10,
    responseChars: 20,
    latencyMs: 300,
    costUsd: 0.5,
    ...over,
  };
}

async function boot(llm: Record<string, unknown> = { prompts: { dir: promptDir(), overrides: true, cacheMs: 0 }, prices: { cacheMs: 0 } }): Promise<ConsoleTest> {
  const test = await bootConsoleTest({ providers: [llmProvider], tables: llmTables, config: { llm }, extensions: [llmConsole] });
  t = test;
  const ledger = test.app.get(LLM_LEDGER);
  await ledger.record(row({ tenantId: T1, promptName: 'demo/greet', promptHash: 'aaaaaaaaaaaa', stopReason: 'max_tokens' }));
  await ledger.record(row({ tenantId: T1, status: 'error', errorKind: 'rate', costUsd: null, startedAt: new Date('2026-11-01T11:00:00Z') }));
  await ledger.record(row({ tenantId: T2, costUsd: 1.25 }));
  await ledger.record(row({ tenantId: null, task: 'batch.sum' }));
  await grantGlobal(test, ADMIN, ALL);
  await grantGlobal(test, READER, ['console.enter', 'llm.calls.read', 'llm.prices.read', 'llm.prompts.read']);
  await test.grant(LOCAL, ALL);
  await test.grant(NOBODY, ['console.enter']);
  return test;
}

async function body<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

async function auditRows(test: ConsoleTest, action: string) {
  return (await test.app.get(AUDIT).query({ tenantId: T1, limit: 50 })).rows.filter((r) => r.action === action);
}

describe('llmConsole', () => {
  it('mounts each route under /v1/console with its id and registers the leaves', async () => {
    const test = await boot();
    expect(test.routes.routes.map((r) => [r.id, r.method, r.path])).toEqual(
      expect.arrayContaining([
        ['console.llm.calls.list', 'GET', '/v1/console/llm/calls'],
        ['console.llm.prices.list', 'GET', '/v1/console/llm/prices'],
        ['console.llm.prices.set', 'POST', '/v1/console/llm/prices'],
        ['console.llm.prompts.list', 'GET', '/v1/console/llm/prompts'],
        ['console.llm.prompts.versions', 'GET', '/v1/console/llm/prompts/versions'],
        ['console.llm.prompts.put', 'POST', '/v1/console/llm/prompts/versions'],
      ]),
    );
  });

  it('answers each read with its leaf, 403 without it, and 401 without an actor', async () => {
    const test = await boot();
    const paths = ['/v1/console/llm/calls', '/v1/console/llm/prices', '/v1/console/llm/prompts', '/v1/console/llm/prompts/versions?path=demo%2Fgreet.prompt'];
    const statuses: Array<[string, number, number, number]> = [];
    for (const path of paths) {
      statuses.push([path, (await test.call(READER, path)).status, (await test.call(NOBODY, path)).status, (await test.call(null, path)).status]);
    }
    expect(statuses).toEqual(paths.map((path) => [path, 200, 403, 401]));
    const price = json('POST', { driver: 'openai', model: 'gpt', inputUsdPerMtok: 1, reason: 'new model' });
    expect(await body(await test.call(READER, '/v1/console/llm/prices', price))).toMatchObject({ error: { code: 'api.permission.denied' } });
  });

  it('serves the shared price and prompt tables only to a leaf from a global role', async () => {
    const test = await boot();
    const cases: Array<[string, string]> = [
      ['/v1/console/llm/prices', 'llm.prices.global'],
      ['/v1/console/llm/prompts', 'llm.prompts.global'],
      ['/v1/console/llm/prompts/versions?path=demo%2F_tail.prompt', 'llm.prompts.global'],
    ];
    const seen: Array<{ path: string; local: number; body: unknown; leaks: boolean; admin: number }> = [];
    for (const [path] of cases) {
      const res = await test.call(LOCAL, path);
      const text = await res.text();
      seen.push({ path, local: res.status, body: JSON.parse(text), leaks: text.includes('Bye'), admin: (await test.call(ADMIN, path)).status });
    }
    expect(seen).toMatchObject(cases.map(([path, code]) => ({ path, local: 403, body: { error: { code } }, leaks: false, admin: 200 })));
    const owner = await test.call(OWNER_USER, '/v1/console/llm/prompts/versions?path=demo%2F_tail.prompt');
    expect(owner.status).toBe(200);
    expect(await owner.text()).toContain('Bye');
  });

  it('refuses a write from a reader without the write leaf', async () => {
    const test = await boot();
    const price = json('POST', { driver: 'openai', model: 'gpt', inputUsdPerMtok: 1, reason: 'new model' });
    expect(await body(await test.call(READER, '/v1/console/llm/prices', price))).toMatchObject({ error: { code: 'api.permission.denied' } });
  });
});

describe('Calls page', () => {
  it('gives a global reader every tenant, newest first, with totals and filters', async () => {
    const test = await boot();
    const all = await body<CallPageView>(await test.call(READER, '/v1/console/llm/calls'));
    expect(all.total).toBe(4);
    expect(all.rows[0]).toMatchObject({ status: 'error', errorKind: 'rate', costUsd: null, stopReason: null });
    expect(all.totals).toEqual({ calls: 4, errors: 1, inputTokens: 400, outputTokens: 200, costUsd: 2.25 });
    const none = await body<CallPageView>(await test.call(READER, '/v1/console/llm/calls?tenantId=none'));
    expect(none.rows.map((r) => r.task)).toEqual(['batch.sum']);
    const t2 = await body<CallPageView>(await test.call(READER, `/v1/console/llm/calls?tenantId=${T2}`));
    expect(t2.totals).toMatchObject({ calls: 1, costUsd: 1.25 });
    const hash = await body<CallPageView>(await test.call(READER, '/v1/console/llm/calls?promptHash=aaaaaaaaaaaa'));
    expect(hash.rows).toHaveLength(1);
    expect(hash.rows[0]).toMatchObject({ promptName: 'demo/greet', promptHash: 'aaaaaaaaaaaa', tenantId: T1, stopReason: 'max_tokens' });
    const page = await body<CallPageView>(await test.call(READER, '/v1/console/llm/calls?status=ok&pageSize=1&page=2'));
    expect(page).toMatchObject({ total: 3, rows: [expect.objectContaining({ status: 'ok' })] });
    expect((await test.call(READER, '/v1/console/llm/calls?promptHash=nothex')).status).toBe(400);
  });

  it('keeps a reader through a tenant role to its own tenant', async () => {
    const test = await boot();
    const own = await body<CallPageView>(await test.call(LOCAL, `/v1/console/llm/calls?tenantId=${T2}`));
    expect(own.total).toBe(2);
    expect(own.rows.every((r) => r.tenantId === T1)).toBe(true);
  });
});

describe('Prices page', () => {
  it('adds a rate with a reason, writes an audit row with the rate before, and shows the rate in force', async () => {
    const test = await boot();
    const first = json('POST', { driver: 'anthropic', model: 'm1', inputUsdPerMtok: 5, outputUsdPerMtok: 25, effectiveFrom: '2026-01-01T00:00:00Z', reason: 'launch price' });
    expect((await test.call(ADMIN, '/v1/console/llm/prices', first)).status).toBe(200);
    const res = await test.call(ADMIN, '/v1/console/llm/prices', json('POST', { driver: 'anthropic', model: 'm1', inputUsdPerMtok: 4, outputUsdPerMtok: 20, source: 'pricing page', reason: 'price cut' }));
    expect(res.status).toBe(200);
    const saved = await body<PriceWriteResultView>(res);
    expect(saved).toMatchObject({ id: 'anthropic/m1', inputUsdPerMtok: 4, source: 'pricing page', reason: 'price cut', inForce: true });

    const rows = await auditRows(test, 'llm.prices.write');
    expect(rows).toHaveLength(2);
    const cut = rows.find((r) => (r.after as { reason?: string }).reason === 'price cut');
    expect(cut).toMatchObject({ entity: 'llm.prices', entityId: 'anthropic/m1', before: { inputUsdPerMtok: 5 }, after: { inputUsdPerMtok: 4, reason: 'price cut' } });
    expect(rows.find((r) => (r.after as { reason?: string }).reason === 'launch price')?.before).toBeNull();

    const all = await body<{ rows: PriceView[] }>(await test.call(READER, '/v1/console/llm/prices'));
    expect(all.rows.map((r) => [r.inputUsdPerMtok, r.inForce])).toEqual([
      [4, true],
      [5, false],
    ]);
    const current = await body<{ rows: PriceView[] }>(await test.call(READER, '/v1/console/llm/prices?current=true'));
    expect(current.rows.map((r) => r.inputUsdPerMtok)).toEqual([4]);
  });

  it('refuses a write without a reason, with a bad rate, or from a tenant role', async () => {
    const test = await boot();
    const noReason = await test.call(ADMIN, '/v1/console/llm/prices', json('POST', { driver: 'openai', model: 'gpt', inputUsdPerMtok: 1 }));
    expect(noReason.status).toBe(400);
    expect(await body(noReason)).toMatchObject({ error: { code: 'api.input.invalid', fields: { reason: expect.any(Array) } } });
    expect((await test.call(ADMIN, '/v1/console/llm/prices', json('POST', { driver: 'openai', model: 'gpt', inputUsdPerMtok: -1, reason: 'x' }))).status).toBe(400);
    const local = await test.call(LOCAL, '/v1/console/llm/prices', json('POST', { driver: 'openai', model: 'gpt', inputUsdPerMtok: 1, reason: 'x' }));
    expect(local.status).toBe(403);
    expect(await body(local)).toMatchObject({ error: { code: 'llm.prices.global' } });
    expect(await auditRows(test, 'llm.prices.write')).toHaveLength(0);
  });
});

describe('Prompts page', () => {
  it('lists each file with its kind, version, hash and readers', async () => {
    const test = await boot();
    const folder = await body<PromptFolderView>(await test.call(READER, '/v1/console/llm/prompts'));
    expect(folder.overrides).toBe(true);
    const greet = folder.rows.find((f) => f.path === 'demo/greet.prompt');
    expect(greet).toMatchObject({ kind: 'call', name: 'demo/greet', version: 0, onDisk: true, faults: [] });
    expect(greet?.hash).toMatch(/^[0-9a-f]{12}$/);
    expect(folder.rows.find((f) => f.path === 'demo/_tail.prompt')).toMatchObject({ kind: 'fragment', hash: null, usedBy: expect.arrayContaining(['demo/greet']) });
    expect(folder.rows.find((f) => f.path === 'demo/words.yaml')?.kind).toBe('table');
    const calls = await body<PromptFolderView>(await test.call(READER, '/v1/console/llm/prompts?kind=call'));
    expect(calls.rows.every((f) => f.kind === 'call')).toBe(true);
  });

  it('adds a version with a reason, gives the new hash of each reader, and audits it', async () => {
    const test = await boot();
    const before = await body<PromptFolderView>(await test.call(READER, '/v1/console/llm/prompts'));
    const oldHash = before.rows.find((f) => f.path === 'demo/greet.prompt')?.hash;
    const text = '---\ndescription: A fixture sign-off.\nvariables:\n  name: who is greeted\n---\nSee you, {{ name }}.\n';
    const res = await test.call(ADMIN, '/v1/console/llm/prompts/versions', json('POST', { path: 'demo/_tail.prompt', body: text, reason: 'warmer sign-off' }));
    expect(res.status).toBe(200);
    const saved = await body<PromptWriteResultView>(res);
    expect(saved.version).toBe(1);
    expect(saved.hashes['demo/greet']).toMatch(/^[0-9a-f]{12}$/);
    expect(saved.hashes['demo/greet']).not.toBe(oldHash);

    const after = await body<PromptFolderView>(await test.call(READER, '/v1/console/llm/prompts'));
    expect(after.rows.find((f) => f.path === 'demo/greet.prompt')?.hash).toBe(saved.hashes['demo/greet']);
    expect(after.rows.find((f) => f.path === 'demo/_tail.prompt')?.version).toBe(1);

    const versions = await body<PromptVersionsView>(await test.call(READER, '/v1/console/llm/prompts/versions?path=demo%2F_tail.prompt'));
    expect(versions.kind).toBe('fragment');
    expect(versions.versions.map((v) => [v.version, v.current, v.hashes['demo/greet']])).toEqual([
      [0, false, oldHash],
      [1, true, saved.hashes['demo/greet']],
    ]);
    expect(versions.versions[1]?.body).toBe(text);

    const [audit] = await auditRows(test, 'llm.prompts.write');
    expect(audit).toMatchObject({
      entity: 'llm.prompts',
      entityId: 'demo/_tail.prompt',
      before: { version: 0, hashes: { 'demo/greet': oldHash } },
      after: { version: 1, reason: 'warmer sign-off' },
    });
  });

  it('refuses a text that breaks the format, an unknown file, a tenant role and a missing reason', async () => {
    const test = await boot();
    const url = '/v1/console/llm/prompts/versions';
    const bad = await test.call(ADMIN, url, json('POST', { path: 'demo/greet.prompt', body: '{% block system %}{{ nobody }}{% endblock %}', reason: 'x' }));
    expect(bad.status).toBe(400);
    expect(await body(bad)).toMatchObject({ error: { code: 'llm.prompts.invalid' } });
    const unknown = await test.call(ADMIN, url, json('POST', { path: 'demo/nothing.prompt', body: 'x', reason: 'x' }));
    expect(unknown.status).toBe(404);
    expect((await test.call(READER, `${url}?path=demo%2Fnothing.prompt`)).status).toBe(404);
    const local = await test.call(LOCAL, url, json('POST', { path: 'demo/_tail.prompt', body: 'x', reason: 'x' }));
    expect(await body(local)).toMatchObject({ error: { code: 'llm.prompts.global' } });
    expect((await test.call(ADMIN, url, json('POST', { path: 'demo/_tail.prompt', body: 'x' }))).status).toBe(400);
    expect(await auditRows(test, 'llm.prompts.write')).toHaveLength(0);
  });

  it('answers 409 when the override layer is off and 404 when no prompt folder is set', async () => {
    const off = await boot({ prompts: { dir: promptDir(), overrides: false } });
    const res = await off.call(ADMIN, '/v1/console/llm/prompts/versions', json('POST', { path: 'demo/_tail.prompt', body: 'x', reason: 'x' }));
    expect(res.status).toBe(409);
    expect(await body(res)).toMatchObject({ error: { code: 'llm.prompts.inactive' } });
    expect((await body<PromptFolderView>(await off.call(READER, '/v1/console/llm/prompts'))).overrides).toBe(false);
    await off.close();
    const none = await boot({});
    const missing = await none.call(READER, '/v1/console/llm/prompts');
    expect(missing.status).toBe(404);
    expect(await body(missing)).toMatchObject({ error: { code: 'llm.prompts.missing' } });
  });
});
