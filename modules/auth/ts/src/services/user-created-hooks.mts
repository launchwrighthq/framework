// The hooks that run when a sign-in creates a user, in the transaction that writes the user row.
// A module that must write a fact of the new user atomically with it, such as a referral claim,
// registers one hook. A failed hook rolls the new user back.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Place } from '../schema/index.mts';

export interface UserCreatedContext {
  tx: Db;
  tenantId: string;
  userId: string;
  /**
   * The visitor whose referral the user keeps: the one of the request cookie, or the one that
   * started the sign-up in another browser. Null when no visitor has a row.
   */
  visitorId: string | null;
  /** The provider of the first identity, for example `email` or `telegram`. */
  provider: string;
  place: Place;
  now: Date;
}

export interface UserCreatedHook {
  module: string;
  /** Lower runs first. */
  order: number;
  created(ctx: UserCreatedContext): Promise<void>;
}

/** The user-created hooks of the app. A second hook of one module throws `auth.user_created.duplicate`. */
export class UserCreatedHookRegistry {
  private readonly hooks = new Map<string, UserCreatedHook>();

  register(hook: UserCreatedHook): this {
    if (this.hooks.has(hook.module)) {
      throw new LaunchwrightError('auth.user_created.duplicate', `Module "${hook.module}" has a user-created hook already. A module registers one hook.`, {
        context: { module: hook.module },
      });
    }
    this.hooks.set(hook.module, hook);
    return this;
  }

  /** The hooks in run order: `order`, then the module name. */
  list(): UserCreatedHook[] {
    return [...this.hooks.values()].sort((a, b) => a.order - b.order || a.module.localeCompare(b.module));
  }
}
