// The TS half of the cross-language bullmq tests: one action of the TS driver, as JSON on stdout.
// The job rows are in the tables `lwq_x_<name>_<table suffix>` of the database.
// Usage: node --import tsx ts-bullmq.mts <command> <database url> <table suffix> [<redis url> <prefix> <argument> ...]
//   tables                      creates the queue tables and prints their names.
//   enqueue <job json>          job: kind, payload, tenantId. Prints {id}.
//   take <kind> <timeout ms>    takes one wake message, completes its job and prints the job, or null.
//   publish <wake json>         wake: kind, id, generation. Adds the wake message and prints {}.
// `ts-bullmq.mts scripts` takes no other argument and prints the Lua scripts of the installed bullmq by file name.
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createDb, type Db } from '@launchwrighthq/db';
import { jsonLogger } from '@launchwrighthq/kernel';
import { BullMqQueueDriver, type ClaimedJob, type Wake } from '../../src/index.mts';
import { createQueueTables } from '../../src/testing/index.mts';

const LEASE_MS = 30_000;
const OWNER = 'ts-bullmq';
const NAMES = ['jobs', 'outbox', 'outbox_deliveries', 'inbound', 'schedules', 'effects', 'pauses'];

interface JobInput {
  kind: string;
  payload: unknown;
  tenantId?: string | null;
}

/** The scripts that BullMQ loads, keyed `<name>-<keys>.lua` as the Python package names its files. */
function scripts(): Record<string, string> {
  const require = createRequire(import.meta.url);
  const dir = join(dirname(require.resolve('bullmq')), 'scripts');
  const out: Record<string, string> = {};
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'index.js')) {
    for (const value of Object.values(require(join(dir, file)) as Record<string, unknown>)) {
      const s = value as { name?: string; keys?: number; content?: unknown };
      if (typeof s.content === 'string') out[`${s.name}-${s.keys}.lua`] = s.content;
    }
  }
  return out;
}

async function take(driver: BullMqQueueDriver, kind: string, timeoutMs: number): Promise<ClaimedJob | null> {
  const job = await driver.takeWake([], [kind], OWNER, LEASE_MS, timeoutMs);
  if (job) await driver.complete(job.id, OWNER);
  return job;
}

async function run(driver: BullMqQueueDriver, command: string, args: string[]): Promise<unknown> {
  const [arg, timeoutMs] = args;
  if (command === 'enqueue' && arg) {
    const j = JSON.parse(arg) as JobInput;
    return { id: await driver.enqueue({ kind: j.kind, payload: j.payload, tenantId: j.tenantId ?? null }) };
  }
  if (command === 'take' && arg && timeoutMs) return take(driver, arg, Number(timeoutMs));
  if (command === 'publish' && arg) {
    await driver.publish(JSON.parse(arg) as Wake);
    return {};
  }
  throw new Error(`ts-bullmq.mts: unknown command or missing argument: ${command} ${args.join(' ')}`);
}

async function main(db: Db, queue: Record<string, string>, command: string, rest: string[]): Promise<unknown> {
  if (command === 'tables') {
    await createQueueTables(db);
    return queue;
  }
  const [url, prefix, ...args] = rest;
  if (!url || !prefix) throw new Error('ts-bullmq.mts: the command needs <redis url> <prefix>');
  // The driver logs a wake that it cannot send and goes on. The line on stderr tells the test why.
  const log = jsonLogger({ write: (line) => void process.stderr.write(`${line}\n`) });
  const driver = new BullMqQueueDriver({ url, prefix }, db, undefined, undefined, log);
  try {
    return await run(driver, command, args);
  } finally {
    await driver.close();
  }
}

const [command, dbUrl, suffix, ...rest] = process.argv.slice(2);
if (command === 'scripts') {
  process.stdout.write(`${JSON.stringify(scripts())}\n`);
} else {
  if (!command || !dbUrl || !suffix) throw new Error('usage: ts-bullmq.mts <command> <database url> <table suffix> [<redis url> <prefix> <argument> ...]');
  const queue = Object.fromEntries(NAMES.map((n) => [n, `lwq_x_${n}_${suffix}`]));
  const db = await createDb({ driver: 'pg', url: dbUrl, tables: { queue } });
  try {
    process.stdout.write(`${JSON.stringify(await main(db, queue, command, rest))}\n`);
  } finally {
    await db.close();
  }
}
