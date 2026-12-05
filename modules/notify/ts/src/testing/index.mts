// Test helpers of @launchwrighthq/notify, exported as "@launchwrighthq/notify/testing".
import type { Db } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { notifyTables } from '../schema.mts';
import type { RecipientProfile, RecipientResolver } from '../services/recipients.mts';

export { FakeChannel, type FakeDelivery } from '../drivers/channel/fake.mts';
export { type ContractAnswer, type ContractChannel, type ContractHooks, channelContract, contractMessage } from './contract.mts';

/** Creates the notify tables in `db`. */
export async function createNotifyTables(db: Db): Promise<void> {
  await createTables(db, notifyTables);
}

/** A resolver that answers from a fixed list. `calls` records each request. */
export class FakeRecipientResolver implements RecipientResolver {
  readonly calls: Array<{ userIds: string[]; tenantId: string | null }> = [];

  constructor(private readonly profiles: RecipientProfile[] = []) {}

  async resolve(userIds: string[], ctx: { tenantId: string | null }): Promise<RecipientProfile[]> {
    this.calls.push({ userIds: [...userIds], tenantId: ctx.tenantId });
    return this.profiles.filter((p) => userIds.includes(p.userId));
  }

  /** Adds or replaces the profile of a user. */
  set(profile: RecipientProfile): this {
    const i = this.profiles.findIndex((p) => p.userId === profile.userId);
    if (i >= 0) this.profiles[i] = profile;
    else this.profiles.push(profile);
    return this;
  }
}
