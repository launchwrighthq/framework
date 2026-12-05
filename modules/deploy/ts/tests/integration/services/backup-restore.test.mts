// The backup script of a compose target writes a real encrypted copy of a database, and
// restoreBackup puts it back into an empty database. A `docker` stub runs the dump command of the
// script on this host. When the major version of the pg tools of this host differs from the test
// server, the stub and restoreBackup use the real Docker with the postgres image of the server
// version: a newer pg_dump writes settings that an older server refuses.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { backupSettings, renderBackupScript, restoreBackup } from '../../../src/index.mts';

const KEY = 'restore-test-key-'.padEnd(40, 'x');
const TABLES: Record<string, number> = { customers: 3, orders: 7, notes: 0 };

function serverUrl(): string {
  const url = process.env.LW_TEST_DATABASE_URL;
  if (!url) throw new Error('LW_TEST_DATABASE_URL is not set: run the test with lw test');
  return url;
}

function urlOf(name: string): string {
  const u = new URL(serverUrl());
  u.pathname = `/${name}`;
  u.search = '';
  return u.toString();
}

/** Runs `sql` on the database of `url` with the psql of this host, and gives the unaligned rows. */
function psql(url: string, sql: string): string {
  const r = spawnSync('psql', ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-d', url, '-c', sql], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`psql failed: ${r.stderr}`);
  return r.stdout.trim();
}

function hostMajor(tool: string): number {
  const r = spawnSync(tool, ['--version'], { encoding: 'utf8' });
  return Number(/\(PostgreSQL\)\s+(\d+)/.exec(r.stdout ?? '')?.[1] ?? 0);
}

/** The path of the Docker binary of this host, which the stub calls for a real container. */
function realDocker(): string {
  return spawnSync('bash', ['-c', 'command -v docker'], { encoding: 'utf8' }).stdout.trim();
}

let serial = 0;
const made: string[] = [];
let image = '';
let viaDocker = false;

beforeAll(() => {
  const major = Math.floor(Number(psql(serverUrl(), 'show server_version_num')) / 10000);
  image = `postgres:${major}-alpine`;
  viaDocker = hostMajor('pg_dump') !== major || hostMajor('pg_restore') !== major;
});

afterEach(() => {
  for (const name of made.splice(0)) psql(serverUrl(), `drop database if exists "${name}"`);
});

function database(): string {
  serial += 1;
  const name = `lwdeploy_restore_${process.pid}_${serial}`;
  // template0 holds no extension, like a new database that the app role owns. The template of the
  // test server has extensions whose comments only their owner may restore.
  psql(serverUrl(), `create database "${name}" template template0`);
  made.push(name);
  return urlOf(name);
}

function seed(url: string): void {
  for (const [table, rows] of Object.entries(TABLES)) {
    psql(url, `create table ${table} (id serial primary key, label text not null)`);
    if (rows > 0) psql(url, `insert into ${table} (label) select '${table}-' || n from generate_series(1, ${rows}) as n`);
  }
}

function counts(url: string): Record<string, number> {
  return Object.fromEntries(Object.keys(TABLES).map((t) => [t, Number(psql(url, `select count(*) from ${t}`))]));
}

/** Runs the backup script of a compose target for the database at `url`, and gives the copy. */
async function backup(url: string): Promise<{ copy: string; env: Record<string, string> }> {
  const root = await tmpDir();
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'docker'), ['#!/usr/bin/env bash', 'if [ -n "${REAL_DOCKER:-}" ]; then exec "$REAL_DOCKER" "$@"; fi', 'while [ "$1" != "sh" ]; do shift; done', 'exec "$@"', ''].join('\n'));
  chmodSync(join(bin, 'docker'), 0o755);
  const app = join(root, 'srv');
  mkdirSync(join(app, 'releases', 'r1'), { recursive: true });
  writeFileSync(join(app, 'current'), 'r1');
  writeFileSync(join(app, 'releases', 'r1', '.env'), `BACKUP_ENCRYPTION_KEY=${KEY}\nDATABASE_URL=${url}\n`);
  const copies = join(root, 'copies');
  const script = join(root, 'backup.sh');
  writeFileSync(script, renderBackupScript('app', app, backupSettings.parse({ database: { image }, dir: copies })));
  const env: Record<string, string> = { PATH: `${bin}:${process.env.PATH ?? ''}`, HOME: process.env.HOME ?? root, ...(viaDocker ? { REAL_DOCKER: realDocker() } : {}) };
  const r = spawnSync('bash', [script], { encoding: 'utf8', env });
  if (r.status !== 0) throw new Error(`backup.sh failed: ${r.stderr}`);
  const [copy] = readdirSync(copies);
  return { copy: join(copies, copy as string), env };
}

describe('restoreBackup', () => {
  it('restores a compose backup into an empty database with the same row counts', async () => {
    const source = database();
    seed(source);
    const { copy, env } = await backup(source);
    expect(copy).toMatch(/app-db-\d{8}T\d{6}Z\.dump\.gpg$/);
    const target = database();
    const r = await restoreBackup({ file: copy, into: target, passphrase: KEY, replace: false, cwd: '/', env, ...(viaDocker ? { image } : {}) });
    expect(r).toEqual({ tablesBefore: 0, tablesAfter: Object.keys(TABLES).length });
    expect(counts(target)).toEqual(counts(source));
    expect(counts(target)).toEqual(TABLES);
  });

  it('refuses a database that holds tables, then replaces it with --replace', async () => {
    const source = database();
    seed(source);
    const { copy, env } = await backup(source);
    const target = database();
    seed(target);
    psql(target, "insert into orders (label) values ('extra')");
    const opts = { file: copy, into: target, passphrase: KEY, cwd: '/', env, ...(viaDocker ? { image } : {}) };
    await expect(restoreBackup({ ...opts, replace: false })).rejects.toMatchObject({ code: 'deploy.restore.not-empty' });
    await restoreBackup({ ...opts, replace: true });
    expect(counts(target)).toEqual(TABLES);
  });
});
