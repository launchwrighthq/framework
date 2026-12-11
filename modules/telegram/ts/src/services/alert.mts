// The admin alert sink: a report of a failure must not fail, so the sink
// DMs every admin in the admin's locale and never rethrows. A failed DM to one admin does not stop
// the others. A repeated alert of the same name is muted for `windowMs`, so one broken job does not
// flood the admins, and a paired `recover` sends one notice when the condition clears. The mute and
// the active state live in the state store, so two replicas agree and only one DM goes out.
import { type Logger, systemClock } from '@launchwrighthq/kernel';
import type { StateStore } from '../drivers/state/contract.mts';
import type { MessageValues } from '../engine/services/translator.mts';

/** The part of the kernel clock that the sink reads. */
export type AlertClock = { now(): number };

/** An admin to DM: the user id and the locale of the DM. */
export interface AlertAdmin {
  userId: number;
  locale?: string;
}

/** The shared record of one alert name: when it first fired and when its last DM went out. */
interface AlertRecord {
  activeSince: number;
  lastSentAt: number;
}

export interface AdminAlertSinkDeps {
  /** The admins to DM, read on each alert so a role change holds. */
  admins: () => Promise<readonly AlertAdmin[]>;
  /** DMs one admin. The sink catches a throw, so one failed DM does not stop the rest. */
  dm: (userId: number, text: string) => Promise<void>;
  /** Renders a line in an admin's locale. */
  render: (locale: string, key: string, values?: MessageValues) => string;
  /** The shared mute and active state. One replica's alert mutes the others. */
  store: StateStore;
  /** The locale of an admin without one. */
  defaultLocale: string;
  /** How long a repeated alert of one name is muted. `TELEGRAM_ALERTS` passes config `telegram.alerts.windowMs`. Default 5 minutes. */
  windowMs?: number;
  clock?: AlertClock;
  log?: Logger;
}

export const DEFAULT_WINDOW_MS = 5 * 60_000;

/** What a project passes to the factory of `TELEGRAM_ALERTS`. A missing `store` is the state store of `telegram`. */
export type AdminAlertSinkInput = Omit<AdminAlertSinkDeps, 'windowMs' | 'store'> & { store?: StateStore };

/** The factory that `TELEGRAM_ALERTS` binds: a sink with `windowMs` from config `telegram.alerts.windowMs`. */
export type AdminAlertSinkFactory = (deps: AdminAlertSinkInput) => AdminAlertSink;

/** The store key of one alert name. */
export function alertKey(name: string): string {
  return `alert:${name}`;
}

/**
 * An alert sink that DMs the admins and never rethrows. `alert(name, key)` fires once per `name` and
 * stays muted for `windowMs`; `recover(name, key)` sends one notice and clears the mute.
 */
export class AdminAlertSink {
  private readonly windowMs: number;
  private readonly clock: AlertClock;

  constructor(private readonly deps: AdminAlertSinkDeps) {
    this.windowMs = deps.windowMs ?? DEFAULT_WINDOW_MS;
    this.clock = deps.clock ?? systemClock;
  }

  /** DMs the admins about a failure named `name`. A repeat within `windowMs` is muted. Never throws. */
  async alert(name: string, key: string, values?: MessageValues): Promise<void> {
    try {
      const now = this.clock.now();
      const record = await this.deps.store.get<AlertRecord>(alertKey(name));
      if (record && now - record.lastSentAt < this.windowMs) return;
      await this.fanout(key, values);
      await this.deps.store.set(alertKey(name), { activeSince: record?.activeSince ?? now, lastSentAt: now });
    } catch (error) {
      this.deps.log?.error('telegram.alert.failed', { name, error });
    }
  }

  /** DMs the admins that `name` recovered, once, when `name` was active. Never throws. */
  async recover(name: string, key: string, values?: MessageValues): Promise<void> {
    try {
      const record = await this.deps.store.get<AlertRecord>(alertKey(name));
      if (!record) return;
      await this.deps.store.delete(alertKey(name));
      await this.fanout(key, values);
    } catch (error) {
      this.deps.log?.error('telegram.alert.recover_failed', { name, error });
    }
  }

  /** DMs every admin. A DM that throws is logged and the next admin still gets the line. */
  private async fanout(key: string, values?: MessageValues): Promise<void> {
    let admins: readonly AlertAdmin[];
    try {
      admins = await this.deps.admins();
    } catch (error) {
      this.deps.log?.error('telegram.alert.admins_failed', { error });
      return;
    }
    for (const admin of admins) {
      const text = this.deps.render(admin.locale ?? this.deps.defaultLocale, key, values);
      try {
        await this.deps.dm(admin.userId, text);
      } catch (error) {
        this.deps.log?.warn('telegram.alert.dm_failed', { userId: admin.userId, error });
      }
    }
  }
}
