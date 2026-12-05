import { describe, expect, it } from 'vitest';
import { pgDumpCommand } from '../../../src/index.mts';
import { databaseUrl } from '../../../src/services/pg-tools.mts';

describe('pgDumpCommand', () => {
  it('passes the password in PGPASSWORD and never in an argument', () => {
    const { args, env } = pgDumpCommand('postgres://lw:s%40cret@db.local:5432/app?sslmode=require', 'core', ['db_migrations', 'audit.events']);
    expect(env).toEqual({ PGPASSWORD: 's@cret' });
    expect(args).toEqual([
      '--schema-only',
      '--no-owner',
      '--no-privileges',
      '--no-comments',
      '--no-tablespaces',
      '--schema=core',
      '--exclude-table=core.db_migrations',
      '--exclude-table=audit.events',
      '--dbname=postgres://lw@db.local:5432/app?sslmode=require',
    ]);
    expect(args.join(' ')).not.toContain('cret');
  });

  it('gives pg_dump a libpq scheme for a SQLAlchemy db.url', () => {
    const { args } = pgDumpCommand('postgresql+psycopg://lw@db.local:5432/app', 'public', []);
    expect(args.at(-1)).toBe('--dbname=postgresql://lw@db.local:5432/app');
  });

  it('refuses a db.url that is not a URL', () => {
    expect(() => pgDumpCommand('host=db user=lw', 'public', [])).toThrow(expect.objectContaining({ code: 'db.adopt.url' }));
  });
});

describe('databaseUrl', () => {
  it('names another database on the same server', () => {
    expect(databaseUrl('postgres://lw:pw@db.local:5432/app?sslmode=require', 'lw_adopt_0a1b2c3d')).toBe('postgres://lw:pw@db.local:5432/lw_adopt_0a1b2c3d?sslmode=require');
  });

  it('gives the scratch database a libpq scheme for a SQLAlchemy db.url', () => {
    expect(databaseUrl('postgresql+psycopg://lw:pw@db.local:5432/app', 'lw_adopt_0a1b2c3d')).toBe('postgresql://lw:pw@db.local:5432/lw_adopt_0a1b2c3d');
  });
});
