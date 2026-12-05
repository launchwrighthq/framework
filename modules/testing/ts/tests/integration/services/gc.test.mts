import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { recordTablesSchema } from '@launchwrighthq/db/testing';
import pg from 'pg';
import { describe, expect, it, onTestFinished } from 'vitest';
import { checkoutSchemas, dropStaleDatabases } from '../../../src/services/gc.mts';

const URL_KEY = 'LW_TEST_DATABASE_URL';

function serverUrl(): string {
  const url = process.env[URL_KEY];
  if (!url) throw new Error(`${URL_KEY} is not set: run this test with lw test`);
  return url;
}

async function query(text: string, values: unknown[] = []): Promise<Array<Record<string, unknown>>> {
  const client = new pg.Client({ connectionString: serverUrl() });
  await client.connect();
  try {
    return (await client.query(text, values)).rows as Array<Record<string, unknown>>;
  } finally {
    await client.end();
  }
}

/** A test database the way db/testing makes one: the name, the comment, the template flag. */
async function create(name: string, checkout: string, schema: string, template: boolean): Promise<void> {
  await query(`create database "${name}"`);
  await query(`comment on database "${name}" is '${JSON.stringify({ checkout, schema })}'`);
  if (template) await query(`alter database "${name}" is_template true`);
}

async function names(prefix: string): Promise<string[]> {
  return (await query('select datname from pg_database where datname like $1 order by datname', [`${prefix}%`])).map((r) => String(r.datname));
}

/**
 * A fresh checkout id prefix, and a cleanup of every database under it. The drop has no FORCE: the
 * test role may not terminate an autovacuum worker, and a plain drop stops it. Vitest runs
 * `onTestFinished` hooks last first, so a session that a test opens later is closed by then.
 */
function prefix(): string {
  const p = `lwt_${randomBytes(4).toString('hex')}`;
  onTestFinished(async () => {
    for (const name of await names(p)) {
      await query(`alter database "${name}" is_template false`);
      await query(`drop database "${name}"`);
    }
  });
  return p;
}

/** The URL of a second login role with CREATEDB, as a second workspace of one host has. */
async function secondRole(): Promise<string> {
  const role = `lwt_role_${randomBytes(4).toString('hex')}`;
  const password = randomBytes(12).toString('hex');
  await query(`create role "${role}" login createdb password '${password}'`);
  onTestFinished(async () => {
    await query(`drop role "${role}"`);
  });
  const url = new URL(serverUrl());
  url.username = role;
  url.password = password;
  return url.toString();
}

describe('dropStaleDatabases', () => {
  it('drops databases of a removed checkout in gc', async () => {
    const p = prefix();
    const gone = await mkdtemp(join(tmpdir(), 'lw-'));
    const kept = await mkdtemp(join(tmpdir(), 'lw-'));
    await create(`${p}_aaaaaaaa_tpl`, gone, 'aaaaaaaa', true);
    await create(`${p}_aaaaaaaa_w1`, gone, 'aaaaaaaa', false);
    await create(`${p}_bbbbbbbb_tpl`, kept, 'bbbbbbbb', true);
    await rm(gone, { recursive: true });
    // Only the checkouts of this test: the server holds the databases of other runs too.
    const dropped = await dropStaleDatabases(serverUrl(), { checkouts: [gone, kept] });
    expect(dropped.sort()).toEqual([`${p}_aaaaaaaa_tpl`, `${p}_aaaaaaaa_w1`]);
    expect(await names(p)).toEqual([`${p}_bbbbbbbb_tpl`]);
  });

  it('ends a leftover session of its own role in a database of a removed checkout and drops it', async () => {
    const p = prefix();
    const gone = await mkdtemp(join(tmpdir(), 'lw-'));
    await create(`${p}_ffffffff_w1`, gone, 'ffffffff', false);
    await rm(gone, { recursive: true });
    const url = new URL(serverUrl());
    url.pathname = `/${p}_ffffffff_w1`;
    const leftover = new pg.Client({ connectionString: url.toString() });
    const ended: Array<string | undefined> = [];
    leftover.on('error', (error: Error & { code?: string }) => ended.push(error.code));
    await leftover.connect();
    onTestFinished(() => leftover.end());
    const dropped = await dropStaleDatabases(serverUrl(), { checkouts: [gone] });
    expect(dropped).toEqual([`${p}_ffffffff_w1`]);
    expect(await names(p)).toEqual([]);
    // SQLSTATE 57P01 admin_shutdown: pg_terminate_backend ended the session. "Connection terminated" follows it.
    await expect.poll(() => ended).toContain('57P01');
  });

  it('keeps the databases of another role on one server and drops none of them', async () => {
    const p = prefix();
    const gone = await mkdtemp(join(tmpdir(), 'lw-'));
    await create(`${p}_aaaaaaaa_tpl`, gone, 'aaaaaaaa', true);
    await rm(gone, { recursive: true });
    const other = await secondRole();
    const dropped = await dropStaleDatabases(other, { checkouts: [gone] });
    expect(dropped).toEqual([]);
    expect(await names(p)).toEqual([`${p}_aaaaaaaa_tpl`]);
  });

  it('drops the schemas that the current checkout no longer produces and keeps a current one', async () => {
    const p = prefix();
    const checkout = await mkdtemp(join(tmpdir(), 'lw-'));
    await create(`${p}_cccccccc_tpl`, checkout, 'cccccccc', true);
    await create(`${p}_cccccccc_w1`, checkout, 'cccccccc', false);
    await create(`${p}_dddddddd_tpl`, checkout, 'dddddddd', true);
    await create(`${p}_dddddddd_w1`, checkout, 'dddddddd', false);
    const dropped = await dropStaleDatabases(serverUrl(), { checkouts: [checkout], checkout, current: new Set(['dddddddd']) });
    expect(dropped.sort()).toEqual([`${p}_cccccccc_tpl`, `${p}_cccccccc_w1`]);
    expect(await names(p)).toEqual([`${p}_dddddddd_tpl`, `${p}_dddddddd_w1`]);
  });

  it('keeps a worker database of an old schema that a session still uses', async () => {
    const p = prefix();
    const checkout = await mkdtemp(join(tmpdir(), 'lw-'));
    await create(`${p}_eeeeeeee_tpl`, checkout, 'eeeeeeee', true);
    await create(`${p}_eeeeeeee_w1`, checkout, 'eeeeeeee', false);
    const url = new URL(serverUrl());
    url.pathname = `/${p}_eeeeeeee_w1`;
    const busy = new pg.Client({ connectionString: url.toString() });
    await busy.connect();
    onTestFinished(() => busy.end());
    const dropped = await dropStaleDatabases(serverUrl(), { checkouts: [checkout], checkout, current: new Set() });
    expect(dropped).toEqual([]);
    expect(await names(p)).toEqual([`${p}_eeeeeeee_tpl`, `${p}_eeeeeeee_w1`]);
  });
});

describe('gc of tables schemas', () => {
  /** A live checkout with one test file that uses a tables schema. */
  async function checkoutWithTestFile(): Promise<{ checkout: string; file: string }> {
    const checkout = await mkdtemp(join(tmpdir(), 'lw-'));
    const file = join(checkout, 'tests', 'integration', 'store.test.mts');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, '');
    return { checkout, file };
  }

  it('keeps the current tables template of a live checkout', async () => {
    const p = prefix();
    const { checkout, file } = await checkoutWithTestFile();
    recordTablesSchema(checkout, file, '11111111', 'p1');
    await create(`${p}_11111111_tpl`, checkout, '11111111', true);
    await create(`${p}_11111111_w1`, checkout, '11111111', false);
    const dropped = await dropStaleDatabases(serverUrl(), { checkouts: [checkout], checkout, current: await checkoutSchemas(checkout) });
    expect(dropped).toEqual([]);
    expect(await names(p)).toEqual([`${p}_11111111_tpl`, `${p}_11111111_w1`]);
  });

  it('drops a tables schema that the last run of its test file no longer used', async () => {
    const p = prefix();
    const { checkout, file } = await checkoutWithTestFile();
    recordTablesSchema(checkout, file, '22222222', 'p1');
    recordTablesSchema(checkout, file, '33333333', 'p2');
    await create(`${p}_22222222_tpl`, checkout, '22222222', true);
    await create(`${p}_33333333_tpl`, checkout, '33333333', true);
    const dropped = await dropStaleDatabases(serverUrl(), { checkouts: [checkout], checkout, current: await checkoutSchemas(checkout) });
    expect(dropped).toEqual([`${p}_22222222_tpl`]);
    expect(await names(p)).toEqual([`${p}_33333333_tpl`]);
  });

  it('drops the tables template of a removed checkout', async () => {
    const p = prefix();
    const { checkout, file } = await checkoutWithTestFile();
    recordTablesSchema(checkout, file, '44444444', 'p1');
    await create(`${p}_44444444_tpl`, checkout, '44444444', true);
    await rm(checkout, { recursive: true });
    const dropped = await dropStaleDatabases(serverUrl(), { checkouts: [checkout] });
    expect(dropped).toEqual([`${p}_44444444_tpl`]);
    expect(await names(p)).toEqual([]);
  });
});
