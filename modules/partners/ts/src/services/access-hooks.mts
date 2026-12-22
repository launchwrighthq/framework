// The access hooks: the work that runs when a person loses a partner, in the transaction of the
// loss. `partners` ends the console sessions itself; a module that keeps partner credentials, such
// as API keys or OAuth grants, adds a hook that revokes them.
import { asTenant, type Db } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/kernel';

/** Who lost access: one member (`userId`), or every person of a partner (`userId` null). */
export interface AccessLoss {
  tenantId: string;
  partnerId: string;
  userId: string | null;
  /** `member-removed`, `partner-removed`, `partner-off` or `owner-changed`. */
  reason: string;
  actor: Actor;
}

/** It runs as the tenant of the loss. */
export type AccessHook = (tx: Db, loss: AccessLoss) => Promise<void>;

export class AccessHookRegistry {
  private readonly hooks: AccessHook[] = [];

  add(hook: AccessHook): this {
    this.hooks.push(hook);
    return this;
  }

  async run(tx: Db, loss: AccessLoss): Promise<void> {
    for (const hook of this.hooks) await asTenant(loss.tenantId, () => hook(tx, loss));
  }
}
