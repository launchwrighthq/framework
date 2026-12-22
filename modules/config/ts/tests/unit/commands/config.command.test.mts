import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, openDb, type PythonRunner } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configCommand, type ConfigCommandOptions, type ConfigDocumentEntry, configTables, parseValue } from '../../../src/index.mts';
import { contractErrors } from '../../support/paths.mts';
import { BATCH_KEY, DAILY_KEY, dailyEntry, projectDocument, pythonEntries, writeDocument } from '../../support/python-document.mts';
import { registry } from '../../support/registry.mts';
import { CUSTOM_SCOPES, PRECEDENCE, scopedRegistry } from '../../support/scoped.mts';

let cwd: string;
let dataDir: string;

beforeAll(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'lw-config-'));
  dataDir = join(cwd, 'pglite');
  const db = openDb({ driver: 'pglite', dataDir });
  await createTables(db, configTables);
  await db.close();
});
afterAll(async () => {
  await rm(cwd, { recursive: true, force: true });
});

async function lw(args: string[], extra: Partial<ConfigCommandOptions> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await configCommand.run(args, {
    cwd,
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    registry,
    config: { db: { driver: 'pglite', dataDir }, config: { machineId: 'cli-box' } },
    connect: async (): Promise<Db> => openDb({ driver: 'pglite', dataDir }),
    actor: 'tester',
    ...extra,
  });
  return { code, out, err };
}

describe('lw config', () => {
  it('export writes contracts/config.json in the contract format', async () => {
    const r = await lw(['export']);
    expect(r).toMatchObject({ code: 0, out: ['wrote contracts/config.json (6 keys)'] });
    const doc = JSON.parse(await readFile(join(cwd, 'contracts/config.json'), 'utf8')) as unknown;
    expect(contractErrors(doc)).toBe('');
    expect((await lw(['export', '--out', 'out/c.json'])).out).toEqual(['wrote out/c.json (6 keys)']);
  });

  it('set, get, list, history and reset', async () => {
    expect(await lw(['get', 'feed.mode'])).toMatchObject({ code: 0, out: ['"safe"'] });
    expect(await lw(['set', 'feed.mode', 'fast', '--reason', 'try it'])).toMatchObject({ code: 0, out: ['set feed.mode (global)'] });
    expect(await lw(['set', 'abuse.signup_limit_per_hour', '7', '--reason', 'pilot', '--scope', 'tenant', '--id', 't1', '--actor', 'ann'])).toMatchObject({ code: 0 });
    expect((await lw(['get', 'feed.mode'])).out).toEqual(['"fast"']);
    expect((await lw(['get', 'abuse.signup_limit_per_hour', '--tenant', 't1'])).out).toEqual(['7']);
    const list = await lw(['list', '--tenant', 't1']);
    expect(list.out).toContain('feed.mode = "fast" (global)');
    expect(list.out).toContain('abuse.signup_limit_per_hour = 7 (tenant)');
    expect(list.out).toContain('worker.api_key = "[secret]" (default)');
    expect(await lw(['reset', 'feed.mode', '--reason', 'done'])).toMatchObject({ code: 0, out: ['reset feed.mode (global)'] });
    const history = await lw(['history', 'feed.mode']);
    expect(history.out).toHaveLength(2);
    expect(history.out[0]).toMatch(/ global "fast" -> reset by tester: done$/);
    expect(history.out[1]).toMatch(/ global \(none\) -> "fast" by tester: try it$/);
  });

  it('set and unset with a stale --expected fail with config.conflict', async () => {
    const at = ['--reason', 'cap', '--scope', 'tenant', '--id', 't5'];
    const key = 'abuse.signup_limit_per_hour';
    expect(await lw(['set', key, '5', ...at, '--expected-none'])).toMatchObject({ code: 0, out: [`set ${key} (tenant)`] });
    expect(await lw(['set', key, '6', ...at, '--expected-none'])).toMatchObject({ code: 1, err: [expect.stringMatching(/^config\.conflict:/)] });
    expect(await lw(['set', key, '6', ...at, '--expected', '4'])).toMatchObject({ code: 1, err: [expect.stringMatching(/^config\.conflict:/)] });
    expect(await lw(['unset', key, ...at, '--expected', '4'])).toMatchObject({ code: 1, err: [expect.stringMatching(/^config\.conflict:/)] });
    expect((await lw(['get', key, '--tenant', 't5'])).out).toEqual(['5']);
    expect(await lw(['unset', key, ...at, '--expected', '5'])).toMatchObject({ code: 0, out: [`reset ${key} (tenant)`] });
    const both = await lw(['reset', key, ...at, '--expected', '5', '--expected-none']);
    expect([both.code, both.err[0]]).toEqual([2, 'give --expected or --expected-none, not both']);
  });

  it('get prints an invalid stored value with its reason and list reads past it', async () => {
    const db = openDb({ driver: 'pglite', dataDir });
    try {
      await db.execute(sql`insert into config_overrides (key, scope, scope_id, value, updated_by, reason) values ('abuse.blocked_countries', 'global', '', '["USA"]'::jsonb, 'sql', 'bad row')`);
    } finally {
      await db.close();
    }
    const get = await lw(['get', 'abuse.blocked_countries']);
    expect(get.code).toBe(0);
    expect(get.out).toEqual([expect.stringMatching(/^\["USA"\] \(invalid: 0: .+\)$/)]);
    expect((await lw(['list'])).out).toContainEqual(expect.stringMatching(/^abuse\.blocked_countries = \[\] \(default, invalid: 0: .+\)$/));
  });

  it('refuses a secret key, a bad value and a missing reason', async () => {
    expect(await lw(['set', 'worker.api_key', 'x', '--reason', 'r'])).toMatchObject({ code: 1, err: [expect.stringMatching(/^config\.secret:/)] });
    expect(await lw(['set', 'abuse.signup_limit_per_hour', '-3', '--reason', 'r'])).toMatchObject({ code: 1, err: [expect.stringMatching(/^config\.value\.invalid:/)] });
    const noReason = await lw(['set', 'feed.mode', 'fast']);
    expect(noReason.code).toBe(2);
    expect(noReason.err[0]).toBe('--reason is required');
  });

  it('prints usage for an unknown subcommand or flag, and needs a registry', async () => {
    expect((await lw(['nope'])).code).toBe(2);
    expect((await lw(['get', 'feed.mode', '--bad', '1'])).err[0]).toMatch(/^Unknown option '--bad'/);
    expect(await lw(['list'], { registry: undefined })).toMatchObject({ code: 2, err: [expect.stringMatching(/config\.registry\.missing/)] });
    expect(await lw(['get', 'feed.nope'])).toMatchObject({ code: 1, err: [expect.stringMatching(/^config\.key\.unknown:/)] });
  });

  it('import prints the keys it would move in a dry run and names the rows it keeps in history', async () => {
    const db = openDb({ driver: 'pglite', dataDir });
    try {
      await db.execute(sql`create table legacy_config (key text primary key, value text not null, updated_by text not null, updated_at timestamptz not null default now())`);
      await db.execute(
        sql`insert into legacy_config (key, value, updated_by) values ('feed.mode', '"fast"', 'op:admin'), ('feed.banner', 'not json', 'op:admin'), ('feed.nope', '1', 'op:admin')`,
      );
    } finally {
      await db.close();
    }
    const r = await lw(['import', '--table', 'legacy_config', '--audit-table', 'none', '--dry-run']);
    expect(r).toEqual({
      code: 0,
      out: ['would import feed.mode', 'would import feed.banner (import.text)', 'would import 2 values and 2 audit rows, 1 rows in history only'],
      err: ['history only feed.nope: the registry has no such key'],
    });
  });

  it('import moves scoped and renamed rows and appends to a config_audit with rows', async () => {
    const db = openDb({ driver: 'pglite', dataDir });
    try {
      await db.execute(sql`create table scoped_config (key text not null, value text not null, updated_by text not null, owner text)`);
      await db.execute(sql`insert into scoped_config values ('legacy.REQUESTS_PER_HOUR', '9', 'op:admin', 'tenant:t9'), ('old.banner', '"hi"', 'op:admin', null)`);
    } finally {
      await db.close();
    }
    await writeFile(join(cwd, 'renames.json'), JSON.stringify({ 'old.banner': 'feed.banner' }));
    expect((await lw(['set', 'feed.banner', 'before', '--reason', 'an audit row before the import'])).code).toBe(0);
    const args = ['import', '--table', 'scoped_config', '--audit-table', 'none', '--scope-column', 'owner', '--rename', 'legacy.REQUESTS_PER_HOUR=abuse.signup_limit_per_hour', '--rename-file', 'renames.json'];
    expect(await lw(args)).toMatchObject({ code: 1, err: [expect.stringMatching(/^config\.import\.not_empty:/)] });
    expect(await lw([...args, '--append'])).toEqual({
      code: 0,
      out: ['imported abuse.signup_limit_per_hour (tenant:t9)', 'imported feed.banner', 'imported 2 values and 2 audit rows, 0 rows in history only'],
      err: [],
    });
    expect((await lw(['get', 'abuse.signup_limit_per_hour', '--tenant', 't9'])).out).toEqual(['9']);
    expect((await lw(['get', 'feed.banner'])).out).toEqual(['"hi"']);
    expect((await lw([...args, '--rename', 'bad'])).err[0]).toBe('--rename takes <old key>=<new key>, not "bad"');
  });

  it('import reads a column map and epoch seconds, and refuses a bad map or unit', async () => {
    const db = openDb({ driver: 'pglite', dataDir });
    try {
      await db.execute(sql`create table settings_kv (name text primary key, value text not null, set_by text not null, updated_at double precision not null)`);
      await db.execute(sql`insert into settings_kv values ('feed.mode', '"fast"', 'op:admin', 1763500000)`);
    } finally {
      await db.close();
    }
    const args = ['import', '--table', 'settings_kv', '--audit-table', 'none', '--dry-run'];
    expect(await lw([...args, '--column-map', 'key=name,updated_by=set_by', '--epoch-unit', 's'])).toEqual({
      code: 0,
      out: ['would import feed.mode', 'would import 1 values and 1 audit rows, 0 rows in history only'],
      err: [],
    });
    expect((await lw([...args, '--column-map', 'owner=set_by'])).err[0]).toBe(
      '--column-map takes <column>=<legacy column> pairs with a column of key, value, old_value, new_value, updated_by, updated_at, created_at, reason, not "owner=set_by"',
    );
    expect((await lw([...args, '--epoch-unit', 'us'])).err[0]).toBe('--epoch-unit takes s or ms, not "us"');
  });

  it('parses a value as JSON, else as text', () => {
    expect(parseValue('7')).toBe(7);
    expect(parseValue('["DE"]')).toEqual(['DE']);
    expect(parseValue('null')).toBeNull();
    expect(parseValue('fast')).toBe('fast');
  });
});

describe('lw config with custom scopes, families and Python keys', () => {
  const scopedConfig = (extra: Record<string, unknown> = {}) => ({
    registry: scopedRegistry,
    config: { db: { driver: 'pglite', dataDir }, config: { machineId: 'cli-box', scopes: CUSTOM_SCOPES, precedence: PRECEDENCE, ...extra } },
  });

  it('export merges the keys of the Python modules that config.pythonKeys names', async () => {
    const python: PythonRunner = () => Promise.resolve(JSON.stringify({ version: 1, entries: [{ key: 'gpu.batch_size', module: 'gpu', scope: 'global', schema: { type: 'integer' }, default: 8, summary: 'Images in one batch' }] }));
    const r = await lw(['export', '--out', 'scoped/config.json'], { ...scopedConfig({ pythonKeys: ['app.keys'] }), python });
    expect(r).toMatchObject({ code: 0, out: ['wrote scoped/config.json (4 keys)'] });
    const doc = JSON.parse(await readFile(join(cwd, 'scoped/config.json'), 'utf8')) as { entries: Array<{ key: string }> };
    expect(doc.entries.map((e) => e.key)).toEqual(['gpu.batch_size', 'proxy.region', 'proxy.share.{provider}', 'proxy.timeout_ms']);
  });

  it('sets a custom scope row of a family member and reads it with --for', async () => {
    const opts = scopedConfig();
    expect(await lw(['set', 'proxy.share.webshare', '0.7', '--reason', 'pilot', '--scope', 'account', '--id', 'a1'], opts)).toMatchObject({ code: 0, out: ['set proxy.share.webshare (account)'] });
    expect((await lw(['get', 'proxy.share.webshare', '--for', 'account=a1'], opts)).out).toEqual(['0.7']);
    expect((await lw(['get', 'proxy.share.webshare'], opts)).out).toEqual(['0.5']);
    expect((await lw(['list', '--for', 'account=a1,group=g1'], opts)).out).toContain('proxy.share.webshare = 0.7 (account)');
  });

  it('refuses a --for pair without an id and a scope that the project does not have', async () => {
    const opts = scopedConfig();
    const noId = await lw(['get', 'proxy.region', '--for', 'account'], opts);
    expect(noId.code).toBe(2);
    expect(noId.err[0]).toBe('--for takes <scope>=<id> pairs, not "account"');
    expect(await lw(['get', 'proxy.region', '--for', 'region=r1'], opts)).toMatchObject({ code: 1, err: [expect.stringMatching(/^config\.scope\.invalid:/)] });
    expect(await lw(['set', 'proxy.region', 'us', '--reason', 'r', '--scope', 'region', '--id', 'r1'], opts)).toMatchObject({ code: 1, err: [expect.stringMatching(/^config\.scope\.invalid:/)] });
  });
});

describe('lw config with the Python keys of the config document', () => {
  const DOCUMENT = 'py/config.json';
  const section = { machineId: 'cli-box', scopes: ['account'], pythonKeys: ['app.keys'], document: DOCUMENT };
  const pythonConfig = (extra: Record<string, unknown> = {}) => ({ registry, config: { db: { driver: 'pglite', dataDir }, config: { ...section, ...extra } } });
  const python: PythonRunner = () => Promise.resolve(JSON.stringify({ version: 1, entries: pythonEntries }));

  beforeAll(async () => {
    await writeDocument(join(cwd, DOCUMENT), projectDocument(registry));
  });

  it('prints the value of a key that only Python declares', async () => {
    expect(await lw(['get', 'gpu.limit.sdxl'], pythonConfig())).toMatchObject({ code: 0, out: ['2'] });
  });

  it('validates a set of a Python key with its JSON Schema and lists the new value', async () => {
    expect(await lw(['set', BATCH_KEY, '0', '--reason', 'r'], pythonConfig())).toMatchObject({ code: 1, err: [`config.value.invalid: Invalid value for config key "${BATCH_KEY}": must be >= 1`] });
    expect(await lw(['set', BATCH_KEY, '16', '--reason', 'bigger batches'], pythonConfig())).toMatchObject({ code: 0, out: [`set ${BATCH_KEY} (global)`] });
    expect((await lw(['get', BATCH_KEY], pythonConfig())).out).toEqual(['16']);
    expect((await lw(['list'], pythonConfig())).out).toContain(`${BATCH_KEY} = 16 (global)`);
  });

  it('sets an object, the text none and null per environment for an anyOf family of Python', async () => {
    const daily = 'py/daily.json';
    await writeDocument(join(cwd, daily), projectDocument(registry, [dailyEntry]));
    const opts = { ...pythonConfig({ document: daily }), env: 'staging' };
    const set = (value: string, ...rest: string[]) => lw(['set', DAILY_KEY, value, '--reason', 'r', '--scope', 'environment', ...rest], opts);
    const get = async (...rest: string[]) => (await lw(['get', DAILY_KEY, ...rest], opts)).out;
    expect(await set('{"amount":"20","currency":"USD"}')).toMatchObject({ code: 0, out: [`set ${DAILY_KEY} (environment)`] });
    expect(await set('none', '--id', 'production')).toMatchObject({ code: 0 });
    expect(await get()).toEqual(['{"amount":"20","currency":"USD"}']);
    expect(await get('--for', 'environment=production')).toEqual(['"none"']);
    expect(await get('--for', 'environment=preview')).toEqual(['null']);
    expect(await set('null')).toMatchObject({ code: 0 });
    expect(await get()).toEqual(['null']);
    expect(await set('all')).toMatchObject({ code: 1, err: [expect.stringMatching(/^config\.value\.invalid:/)] });
  });

  it('fails with config.key.duplicate when the document declares a TS key again', async () => {
    const twice = 'py/twice.json';
    const secret: ConfigDocumentEntry = { ...(pythonEntries[0] as ConfigDocumentEntry), key: 'worker.api_key', module: 'worker', schema: { type: 'string' }, default: 'x' };
    await writeDocument(join(cwd, twice), projectDocument(registry, [secret]));
    const r = await lw(['get', 'feed.mode'], pythonConfig({ document: twice }));
    expect(r).toMatchObject({ code: 1, err: [expect.stringMatching(/^config\.key\.duplicate: Config key "worker\.api_key"/)] });
  });

  it('export --check exits 0 for a current document and 1 on drift', async () => {
    expect(await lw(['export', '--check'], { ...pythonConfig(), python })).toEqual({ code: 0, out: [`${DOCUMENT} is current (8 keys)`], err: [] });
    const stale = 'py/stale.json';
    await writeDocument(join(cwd, stale), projectDocument(registry, pythonEntries.slice(1)));
    const r = await lw(['export', '--check', '--out', stale], { ...pythonConfig(), python });
    expect(r).toEqual({ code: 1, out: [], err: [`config.document.stale: ${stale} misses ${BATCH_KEY}. Run lw config export.`] });
    const none = await lw(['export', '--check', '--out', 'py/none.json'], { ...pythonConfig(), python });
    expect(none).toMatchObject({ code: 1, err: ['config.document.stale: py/none.json does not exist. Run lw config export.'] });
  });
});
