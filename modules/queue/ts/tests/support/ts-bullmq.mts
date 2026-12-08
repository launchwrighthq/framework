// The TS half of the cross-language bullmq tests: one action of the TS driver, as JSON on stdout.
// Usage: node --import tsx ts-bullmq.mts <command> [<redis url> <prefix> <argument> ...]
//   enqueue <url> <prefix> <job json>  job: kind, payload, tenantId, priority, runAt (ISO) or
//                                      delayMs, dedupeKey, maxAttempts. Prints {id, runAt}.
//   claim <url> <prefix> <kind>        claims one job with a lease of 30 s and prints it, or null.
//   complete <url> <prefix> <kind>     claims one job, completes it and prints it.
//   fail <url> <prefix> <kind> <error> [<retry at ISO>]  claims one job, fails it and prints it.
//   dead <url> <prefix>                prints deadLetters(100).
//   scripts                            prints the Lua scripts of the installed bullmq by file name.
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { systemClock } from '@launchwrighthq/kernel';
import { BullMqQueueDriver, type ClaimedJob } from '../../src/index.mts';

const LEASE_MS = 30_000;

interface JobInput {
  kind: string;
  payload: unknown;
  tenantId?: string | null;
  priority?: number;
  runAt?: string;
  delayMs?: number;
  dedupeKey?: string;
  maxAttempts?: number;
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

async function enqueue(driver: BullMqQueueDriver, raw: string): Promise<{ id: string; runAt: string }> {
  const j = JSON.parse(raw) as JobInput;
  const runAt = j.delayMs !== undefined ? new Date(systemClock.now() + j.delayMs) : j.runAt !== undefined ? new Date(j.runAt) : undefined;
  const id = await driver.enqueue({
    kind: j.kind,
    payload: j.payload,
    tenantId: j.tenantId ?? null,
    runAt,
    priority: j.priority,
    dedupeKey: j.dedupeKey,
    maxAttempts: j.maxAttempts,
  });
  return { id, runAt: (runAt ?? new Date(systemClock.now())).toISOString() };
}

async function claimOne(driver: BullMqQueueDriver, kind: string): Promise<ClaimedJob | null> {
  const [found] = await driver.claim([kind], 'ts-bullmq', LEASE_MS, 1);
  return found ?? null;
}

async function run(driver: BullMqQueueDriver, command: string, args: string[]): Promise<unknown> {
  const [arg, error, retryAt] = args;
  if (command === 'enqueue' && arg) return enqueue(driver, arg);
  if (command === 'dead') return driver.deadLetters(100);
  const claims = command === 'claim' || command === 'complete' || (command === 'fail' && error !== undefined);
  if (!claims || !arg) throw new Error(`ts-bullmq.mts: unknown command or missing argument: ${command} ${args.join(' ')}`);
  const job = await claimOne(driver, arg);
  if (command === 'claim' || job === null) return job;
  if (command === 'complete') await driver.complete(job.id, 'ts-bullmq');
  else await driver.fail(job.id, error ?? '', retryAt ? new Date(retryAt) : undefined, 'ts-bullmq');
  return job;
}

const [command, url, prefix, ...args] = process.argv.slice(2);
if (command === 'scripts') {
  process.stdout.write(`${JSON.stringify(scripts())}\n`);
} else {
  if (!command || !url || !prefix) throw new Error('usage: ts-bullmq.mts <command> <redis url> <prefix> [argument ...]');
  const driver = new BullMqQueueDriver({ url, prefix });
  try {
    process.stdout.write(`${JSON.stringify(await run(driver, command, args))}\n`);
  } finally {
    await driver.close();
  }
}
