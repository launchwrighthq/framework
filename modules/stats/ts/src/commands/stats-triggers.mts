// `lw stats triggers [--check]`: the trigger SQL of each declared rollup as one migration. Each
// block of a migration opens with a marker line `-- stats-trigger <key> <hash> <table>`, and the
// last marker of a key in the folder is what the database holds after `lw db migrate`.
import { readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { createMigration, DB, type Db, migrationFiles, STATEMENT_BREAKPOINT } from '@launchwrighthq/db';
import type { Token } from '@launchwrighthq/kernel';
import { DeclaredRollup } from '../services/declare.mts';
import type { StatsEngine } from '../services/engine.mts';
import { physicalTable, triggerName } from '../services/triggers.mts';
import { STATS } from '../tokens.mts';

export interface StatsCommandOptions {
  /** The booted app. `lw` passes it, because the spec sets `app: 'boot'`. */
  app: { get<T>(token: Token<T>): T };
  /** The project folder. */
  cwd: string;
  /** The project config sections. `db.migrations` names the migration folder. */
  config?: Record<string, unknown>;
  out: (line: string) => void;
  err: (line: string) => void;
}

/** The hash field of the marker of a removed rollup. A trigger hash is hex, so the two never meet. */
const DROPPED = 'dropped';
const MARKER = /^-- stats-trigger (\S+) (\S+) (.+)$/;
const MIGRATION_NAME = 'stats_triggers';

interface Recorded {
  hash: string;
  table: string;
}

/** One block of the migration: a marker line and its SQL. */
interface Block {
  key: string;
  sql: string;
}

function migrationsDir(opts: StatsCommandOptions): string {
  const section = (opts.config?.db ?? {}) as { migrations?: string };
  return resolve(opts.cwd, section.migrations ?? 'packages/db/migrations');
}

/** The last marker of each key in the migration files of `dir`, in file order. */
async function recordedTriggers(dir: string): Promise<Map<string, Recorded>> {
  const out = new Map<string, Recorded>();
  for (const file of await migrationFiles(dir)) {
    for (const line of (await readFile(join(dir, file), 'utf8')).split('\n')) {
      const m = MARKER.exec(line.trim());
      if (m !== null) out.set(m[1]!, { hash: m[2]!, table: m[3]! });
    }
  }
  return out;
}

const marker = (key: string, hash: string, table: string): string => `-- stats-trigger ${key} ${hash} ${table}`;

/** The SQL that drops the triggers and functions of `key` on `table`. */
function dropSql(key: string, table: string): string {
  const statements = (['ins', 'upd', 'del'] as const).flatMap((event) => {
    const name = triggerName(key, event);
    return [`drop trigger if exists ${name} on ${table}`, `drop function if exists ${name}()`];
  });
  return `${statements.join(`;\n${STATEMENT_BREAKPOINT}\n`)};`;
}

/** The blocks that the folder lacks: changed rollups, rollups on a new table, and removed rollups. */
function owedBlocks(db: Db, rollups: readonly DeclaredRollup[], recorded: ReadonlyMap<string, Recorded>): Block[] {
  const blocks: Block[] = [];
  for (const rollup of rollups) {
    const t = rollup.triggerSql(db);
    const table = physicalTable(db, rollup.table);
    const last = recorded.get(rollup.key);
    if (last?.hash === t.hash && last.table === table) continue;
    const moved = last !== undefined && last.hash !== DROPPED && last.table !== table ? `${dropSql(rollup.key, last.table)}\n${STATEMENT_BREAKPOINT}\n` : '';
    blocks.push({ key: rollup.key, sql: `${marker(rollup.key, t.hash, table)}\n${moved}${t.install}` });
  }
  const live = new Set(rollups.map((r) => r.key));
  for (const [key, last] of recorded) {
    if (live.has(key) || last.hash === DROPPED) continue;
    blocks.push({ key, sql: `${marker(key, DROPPED, last.table)}\n${dropSql(key, last.table)}` });
  }
  return blocks;
}

/** Exit 0 when nothing is owed or the migration is written; 1 with `--check` when a migration is owed. */
export async function statsTriggers(mode: 'write' | 'check', opts: StatsCommandOptions): Promise<number> {
  const db = opts.app.get(DB);
  const engine: StatsEngine = opts.app.get(STATS);
  const rollups = engine.sources().filter((s): s is DeclaredRollup => s instanceof DeclaredRollup);
  const dir = migrationsDir(opts);
  const blocks = owedBlocks(db, rollups, await recordedTriggers(dir));
  if (blocks.length === 0) {
    opts.out('no trigger change');
    return 0;
  }
  if (mode === 'check') {
    opts.err(`stats.triggers.pending: ${blocks.map((b) => b.key).join(', ')}. Run lw stats triggers, then lw db migrate.`);
    return 1;
  }
  const file = await createMigration({ dir, name: MIGRATION_NAME });
  const header = `-- ${MIGRATION_NAME}: the triggers of the declared rollups, written by lw stats triggers.`;
  await writeFile(file, `${header}\n${blocks.map((b) => b.sql).join(`\n${STATEMENT_BREAKPOINT}\n`)}\n`);
  opts.out(`wrote ${relative(opts.cwd, file) || file}`);
  return 0;
}
