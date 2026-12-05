// The maintenance switch: a middleware that, when a stored flag is on,
// drops every non-admin update with a notice and lets an admin through. The flag is shared state, so
// it lives in the state store, where two replicas agree and a toggle on one holds on the others.
import type { AccessRule } from '../engine/services/access.mts';
import type { StateStore } from '../drivers/state/contract.mts';
import { defineFeature, type FeatureDef, type Middleware } from '../engine/services/feature.mts';

/** Reads whether maintenance is on. */
export interface MaintenanceFlag {
  isOn(): Promise<boolean>;
}

/** The store key of the maintenance flag. */
export const MAINTENANCE_KEY = 'telegram:maintenance';

/**
 * The maintenance flag in the state store. `isOn` returns the stored value, or `defaultOn` (the
 * config `telegram.maintenance`) when the store holds none. `set` writes or clears the flag.
 */
export class StateMaintenanceFlag implements MaintenanceFlag {
  constructor(
    private readonly store: StateStore,
    private readonly defaultOn = false,
    private readonly key = MAINTENANCE_KEY,
  ) {}

  async isOn(): Promise<boolean> {
    const value = await this.store.get<boolean>(this.key);
    return value ?? this.defaultOn;
  }

  async set(on: boolean): Promise<void> {
    if (on) await this.store.set(this.key, true);
    else await this.store.delete(this.key);
  }
}

export interface MaintenanceOptions {
  /** The flag the middleware reads on each update. */
  flag: MaintenanceFlag;
  /** The rule that lets an update through while maintenance is on. */
  admin: AccessRule;
  /** The i18n key of the notice to a dropped update. Default `telegram.maintenance.notice`. */
  notice?: string;
}

/**
 * A middleware that drops a non-admin update while the flag is on. It answers the notice and does
 * not call `next()`, so no handler runs. An admin passes through to the handlers.
 */
export function maintenanceMiddleware(opts: MaintenanceOptions): Middleware {
  const notice = opts.notice ?? 'telegram.maintenance.notice';
  return async (ctx, next) => {
    if (!(await opts.flag.isOn())) return next();
    if (await ctx.allows(opts.admin)) return next();
    const text = ctx.t(notice);
    if (ctx.callbackQuery) await ctx.answer(text);
    else if (ctx.chatId !== undefined) await ctx.reply(text);
  };
}

/** The maintenance switch as a feature. Add it first, so its middleware runs before every handler. */
export function maintenanceFeature(opts: MaintenanceOptions): FeatureDef {
  return defineFeature({ name: 'telegram-maintenance', middlewares: [maintenanceMiddleware(opts)] });
}
