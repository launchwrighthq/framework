import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '@launchwrighthq/db';
import { type SQL, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DbPeer, OrmPeer } from '../../../src/commands/secrets.command.mts';
import { ROTATE_PLAN, SealedBox, secretsCommand, type SecretsCommandOptions } from '../../../src/index.mts';
import { LEGACY_KEY, sealIvTagBody, sealNonceBodyTag } from '../../support/legacy.mts';

const SEALED = { key: Buffer.alloc(32, 1).toString('base64'), indexKey: Buffer.alloc(32, 2).toString('base64') };
const box = new SealedBox(SEALED);
let dir: string;
let dataDir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lw-secrets-'));
  dataDir = join(dir, 'pglite');
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function query<T>(text: ReturnType<typeof sql>): Promise<T[]> {
  const db = openDb({ driver: 'pglite', dataDir });
  try {
    return ((await db.execute(text)) as unknown as { rows: T[] }).rows;
  } finally {
    await db.close();
  }
}

const K2026 = Buffer.alloc(32, 5).toString('base64');

async function lw(args: string[], sealed: Record<string, unknown> = SEALED, columns: Record<string, unknown> = {}, env: Partial<SecretsCommandOptions> = { processEnv: { LW_TEST_K2026: K2026 } }) {
  const out: string[] = [];
  const err: string[] = [];
  const config = {
    db: { driver: 'pglite', dataDir },
    secrets: {
      sealed,
      columns,
      legacy: {
        'legacy-a': { layout: 'iv-tag-body', key: LEGACY_KEY.toString('hex'), keyEncoding: 'hex' },
        'legacy-b': { layout: 'nonce-body-tag', key: LEGACY_KEY.toString('base64') },
      },
    },
  };
  const code = await secretsCommand.run(args, { out: (l) => out.push(l), err: (l) => err.push(l), config, ...env });
  return { code, out, err };
}

describe('lw secrets reseal', () => {
  it('seals each foreign value of a column again and prints ids and counts only', async () => {
    const legacyValue = sealNonceBodyTag('fixture-api-token');
    await query(sql`create table integrations (id integer primary key, api_token text)`);
    await query(sql`insert into integrations values (1, ${legacyValue}), (2, null)`);
    const r = await lw(['reseal', '--table', 'integrations', '--column', 'api_token', '--from', 'legacy-b', '--aad', 'integrations.api_token:{id}']);
    expect(r).toEqual({ code: 0, out: ['resealed integrations.api_token id 1', 'resealed 1 values of integrations.api_token, 0 already sealed, 1 empty, 0 failed'], err: [] });
    const [row] = await query<{ api_token: string }>(sql`select api_token from integrations where id = 1`);
    expect(box.open(row!.api_token, 'integrations.api_token:1')).toBe('fixture-api-token');
    expect(JSON.stringify(r)).not.toContain('fixture-api-token');
    const again = await lw(['reseal', '--table', 'integrations', '--column', 'api_token', '--from', 'legacy-b', '--aad', 'integrations.api_token:{id}']);
    expect(again.out).toEqual(['resealed 0 values of integrations.api_token, 1 already sealed, 1 empty, 0 failed']);
  });

  it('exits 1 and names each row that fails', async () => {
    await query(sql`create table services (id text primary key, token text)`);
    await query(sql`insert into services values ('s1', ${sealIvTagBody('x', Buffer.alloc(32, 9))})`);
    const r = await lw(['reseal', '--table', 'services', '--column', 'token', '--from', 'legacy-a', '--aad', 'services.token:{id}', '--dry-run']);
    expect(r.code).toBe(1);
    expect(r.err).toEqual(['failed services.token id s1: secrets.legacy.open']);
  });

  it('skips a value that the current key id sealed, and seals an older key id again', async () => {
    const keyed = { ...SEALED, keys: { k2026: 'LW_TEST_K2026' }, current: 'k2026' };
    await query(sql`create table tenants (id integer primary key, smtp_password text)`);
    await query(sql`insert into tenants values (1, ${box.seal('pw-1', 'tenants.smtp_password:1')})`);
    const args = ['reseal', '--table', 'tenants', '--column', 'smtp_password', '--from', 'legacy-b', '--aad', 'tenants.smtp_password:{id}'];
    expect((await lw(args, keyed)).out).toEqual(['resealed tenants.smtp_password id 1', 'resealed 1 values of tenants.smtp_password, 0 already sealed, 0 empty, 0 failed']);
    const [row] = await query<{ smtp_password: string }>(sql`select smtp_password from tenants where id = 1`);
    expect(row!.smtp_password).toMatch(/^v2\.k2026\./);
    expect((await lw(args, keyed)).out).toEqual(['resealed 0 values of tenants.smtp_password, 1 already sealed, 0 empty, 0 failed']);
  });

  it('refuses a template without the row id and names --aad-fixed', async () => {
    const r = await lw(['reseal', '--table', 'otp', '--column', 'seed', '--from', 'legacy-b', '--aad', 'totp']);
    expect([r.code, r.out, r.err]).toEqual([
      1,
      [],
      ['secrets.reseal.aad: the AAD template must hold {id}, so each row gets its own AAD: totp; for values sealed with one fixed AAD, pass --aad-fixed'],
    ]);
  });

  it('reseals each row under the fixed AAD with --aad-fixed and warns once on stderr', async () => {
    await query(sql`create table otp_seeds (id integer primary key, seed text)`);
    await query(sql`insert into otp_seeds values (1, ${sealNonceBodyTag('JBSWY3DP')}), (2, ${sealNonceBodyTag('GEZDGNBV')})`);
    const r = await lw(['reseal', '--table', 'otp_seeds', '--column', 'seed', '--from', 'legacy-b', '--aad', 'totp', '--aad-fixed']);
    expect([r.code, r.err]).toEqual([0, ['warning: a fixed AAD lets a sealed value move between rows']]);
    const rows = await query<{ seed: string }>(sql`select seed from otp_seeds order by id`);
    expect(rows.map((row) => box.open(row.seed, 'totp'))).toEqual(['JBSWY3DP', 'GEZDGNBV']);
  });

  it('refuses --aad-fixed with a template that holds the row id', async () => {
    const r = await lw(['reseal', '--table', 'otp', '--column', 'seed', '--from', 'legacy-b', '--aad', 'row:{id}', '--aad-fixed']);
    expect([r.code, r.err[0]]).toEqual([2, '--aad-fixed takes a fixed AAD without {id}, not row:{id}']);
  });

  it('refuses a column name that is not a SQL name', async () => {
    const r = await lw(['reseal', '--table', 'services; drop table services', '--column', 'token', '--from', 'legacy-a', '--aad', 'x:{id}']);
    expect(r.code).toBe(2);
    expect(r.err[0]).toBe('--table must be a lower-case SQL name (schema.table allowed), not services; drop table services');
  });
});

describe('lw secrets reseal --configured', () => {
  const KEYED = { ...SEALED, keys: { k2026: 'LW_TEST_K2026' }, current: 'k2026' };
  const COLUMNS = {
    'vault-token': { table: 'vault_a', column: 'token', aad: 'vault_a.token:{id}', from: 'legacy-b' },
    'vault-seed': { table: 'vault_b', column: 'seed', id: 'code', aad: 'seed', aadFixed: true, from: 'legacy-a', plain: 'base32' },
  };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('seals each column of config secrets.columns again, or the columns that --only names', async () => {
    await query(sql`create table vault_a (id integer primary key, token text)`);
    await query(sql`create table vault_b (code text primary key, seed text)`);
    await query(sql`insert into vault_a values (1, ${sealNonceBodyTag('fixture-token')})`);
    await query(sql`insert into vault_b values ('c1', ${sealIvTagBody(Buffer.from('12345'))})`);
    const only = await lw(['reseal', '--configured', '--only', 'vault-token', '--dry-run'], SEALED, COLUMNS);
    expect(only).toEqual({ code: 0, out: ['would reseal vault_a.token id 1', 'would reseal 1 values of vault_a.token, 0 already sealed, 0 empty, 0 failed'], err: [] });
    const all = await lw(['reseal', '--configured'], SEALED, COLUMNS);
    expect(all).toEqual({
      code: 0,
      out: ['resealed vault_a.token id 1', 'resealed 1 values of vault_a.token, 0 already sealed, 0 empty, 0 failed', 'resealed vault_b.seed id c1', 'resealed 1 values of vault_b.seed, 0 already sealed, 0 empty, 0 failed'],
      err: ['warning: a fixed AAD lets a sealed value move between rows'],
    });
    const [a] = await query<{ token: string }>(sql`select token from vault_a`);
    const [b] = await query<{ seed: string }>(sql`select seed from vault_b`);
    expect([box.open(a!.token, 'vault_a.token:1'), box.open(b!.seed, 'seed')]).toEqual(['fixture-token', 'GEZDGNBV']);
  });

  it('rotates a configured column without a legacy reader, with the env keys of the env file under the shell', async () => {
    await query(sql`create table vault_c (id integer primary key, pw text)`);
    await query(sql`insert into vault_c values (1, ${box.seal('pw-1', 'vault_c.pw:1')})`);
    const columns = { pw: { table: 'vault_c', column: 'pw', aad: 'vault_c.pw:{id}' } };
    vi.stubEnv('LW_TEST_K2026', Buffer.alloc(12, 5).toString('base64'));
    const shell = await lw(['reseal', '--configured'], KEYED, columns, { envFileValues: { LW_TEST_K2026: K2026 } });
    expect([shell.code, shell.err[0]]).toEqual([1, 'secrets.sealed.key: the keys.k2026 must be 32 bytes (base64), it is 12']);
    vi.unstubAllEnvs();
    const file = await lw(['reseal', '--configured'], KEYED, columns, { envFileValues: { LW_TEST_K2026: K2026 } });
    expect(file.out).toEqual(['resealed vault_c.pw id 1', 'resealed 1 values of vault_c.pw, 0 already sealed, 0 empty, 0 failed']);
    const [row] = await query<{ pw: string }>(sql`select pw from vault_c`);
    expect(row!.pw).toMatch(/^v2\.k2026\./);
  });

  it('refuses a column flag, --only without --configured, an empty section and an unknown name', async () => {
    const first = async (args: string[], columns: Record<string, unknown> = COLUMNS) => {
      const r = await lw(['reseal', ...args], SEALED, columns);
      return [r.code, r.err[0]];
    };
    expect(await first(['--configured', '--table', 't'])).toEqual([2, '--configured does not take --table']);
    expect(await first(['--only', 'vault-token'])).toEqual([2, '--only goes with --configured']);
    expect(await first(['--configured'], {})).toEqual([2, '--configured needs config secrets.columns, which declares no column']);
    expect(await first(['--configured', '--only', 'gone'])).toEqual([2, '--only names no column of config secrets.columns: gone; known: vault-token, vault-seed']);
    expect(await first(['--configured', '--plan', ROTATE_PLAN, '--app', 'worker'])).toEqual([2, '--plan does not take --configured']);
  });

  it('evaluates the config with the env file of --env before it reads the database section', () => {
    expect(secretsCommand.needs.slice(0, 2)).toEqual(['envFileConfig', 'envFileDb']);
    expect(secretsCommand.needs).toContain('envFileValues');
  });
});

describe('lw secrets reseal --plan', () => {
  const SLICE = { PATH: '/bin', LW_TEST_K2026: K2026 };
  const config = { db: { url: 'postgresql://localhost/app' }, secrets: { default: 'fake', sealed: { ...SEALED, keys: { k2026: 'LW_TEST_K2026' } } } };

  async function lwPlan(args: string[], appEnv: ((app: string) => Promise<NodeJS.ProcessEnv>) | null = async () => SLICE, extra: { envFile?: string } = {}) {
    const out: string[] = [];
    const err: string[] = [];
    const runs: Array<{ args: string[]; cwd: string; env: NodeJS.ProcessEnv; file: unknown }> = [];
    await mkdir(join(dir, 'contracts'), { recursive: true });
    await writeFile(join(dir, 'contracts', 'apps.json'), JSON.stringify({ apps: { worker: { runtime: 'python', path: 'apps/worker' } } }));
    const spawn = async (_cmd: string, a: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => {
      const path = a[a.indexOf('--config') + 1]!;
      runs.push({ args: a, cwd: opts.cwd, env: opts.env, file: { mode: (await stat(path)).mode & 0o777, json: JSON.parse(await readFile(path, 'utf8')) } });
      return 0;
    };
    const code = await secretsCommand.run(args, { out: (l) => out.push(l), err: (l) => err.push(l), cwd: dir, spawn, config, ...(appEnv ? { appEnv } : {}), ...extra });
    return { code, out, err, runs };
  }

  it('runs the console script in the folder of the app with its env slice and a private config file', async () => {
    const r = await lwPlan(['reseal', '--plan', ROTATE_PLAN, '--columns', 'app.sealed:RESEAL_PLAN', '--app', 'worker', '--dry-run']);
    expect(r.code).toBe(0);
    expect(r.runs).toEqual([
      {
        args: ['run', '--no-sync', 'lw-secrets-reseal', '--config', expect.stringMatching(/config\.json$/), '--plan', ROTATE_PLAN, '--columns', 'app.sealed:RESEAL_PLAN', '--dry-run'],
        cwd: join(dir, 'apps', 'worker'),
        env: SLICE,
        file: { mode: 0o600, json: { db: config.db, secrets: { sealed: config.secrets.sealed } } },
      },
    ]);
  });

  it('syncs the venv of the app before the run only with --sync', async () => {
    const r = await lwPlan(['reseal', '--plan', 'app.sealed:RESEAL_PLAN', '--app', 'worker', '--sync']);
    expect(r.code).toBe(0);
    expect(r.runs.map((run) => run.args.slice(0, 2))).toEqual([['run', 'lw-secrets-reseal']]);
  });

  it('asks the CLI for the env slice of the named app', async () => {
    const asked: string[] = [];
    await lwPlan(['reseal', '--plan', 'app.sealed:RESEAL_PLAN', '--app', 'worker'], async (app) => {
      asked.push(app);
      return SLICE;
    });
    expect(asked).toEqual(['worker']);
  });

  it('runs in the folder of the app with the env slice of the process for --app app.process', async () => {
    const asked: string[] = [];
    const r = await lwPlan(['reseal', '--plan', 'app.sealed:RESEAL_PLAN', '--app', 'worker.jobs'], async (app) => {
      asked.push(app);
      return SLICE;
    });
    expect(r.code).toBe(0);
    expect([asked, r.runs.map((run) => run.cwd)]).toEqual([['worker.jobs'], [join(dir, 'apps', 'worker')]]);
  });

  it('refuses a plan run when the CLI gives no env slice', async () => {
    const r = await lwPlan(['reseal', '--plan', 'app.sealed:RESEAL_PLAN', '--app', 'worker'], null);
    expect(r.code).toBe(1);
    expect(r.runs).toEqual([]);
    expect(r.err[0]).toMatch(/^secrets\.reseal\.env: /);
  });

  it('refuses a plan without an app, a column flag and a bad plan reference', async () => {
    const usage = (message: string) => ({ code: 2, first: message });
    const first = async (args: string[]) => {
      const r = await lwPlan(['reseal', ...args]);
      expect(r.runs).toEqual([]);
      return { code: r.code, first: r.err[0] };
    };
    expect(await first(['--plan', ROTATE_PLAN])).toEqual(usage('--app must name a Python app of the apps section, or APP.PROCESS'));
    expect(await first(['--plan', ROTATE_PLAN, '--app', 'worker', '--table', 't'])).toEqual(usage('--plan does not take --table'));
    expect(await first(['--plan', ROTATE_PLAN, '--app', 'worker', '--aad-fixed'])).toEqual(usage('--plan does not take --aad-fixed'));
    expect(await first(['--plan', 'app.sealed', '--app', 'worker'])).toEqual(usage(`--plan must be MODULE:ATTR, for example ${ROTATE_PLAN}`));
    expect(await first(['--plan', ROTATE_PLAN, '--app', 'worker'])).toEqual(usage(`${ROTATE_PLAN} needs --columns MODULE:ATTR, the plan of the sealed columns`));
    expect(await first(['--plan', ROTATE_PLAN, '--app', 'worker', '--columns', 'app.sealed'])).toEqual(usage('--columns must be MODULE:ATTR, the plan of the sealed columns'));
  });

  it('passes --batch-size to the console script of the plan', async () => {
    const r = await lwPlan(['reseal', '--plan', 'app.sealed:RESEAL_PLAN', '--app', 'worker', '--batch-size', '200']);
    expect(r.code).toBe(0);
    expect(r.runs.map((run) => run.args.slice(-2))).toEqual([['--batch-size', '200']]);
  });

  it('refuses a batch size below one and a batch size without a plan', async () => {
    const bad = await lwPlan(['reseal', '--plan', 'app.sealed:RESEAL_PLAN', '--app', 'worker', '--batch-size', '0']);
    const alone = await lwPlan(['reseal', '--table', 't', '--column', 'c', '--batch-size', '10']);
    expect([bad.code, bad.err[0], bad.runs]).toEqual([2, '--batch-size must be an integer of 1 or more, not 0', []]);
    expect([alone.code, alone.err[0]]).toEqual([2, '--batch-size goes with --plan; the column form reads every row at once']);
  });

  it('passes the env file of the run to the console script', async () => {
    const r = await lwPlan(['reseal', '--plan', 'app.sealed:RESEAL_PLAN', '--app', 'worker'], undefined, { envFile: '.env.local' });
    expect(r.code).toBe(0);
    expect(r.runs.map((run) => run.args.slice(-2))).toEqual([['--env-file', '.env.local']]);
  });

  it('names the env key that the env slice of the app lacks and runs nothing', async () => {
    const r = await lwPlan(['reseal', '--plan', 'app.sealed:RESEAL_PLAN', '--app', 'worker'], async () => ({ PATH: '/bin' }));
    expect([r.code, r.err, r.runs]).toEqual([
      1,
      [
        'secrets.sealed.key: secrets.sealed.keys.k2026: the env key LW_TEST_K2026 is missing from the env slice of --app worker. Name an app or process that env.toml gives LW_TEST_K2026, or set LW_TEST_K2026 in the env file.',
      ],
      [],
    ]);
  });

  it('names a malformed env key in the env slice of the app without its value', async () => {
    const short = Buffer.alloc(12, 7).toString('base64');
    const r = await lwPlan(['reseal', '--plan', 'app.sealed:RESEAL_PLAN', '--app', 'worker'], async () => ({ LW_TEST_K2026: short }));
    expect([r.code, r.err, r.runs]).toEqual([
      1,
      ['secrets.sealed.key: secrets.sealed.keys.k2026: the env key LW_TEST_K2026 in the env slice of --app worker is malformed: the env key LW_TEST_K2026 must be 32 bytes (base64), it is 12'],
      [],
    ]);
    expect(r.err.join('')).not.toContain(short);
  });

  it('exits 1 for an app that is not a Python app', async () => {
    const r = await lwPlan(['reseal', '--plan', 'app.sealed:RESEAL_PLAN', '--app', 'admin']);
    expect(r.code).toBe(1);
    expect(r.err[0]).toMatch(/^secrets\.reseal\.app: no app admin in /);
  });
});

describe('the optional peer interfaces of secrets', () => {
  it('matches the real db module and drizzle-orm', async () => {
    const db: DbPeer<SQL> = await import('@launchwrighthq/db');
    const orm: OrmPeer<SQL> = await import('drizzle-orm');
    expect([typeof db.createDb, typeof db.dbConfig.parse, typeof orm.sql.join, typeof orm.sql.identifier, typeof orm.sql.raw]).toEqual(['function', 'function', 'function', 'function', 'function']);
  });
});
