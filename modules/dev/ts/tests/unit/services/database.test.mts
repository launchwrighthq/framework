import { describe, expect, it } from 'vitest';
import { checkSharedDb, ensureDatabase, type LoadDb, runDatabaseUrl } from '../../../src/index.mts';
import { rejection } from '../../support/process.mts';

const SHARED = 'postgres://app:pw-sekret@db.example.test:5432/shop';
const LOCAL = 'postgres://lw:lw@127.0.0.1:5432/shop';

/** A @launchwrighthq/db whose Postgres knows the databases in `existing` and records each statement. */
function fakeServer(existing: string[]): { load: LoadDb; statements: string[]; urls: string[] } {
  const statements: string[] = [];
  const urls: string[] = [];
  const load: LoadDb = async () => {
    const real = await import('@launchwrighthq/db');
    return {
      ...real,
      createDb: async (cfg: { url?: string }) => {
        urls.push(cfg.url ?? '');
        return {
          execute: async (text: string) => {
            statements.push(text);
            const name = /datname = '(.*)'$/.exec(text)?.[1];
            return { rows: name !== undefined && existing.includes(name) ? [{ '?column?': 1 }] : [] };
          },
          close: async () => undefined,
        };
      },
    } as unknown as typeof real;
  };
  return { load, statements, urls };
}

describe('runDatabaseUrl', () => {
  it('takes db.url first, then DATABASE_URL of the env file', () => {
    expect(runDatabaseUrl({ db: { url: LOCAL } }, { DATABASE_URL: SHARED })).toBe(LOCAL);
    expect(runDatabaseUrl({ db: {} }, { DATABASE_URL: SHARED })).toBe(SHARED);
  });

  it('gives no URL without a pg db section', () => {
    expect(runDatabaseUrl({}, { DATABASE_URL: SHARED })).toBeUndefined();
    expect(runDatabaseUrl({ db: { driver: 'pglite' } }, { DATABASE_URL: SHARED })).toBeUndefined();
  });
});

describe('checkSharedDb', () => {
  it('refuses a database on another host without the key, and names no value', () => {
    let err: unknown;
    try {
      checkSharedDb({ db: {} }, { DATABASE_URL: SHARED }, '/p/.env.local-staging', 'REMOTE_DB');
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({ code: 'dev.db.shared', context: { host: 'db.example.test:5432', key: 'REMOTE_DB', envFile: '/p/.env.local-staging' } });
    expect((err as Error).message).toContain('Set REMOTE_DB=true in /p/.env.local-staging');
    expect((err as Error).message).not.toContain('pw-sekret');
  });

  it('accepts a database on another host when the env file sets the key', () => {
    expect(checkSharedDb({ db: {} }, { DATABASE_URL: SHARED, SHARED_OK: 'true' }, '/p/.env', 'SHARED_OK')).toEqual({ remote: true });
  });

  it('accepts a loopback database and a project without a database', () => {
    expect(checkSharedDb({ db: {} }, { DATABASE_URL: LOCAL }, '/p/.env', 'REMOTE_DB')).toEqual({ remote: false });
    expect(checkSharedDb({}, { DATABASE_URL: SHARED }, '/p/.env', 'REMOTE_DB')).toEqual({ remote: false });
  });
});

describe('ensureDatabase', () => {
  it('creates the named database on the maintenance database of the server', async () => {
    const server = fakeServer([]);
    const logs: string[] = [];
    expect(await ensureDatabase(LOCAL, { load: server.load, log: (l) => logs.push(l) })).toBe('created');
    expect(server.urls).toEqual(['postgres://lw:lw@127.0.0.1:5432/postgres']);
    expect(server.statements).toEqual(["SELECT 1 FROM pg_database WHERE datname = 'shop'", 'CREATE DATABASE "shop"']);
    expect(logs).toEqual(['created database shop']);
  });

  it('leaves a database that exists', async () => {
    const server = fakeServer(['shop']);
    expect(await ensureDatabase(LOCAL, { load: server.load })).toBe('present');
    expect(server.statements).toHaveLength(1);
  });

  it('skips a URL without a database name', async () => {
    const server = fakeServer([]);
    expect(await ensureDatabase('postgres://lw:lw@127.0.0.1:5432', { load: server.load })).toBe('skipped');
    expect(server.urls).toEqual([]);
  });

  it('refuses a database name that it would have to quote', async () => {
    const err = await rejection(ensureDatabase('postgres://lw:lw@127.0.0.1:5432/a%22b', { load: fakeServer([]).load }));
    expect(err.code).toBe('dev.db.name');
  });
});
