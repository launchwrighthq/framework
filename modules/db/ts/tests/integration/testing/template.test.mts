import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { describe, expect, it, onTestFinished } from 'vitest';
import { databaseNames, databaseUser, serverUrl, templateDatabase, workerDatabase } from '../../../src/testing/template.mts';

const CHILD = fileURLToPath(new URL('../../support/build-template.mts', import.meta.url));

async function query<T>(url: string, text: string, values: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(text, values)).rows as T[];
  } finally {
    await client.end();
  }
}

/**
 * Drops the databases a test made, the template last. Each test uses its own schema hash.
 * The drop has no `with (force)`: the test role is no superuser, and FORCE refuses with "permission
 * denied to terminate process" when an autovacuum worker is in the database. A plain drop stops
 * autovacuum workers and waits up to 5 s for the closed sessions of the test to exit.
 */
function dropAfter(url: string, names: string[]): void {
  onTestFinished(async () => {
    for (const name of names) {
      if ((await query(url, 'select 1 from pg_database where datname = $1', [name])).length === 0) continue;
      await query(url, `alter database "${name}" is_template false`);
      await query(url, `drop database "${name}"`);
    }
  });
}

/**
 * A second login role with CREATEDB on the server of `url`, as a second workspace of one host has,
 * and its URL. After the test, the role drops the databases of `drop` that it owns, without FORCE
 * as in `dropAfter`, then `url` drops the role.
 */
async function secondRole(url: string): Promise<{ role: string; url: string; drop: string[] }> {
  const role = `lwt_role_${randomBytes(4).toString('hex')}`;
  const password = randomBytes(12).toString('hex');
  await query(url, `create role "${role}" login createdb password '${password}'`);
  const roleUrl = new URL(url);
  roleUrl.username = role;
  roleUrl.password = password;
  const made = { role, url: roleUrl.toString(), drop: [] as string[] };
  onTestFinished(async () => {
    for (const name of made.drop) {
      if ((await query(url, 'select 1 from pg_database where datname = $1 and pg_get_userbyid(datdba) = $2', [name, role])).length === 0) continue;
      await query(made.url, `alter database "${name}" is_template false`);
      await query(made.url, `drop database "${name}"`);
    }
    await query(url, `drop role "${role}"`);
  });
  return made;
}

function runChild(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', CHILD, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));
    child.once('error', reject);
    child.once('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`child exited ${code}: ${out}`))));
  });
}

describe('templateDatabase', () => {
  it('builds one template under the advisory lock', async () => {
    const url = serverUrl();
    const schema = randomBytes(4).toString('hex');
    const checkout = await mkdtemp(join(tmpdir(), 'lw-'));
    const names = databaseNames(checkout, schema, databaseUser(url));
    dropAfter(url, [names.template]);
    const outputs = await Promise.all([runChild([url, schema, checkout]), runChild([url, schema, checkout])]);
    const builds = outputs.join('').split('\n').filter((line) => line === 'build');
    expect(builds).toHaveLength(1);
    const rows = await query<{ datistemplate: boolean }>(url, 'select datistemplate from pg_database where datname = $1', [names.template]);
    expect(rows).toEqual([{ datistemplate: true }]);
  });

  it('creates one database per worker from the template', async () => {
    const url = serverUrl();
    const schema = randomBytes(4).toString('hex');
    const checkout = await mkdtemp(join(tmpdir(), 'lw-'));
    const names = databaseNames(checkout, schema, databaseUser(url));
    dropAfter(url, [names.worker(1), names.worker(2), names.template]);
    const template = await templateDatabase(url, schema, {
      checkout,
      build: async (templateUrl) => {
        await query(templateUrl, 'create table "items" ("id" serial primary key, "name" text not null)');
      },
    });
    expect(template).toBe(names.template);
    expect(template).toMatch(/^lwt_[0-9a-f]{8}_[0-9a-f]{8}_tpl$/);
    const one = await workerDatabase(url, template, 1);
    const two = await workerDatabase(url, template, 2);
    expect(new URL(one).pathname).toBe(`/${names.worker(1)}`);
    expect(new URL(two).pathname).toBe(`/${names.worker(2)}`);
    await query(one, `insert into items (name) values ('w1')`);
    expect(await query(one, 'select name from items')).toEqual([{ name: 'w1' }]);
    expect(await query(two, 'select name from items')).toEqual([]);
    expect(await workerDatabase(url, template, 1)).toBe(one);
    expect(await query(one, 'select name from items')).toEqual([{ name: 'w1' }]);
  });

  it('builds a template of its own for a second role on one checkout', async () => {
    const url = serverUrl();
    const schema = randomBytes(4).toString('hex');
    const checkout = await mkdtemp(join(tmpdir(), 'lw-'));
    const build = async (templateUrl: string): Promise<void> => {
      await query(templateUrl, 'create table "items" ("id" serial primary key, "name" text not null)');
    };
    const first = databaseNames(checkout, schema, databaseUser(url));
    dropAfter(url, [first.template]);
    const other = await secondRole(url);
    const second = databaseNames(checkout, schema, other.role);
    other.drop.push(second.worker(1), second.template);
    expect(await templateDatabase(url, schema, { checkout, build })).toBe(first.template);
    expect(await templateDatabase(other.url, schema, { checkout, build })).toBe(second.template);
    const owners = await query<{ owner: string }>(url, 'select pg_get_userbyid(datdba) as owner from pg_database where datname = $1', [second.template]);
    expect(owners).toEqual([{ owner: other.role }]);
    const worker = await workerDatabase(other.url, second.template, 1);
    await query(worker, `insert into items (name) values ('second')`);
    expect(await query(worker, 'select name from items')).toEqual([{ name: 'second' }]);
  });

  it('sets lock_timeout and idle_in_transaction_session_timeout', async () => {
    const url = serverUrl();
    const schema = randomBytes(4).toString('hex');
    const checkout = await mkdtemp(join(tmpdir(), 'lw-'));
    const names = databaseNames(checkout, schema, databaseUser(url));
    dropAfter(url, [names.worker(1), names.template]);
    const worker = await workerDatabase(url, await templateDatabase(url, schema, { checkout }), 1);
    expect(await query(worker, 'show lock_timeout')).toEqual([{ lock_timeout: '15s' }]);
    expect(await query(worker, 'show idle_in_transaction_session_timeout')).toEqual([{ idle_in_transaction_session_timeout: '1min' }]);
  });
});
