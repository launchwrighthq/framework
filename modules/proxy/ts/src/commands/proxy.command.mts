// `lw proxy`: the pool counts, one sync, and one probe. No line holds an address or a secret.
import { createDb, dbConfig } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { SealedBox, secretsConfig } from '@launchwrighthq/secrets';
import { proxyConfig } from '../config.mts';
import { ProxyPool } from '../services/pool.mts';
import { scrub } from '../services/redact.mts';

export interface OpenPool {
  pool: ProxyPool;
  close(): Promise<void>;
}

export interface ProxyCommandOptions {
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The project config: sections `proxy`, `db` and `secrets`. */
  config?: Record<string, unknown>;
  /** Opens the pool. Default: from the config sections. Tests pass a pool on a test database. */
  open?: () => Promise<OpenPool>;
}

const USAGE = [
  'usage: lw proxy status                    per profile: valid exits per country, live assignments per task, bans',
  '       lw proxy sync [--profile <name>]   list each inventory profile into proxy.exits once',
  '       lw proxy probe --profile <name>    probe one exit of the profile and print its exit country',
];

function section<T>(opts: ProxyCommandOptions, name: string, parse: (v: unknown) => { success: boolean; data?: T; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } }): T {
  const parsed = parse(opts.config?.[name] ?? {});
  if (!parsed.success) {
    const issue = parsed.error?.issues[0];
    throw new LaunchwrightError('proxy.command.config', `config key ${[name, ...(issue?.path ?? []).map(String)].join('.')} ${issue?.message ?? 'is invalid'}`);
  }
  return parsed.data as T;
}

async function openFromConfig(opts: ProxyCommandOptions): Promise<OpenPool> {
  const proxy = section(opts, 'proxy', (v) => proxyConfig.safeParse(v));
  const secrets = section(opts, 'secrets', (v) => secretsConfig.safeParse(v));
  if (!secrets.sealed) throw new LaunchwrightError('proxy.command.config', 'config key secrets.sealed is not set; the pool needs the sealed box');
  const db = section(opts, 'db', (v) => dbConfig.safeParse(v));
  const conn = await createDb(db);
  const pool = new ProxyPool(proxy, { db: conn, box: new SealedBox(secrets.sealed) });
  return { pool, close: () => conn.close() };
}

const list = (counts: Record<string, number>): string =>
  Object.keys(counts).length === 0
    ? 'none'
    : Object.entries(counts)
        .map(([k, n]) => `${k} ${n}`)
        .join(', ');

async function status(pool: ProxyPool, opts: ProxyCommandOptions): Promise<number> {
  for (const p of await pool.status()) {
    opts.out(`profile ${p.profile} (${p.driver}): breaker ${p.breaker}; exits ${list(p.exits)}; live ${list(p.live)}; bans ${p.bans}`);
  }
  return 0;
}

async function sync(pool: ProxyPool, profile: string | undefined, opts: ProxyCommandOptions): Promise<number> {
  const results = await pool.sync(profile);
  for (const r of results) {
    opts.out(`profile ${r.profile}: ${r.outcome}; listed ${r.listed}, added ${r.added}, changed ${r.changed}, invalidated ${r.invalidated}, released ${r.released}`);
  }
  return results.every((r) => r.outcome === 'listed') ? 0 : 1;
}

async function probe(pool: ProxyPool, profile: string | undefined, opts: ProxyCommandOptions): Promise<number> {
  if (profile === undefined) {
    opts.err('usage: lw proxy probe --profile <name>');
    return 2;
  }
  const result = await pool.probeProfile(profile);
  const country = result.country ?? 'unknown';
  if (result.ok) opts.out(`profile ${profile}: ok; exit country ${country}`);
  else opts.out(`profile ${profile}: ${result.fault ?? 'TRANSIENT'} (${scrub(result.reason ?? 'probe failed')}); exit country ${country}`);
  return result.ok ? 0 : 1;
}

async function run(args: string[], opts: ProxyCommandOptions): Promise<number> {
  const parsed = parseCommandArgs({ values: ['profile'] }, args);
  const [sub] = parsed.positionals;
  const profile = parsed.values.profile;
  if (sub !== 'status' && sub !== 'sync' && sub !== 'probe') {
    for (const line of USAGE) opts.err(line);
    return 2;
  }
  const { pool, close } = await (opts.open ?? (() => openFromConfig(opts)))();
  try {
    if (sub === 'status') return await status(pool, opts);
    if (sub === 'sync') return await sync(pool, profile, opts);
    return await probe(pool, profile, opts);
  } finally {
    await close();
  }
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const proxyCommand = {
  name: 'proxy',
  summary: 'Print the proxy pool counts, sync the inventory profiles, and probe one exit of a profile',
  async run(args: string[], opts: ProxyCommandOptions): Promise<number> {
    try {
      return await run(args, opts);
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(`lw proxy: ${error.message}`);
        for (const line of USAGE) opts.err(line);
        return 2;
      }
      if (!(error instanceof LaunchwrightError)) throw error;
      opts.err(`${error.code}: ${scrub(error.message)}`);
      return 1;
    }
  },
};

export default proxyCommand;
