// A pool on a test database, and factories for its rows. The TS and Python allocator tests read the same cases.
import type { Db } from '@launchwrighthq/db';
import { type Clock, type EventBus, type EventDef, jsonLogger, type Logger } from '@launchwrighthq/kernel';
import { SealedBox } from '@launchwrighthq/secrets';
import { ProxyEndpoint, type ProxyScheme } from '../../src/drivers/proxy/contract.mts';
import { proxyConfig } from '../../src/config.mts';
import { proxyAssignments, proxyBans, proxyExits } from '../../src/schema.mts';
import type { BreakerStore } from '../../src/services/breaker.mts';
import { type SecretBox, valuesOf } from '../../src/services/exit-rows.mts';
import { ProxyPool } from '../../src/services/pool.mts';

export const SEALED = { key: SealedBox.generateKey(), indexKey: SealedBox.generateKey() };

export function sealedBox(): SealedBox {
  return new SealedBox(SEALED);
}

/** A clock that stands still until `set()` moves it. */
export function standingClock(iso: string): Clock & { set(iso: string): void; advance(ms: number): void } {
  let now = Date.parse(iso);
  return {
    now: () => now,
    date: () => new Date(now),
    sleep: async () => undefined,
    set(next: string) {
      now = Date.parse(next);
    },
    advance(ms: number) {
      now += ms;
    },
  };
}

/** A logger that keeps each line as text. */
export function logSink(): { log: Logger; lines: string[] } {
  const lines: string[] = [];
  return { log: jsonLogger({ write: (line: string) => void lines.push(line) }), lines };
}

export interface PoolOptions {
  clock?: Clock;
  log?: Logger;
  box?: SecretBox;
  breakerStore?: BreakerStore;
  events?: Pick<EventBus, 'emit'>;
}

/** A bus that keeps each emitted event as `[name, payload]`. */
export function eventLog(): { events: Pick<EventBus, 'emit'>; seen: Array<[string, unknown]> } {
  const seen: Array<[string, unknown]> = [];
  return {
    events: {
      async emit<T>(e: EventDef<T>, payload: T): Promise<void> {
        seen.push([e.name, payload]);
      },
    },
    seen,
  };
}

export function makePool(db: Db, config: Record<string, unknown>, opts: PoolOptions = {}): ProxyPool {
  return new ProxyPool(proxyConfig.parse(config), {
    db,
    box: opts.box ?? sealedBox(),
    ...(opts.clock ? { clock: opts.clock } : {}),
    ...(opts.log ? { log: opts.log } : {}),
    ...(opts.breakerStore ? { breakerStore: opts.breakerStore } : {}),
    ...(opts.events ? { events: opts.events } : {}),
  });
}

export interface ExitInput {
  profile: string;
  id: string;
  driver?: string;
  country?: string;
  ip?: string;
  host?: string;
  port?: number;
  scheme?: ProxyScheme;
  username?: string;
  password?: string;
  expiresAt?: string;
  valid?: boolean;
}

/** Writes one `proxy.exits` row, the password sealed. Gives the row id. */
export async function insertExit(db: Db, box: SecretBox, x: ExitInput, now: Date): Promise<string> {
  const proxy = new ProxyEndpoint({
    id: x.id,
    profile: x.profile,
    driver: x.driver ?? 'fake',
    scheme: x.scheme ?? 'http',
    host: x.host ?? x.ip ?? '192.0.2.1',
    port: x.port ?? 8000,
    ...(x.username !== undefined ? { username: x.username } : {}),
    ...(x.password !== undefined ? { password: x.password } : {}),
    ...(x.country !== undefined ? { country: x.country } : {}),
    ...(x.ip !== undefined ? { exitIp: x.ip } : {}),
  });
  const values = valuesOf(proxy, box, { now, ...(x.expiresAt !== undefined ? { expiresAt: new Date(x.expiresAt) } : {}) });
  await db.insert(proxyExits).values({ ...values, valid: x.valid ?? true });
  return values.id as string;
}

/** Writes one live `proxy.assignments` row. */
export async function insertAssignment(db: Db, a: { exit: string; task: string; holder: string }, now: Date): Promise<void> {
  await db.insert(proxyAssignments).values({ exitId: a.exit, task: a.task, holder: a.holder, assignedAt: now });
}

export async function insertBan(db: Db, b: { exit: string; task: string; subject?: string; reason?: string }, now: Date): Promise<void> {
  await db.insert(proxyBans).values({ exitId: b.exit, task: b.task, subject: b.subject ?? '', reason: b.reason ?? 'test ban', bannedAt: now });
}
