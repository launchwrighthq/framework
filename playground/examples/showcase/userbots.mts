// The Telegram accounts of the showcase: four sign-ins on the fake Telegram, then one state each.
import { DB } from '@launchwrighthq/db';
import type { App } from '@launchwrighthq/kernel';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type AccountRow, accounts, USERBOT_SIGN_IN } from '@launchwrighthq/userbots';
import { eq } from 'drizzle-orm';
import { ago, type ShowcaseClock } from './clock.mts';
import type { Staff } from './staff.mts';

const HOUR_MS = 3_600_000;

type State = (now: Date) => Partial<AccountRow>;

const today = (now: Date, lookupsToday: number, callsToday: number): Partial<AccountRow> => ({ usageDay: now.toISOString().slice(0, 10), lookupsToday, callsToday });

const ACCOUNTS: ReadonlyArray<{ label: string; phone: string; daysAgo: number; state: State }> = [
  { label: 'News reader', phone: '+447700900101', daysAgo: 14, state: (now) => ({ ...today(now, 38, 112), lastOkAt: new Date(now.getTime() - 4 * 60_000) }) },
  {
    label: 'Catalogue reader',
    phone: '+447700900102',
    daysAgo: 12,
    state: (now) => ({ ...today(now, 141, 260), restUntil: new Date(now.getTime() + 2 * HOUR_MS), lastError: 'FLOOD_WAIT', lastErrorAt: new Date(now.getTime() - HOUR_MS / 2) }),
  },
  { label: 'Old reader', phone: '+447700900103', daysAgo: 13, state: (now) => ({ state: 'signed_out', sessionEnc: null, lastError: 'SESSION_REVOKED', lastErrorAt: new Date(now.getTime() - 20 * HOUR_MS) }) },
  { label: 'New reader', phone: '+447700900104', daysAgo: 0, state: (now) => ({ ...today(now, 3, 9), lookupsPerDay: 80 }) },
];

export async function seedUserbots(app: App, clock: ShowcaseClock, staff: Staff): Promise<void> {
  const signIn = app.get(USERBOT_SIGN_IN);
  const db = app.get(DB);
  for (const { label, phone, daysAgo, state } of ACCOUNTS) {
    clock.at(ago(daysAgo, 3));
    const { loginId } = await signIn.start({ label, phone }, staff.owner.userId);
    const done = await signIn.code(loginId, '12345');
    if (done.next !== 'done') throw new LaunchwrightError('playground.showcase.userbots', `The sign-in of "${label}" asks for ${done.next}`);
    await db.update(accounts).set(state(ago(0))).where(eq(accounts.id, done.accountId));
  }
  clock.reset();
}
