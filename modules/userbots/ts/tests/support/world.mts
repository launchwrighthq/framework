// A fake Telegram with accounts in a database, and service instances over both. Each instance
// stands for one server.
import type { Db } from '@launchwrighthq/db';
import { type Clock, type EventBus, type EventDef, jsonLogger } from '@launchwrighthq/kernel';
import { SealedBox } from '@launchwrighthq/secrets';
import { userbotsConfig } from '../../src/config.mts';
import { type AccountRow, accounts } from '../../src/schema.mts';
import { UserbotAccounts } from '../../src/services/accounts.mts';
import { aadOf, type UserbotsDeps } from '../../src/services/deps.mts';
import { Exits } from '../../src/services/exits.mts';
import { phoneOf } from '../../src/services/phone.mts';
import { Userbots } from '../../src/services/pool.mts';
import { UserbotSignIn } from '../../src/services/sign-in.mts';
import { FakeUserbotTelegram } from '../../src/testing/index.mts';

export const NOON = '2026-03-10T12:00:00.000Z';
export const APPS = { app0: { apiId: 10001, apiHash: 'test-hash-0' }, app1: { apiId: 10002, apiHash: 'test-hash-1' } };

export const NEWS = { id: '1234567890', kind: 'channel', username: 'acme_news', title: 'Acme News', messages: ['first', 'second', 'third'] } as const;
export const HELP_BOT = { id: '555000111', kind: 'bot', username: 'acme_help_bot', title: 'Acme Help' } as const;

/** Test numbers of the fiction range of the UK. */
export const PHONES = { a: '+447700900001', b: '+447700900002', c: '+447700900003' };

/** The fake Telegram of a test: three accounts, a channel and a bot. Account `b` has a password. */
export function fakeTelegram(): FakeUserbotTelegram {
  return new FakeUserbotTelegram(
    [
      { phone: PHONES.a, id: '7000001', username: 'reader_a', firstName: 'Reader A' },
      { phone: PHONES.b, id: '7000002', username: 'reader_b', password: 'correct horse', hint: 'a horse' },
      { phone: PHONES.c, id: '7000003' },
    ],
    [NEWS, HELP_BOT],
  );
}

/**
 * A clock where a sleep moves the time at once, so a gap takes no real time. A sleep with a signal is
 * a deadline beside other work: it moves nothing, and ends when `set` or `advance` reaches it.
 */
export function jumpingClock(iso: string = NOON): Clock & { set(iso: string): void; advance(ms: number): void; slept: number[] } {
  let now = Date.parse(iso);
  const slept: number[] = [];
  const deadlines = new Set<{ at: number; done: () => void }>();
  const move = (next: number): void => {
    now = next;
    for (const deadline of deadlines) {
      if (deadline.at > now) continue;
      deadlines.delete(deadline);
      deadline.done();
    }
  };
  return {
    slept,
    now: () => now,
    date: () => new Date(now),
    async sleep(ms, signal) {
      if (signal === undefined) {
        slept.push(ms);
        move(now + ms);
        return;
      }
      signal.throwIfAborted();
      await new Promise<void>((done, fail) => {
        const deadline = { at: now + ms, done };
        deadlines.add(deadline);
        signal.addEventListener('abort', () => void (deadlines.delete(deadline) && fail(signal.reason)), { once: true });
      });
    },
    set: (next) => move(Date.parse(next)),
    advance: (ms) => move(now + ms),
  };
}

export const box = new SealedBox({ key: SealedBox.generateKey(), indexKey: SealedBox.generateKey() });

export interface Server {
  deps: UserbotsDeps;
  pool: Userbots;
  accounts: UserbotAccounts;
  signIn: UserbotSignIn;
  events: Array<[string, unknown]>;
  lines: string[];
}

export interface ServerOptions {
  clock?: Clock;
  exits?: Exits;
  config?: Record<string, unknown>;
}

export function server(db: Db, telegram: FakeUserbotTelegram, opts: ServerOptions = {}): Server {
  const events: Array<[string, unknown]> = [];
  const lines: string[] = [];
  const exits = opts.exits ?? new Exits('off', undefined);
  const bus: Pick<EventBus, 'emit'> = {
    async emit<T>(event: EventDef<T>, payload: T): Promise<void> {
      events.push([event.name, payload]);
    },
  };
  const deps: UserbotsDeps = {
    db: () => db,
    box: () => box,
    settings: userbotsConfig.parse({ apps: APPS, ...opts.config }),
    transport: () => telegram.transport,
    exits: () => exits,
    events: bus,
    clock: opts.clock ?? jumpingClock(),
    log: jsonLogger({ write: (line: string) => void lines.push(line) }),
    random: () => 0,
  };
  return { deps, pool: new Userbots(deps), accounts: new UserbotAccounts(deps), signIn: new UserbotSignIn(deps), events, lines };
}

const IDS = { a: '0190f0f0-0000-7000-8000-00000000000a', b: '0190f0f0-0000-7000-8000-00000000000b', c: '0190f0f0-0000-7000-8000-00000000000c' };
const USERS = { a: '7000001', b: '7000002', c: '7000003' };
export type Name = keyof typeof PHONES;

/** Stores an account that signed in a month ago. Gives its id. */
export async function addAccount(db: Db, telegram: FakeUserbotTelegram, name: Name, more: Partial<AccountRow> = {}): Promise<string> {
  const id = IDS[name];
  const phone = phoneOf(PHONES[name]);
  await db.insert(accounts).values({
    id,
    label: `Account ${name}`,
    tgUserId: USERS[name],
    phoneEnc: box.seal(phone.number, aadOf('accounts', 'phone', id)),
    phoneHint: phone.hint,
    country: phone.country,
    sessionEnc: box.seal(telegram.sessionOf(USERS[name]), aadOf('accounts', 'session', id)),
    app: 'app0',
    createdAt: new Date('2026-02-01T00:00:00.000Z'),
    ...more,
  });
  return id;
}

export async function rowsById(db: Db): Promise<Record<string, AccountRow>> {
  return Object.fromEntries((await db.select().from(accounts)).map((row) => [row.id, row]));
}

/** The request classes that Telegram got, without the connects. */
export const requests = (telegram: FakeUserbotTelegram): string[] => telegram.calls.map((c) => c.method).filter((m) => m !== 'connect');

/** The fields of the error of a call. Fails when the call succeeds. */
export async function errorOf(work: Promise<unknown>): Promise<{ code?: string; readyAt?: Date | null; seconds?: number | null; telegram?: string | null }> {
  try {
    await work;
  } catch (err) {
    return err as { code?: string };
  }
  throw new Error('The call did not fail');
}
