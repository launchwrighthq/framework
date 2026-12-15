// Activation of a lease: idempotent steps in order (token, webhook, profile, commands, menu, link,
// activate). Each result is stored with a compare-and-set on the lease version. A failure stops the
// run, and the next run starts at the first step not done.
import { type Db, isSqlState, SQLSTATE } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Logger, messageOf, safeEqual, systemClock } from '@launchwrighthq/kernel';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { BotRef } from '../../engine/services/context.mts';
import type { BotProfile } from '../../menu/services/profile-sync.mts';
import { scrubSecrets } from '../../services/log-scrub.mts';
import { bots, LEASE_STEPS, type LeaseStep, type LeaseSteps, leases } from '../../schema.mts';
import type { TokenVault } from '../drivers/vault/contract.mts';
import { failedSteps, type Lease, type LeaseStore } from './leases.mts';
import type { ManagedBotRegistry } from './managed-hooks.mts';
import type { BotRegistry } from './registry.mts';

/** Telegram's error text can be long; a console shows one line. */
export const STEP_MESSAGE_MAX = 300;

/** The Bot API duties of the webhook, profile, commands and menu steps. Each one is safe to repeat. */
export interface ActivationDuties {
  webhook(bot: BotRef): Promise<unknown>;
  profile(bot: BotRef, profile: BotProfile): Promise<unknown>;
  commands(bot: BotRef): Promise<unknown>;
  menu(bot: BotRef): Promise<unknown>;
}

export interface ActivationDeps {
  db: () => Db;
  leases: LeaseStore;
  registry: BotRegistry;
  vault: () => TokenVault;
  hooks: ManagedBotRegistry;
  duties: ActivationDuties;
  /** The profile of a lease without an owner `profile` hook. */
  defaultProfile: (lease: Lease) => BotProfile;
  clock?: Pick<Clock, 'date'>;
  log?: Logger;
}

/** `ran`: the steps ran (they may have stopped at a failure). The other outcomes ran no step. */
export type ActivationOutcome = 'ran' | 'not_attached' | 'owner_outside' | 'steps_moved';

export interface ActivationResult {
  outcome: ActivationOutcome;
  steps: LeaseSteps;
}

interface Run {
  lease: Lease & { botId: number };
  bot: BotRef;
  ownerUserId: number | null;
  version: number;
  steps: LeaseSteps;
}

export function ownerOutside(userId: number | null): string {
  return `owner_outside: Telegram account ${userId ?? 'unknown'} may not own managed bots`;
}

export class Activation {
  constructor(private readonly deps: ActivationDeps) {}

  /** True when the account may own a managed bot of the tenant. */
  async allowed(tenantId: string, userId: number | null): Promise<boolean> {
    if (userId === null) return false;
    const check = this.deps.hooks.hooks().allowedOwner;
    return check ? check({ tenantId, userId }) : true;
  }

  private async ownerOf(botId: number, tx?: Db): Promise<{ ownerUserId: number | null; managerBotId: number | null; name: string } | undefined> {
    const [row] = await (tx ?? this.deps.db())
      .select({ ownerUserId: bots.ownerUserId, managerBotId: bots.managerBotId, name: bots.name })
      .from(bots)
      .where(eq(bots.botId, botId));
    return row;
  }

  /** Runs every step not done yet, in order. A second run after success changes nothing. */
  async run(leaseId: string): Promise<ActivationResult> {
    const opened = await this.open(leaseId);
    if (typeof opened === 'string') return { outcome: opened, steps: (await this.deps.leases.get(leaseId))?.steps ?? { done: [], failed: null } };
    return { outcome: 'ran', steps: await this.finish(opened) };
  }

  /**
   * Opens a run: the failure cleared and `token` to redo, since it checks the owner. When the owner
   * is outside the allowed set, the token step is written failed and the run is refused.
   */
  private async open(leaseId: string): Promise<Run | ActivationOutcome> {
    const lease = await this.deps.leases.get(leaseId);
    if (!lease || lease.state !== 'attached' || lease.botId === null) return 'not_attached';
    const bot = await this.deps.registry.find(lease.botId);
    const owner = await this.ownerOf(lease.botId);
    if (!bot || !owner) return 'not_attached';
    const allowed = await this.allowed(lease.tenantId, owner.ownerUserId);
    const done = lease.steps.done.filter((s) => s !== 'token');
    const steps: LeaseSteps = allowed ? { done, failed: null } : failedSteps('token', ownerOutside(owner.ownerUserId), done);
    if (!(await this.deps.leases.saveSteps(lease.id, lease.version, steps))) return 'steps_moved';
    if (!allowed) return 'owner_outside';
    return { lease: { ...lease, botId: lease.botId }, bot, ownerUserId: owner.ownerUserId, version: lease.version + 1, steps };
  }

  private async finish(run: Run): Promise<LeaseSteps> {
    for (const step of LEASE_STEPS) {
      const before = run.steps;
      if (before.done.includes(step)) continue;
      let next: LeaseSteps;
      try {
        await this.perform(step, run);
        next = { done: LEASE_STEPS.filter((s) => s === step || before.done.includes(s)), failed: null };
      } catch (error) {
        const message = scrubSecrets(error instanceof LaunchwrightError ? `${error.code}: ${messageOf(error)}` : messageOf(error)).slice(0, STEP_MESSAGE_MAX);
        next = failedSteps(step, message, before.done);
        this.deps.log?.warn('telegram.managed.step_failed', { leaseId: run.lease.id, botId: run.lease.botId, step, error: message });
      }
      if (!(await this.deps.leases.saveSteps(run.lease.id, run.version, next))) {
        this.deps.log?.warn('telegram.managed.steps_moved', { leaseId: run.lease.id, step });
        return (await this.deps.leases.get(run.lease.id))?.steps ?? next;
      }
      run.version += 1;
      run.steps = next;
      if (next.failed) break;
    }
    this.deps.registry.forget(run.lease.botId);
    return run.steps;
  }

  private async perform(step: LeaseStep, run: Run): Promise<void> {
    const { duties } = this.deps;
    if (step === 'token') return this.token(run);
    if (step === 'webhook') return void (await duties.webhook(run.bot));
    if (step === 'profile') return void (await duties.profile(run.bot, await this.profileOf(run.lease)));
    if (step === 'commands') return void (await duties.commands(run.bot));
    if (step === 'menu') return void (await duties.menu(run.bot));
    if (step === 'link') return this.link(run);
    return this.activate(run);
  }

  /**
   * Sets the profile of the bot of an active lease again, from the owner `profile` hook. False when
   * the lease is not active.
   */
  async refreshProfile(leaseId: string): Promise<boolean> {
    const lease = await this.deps.leases.get(leaseId);
    if (lease?.state !== 'active' || lease.botId === null) return false;
    const bot = await this.deps.registry.find(lease.botId);
    if (!bot) return false;
    await this.deps.duties.profile(bot, await this.profileOf(lease));
    return true;
  }

  private async profileOf(lease: Lease): Promise<BotProfile> {
    const own = await this.deps.hooks.owner(lease.ownerKind)?.profile?.(lease);
    // The menu step sets the menu button; the profile step leaves it out. A profile without a
    // description sets an empty one, so the text of an earlier face or owner does not stay. The
    // photo passes as the owner gives it: null removes it, undefined leaves it.
    const profile = own ?? this.deps.defaultProfile(lease);
    return {
      name: profile.name,
      description: profile.description ?? '',
      shortDescription: profile.shortDescription ?? '',
      ...(own?.photo !== undefined ? { photo: own.photo } : {}),
    };
  }

  /** Reads the token through the manager bot again, and stores it when it changed. */
  private async token(run: Run): Promise<void> {
    const owner = await this.ownerOf(run.lease.botId);
    if (!owner || !(await this.allowed(run.lease.tenantId, owner.ownerUserId))) throw new LaunchwrightError('telegram.managed.owner_outside', ownerOutside(owner?.ownerUserId ?? null));
    if (owner.managerBotId === null) throw new LaunchwrightError('telegram.managed.no_manager', `Bot ${run.lease.botId} has no manager bot.`, { context: { botId: run.lease.botId } });
    const manager = await this.deps.registry.api(owner.managerBotId);
    const fresh = await manager.getManagedBotToken(run.lease.botId);
    const vault = this.deps.vault();
    const ref = { id: run.lease.botId, name: owner.name };
    const stored = await vault.get(ref);
    if (stored !== undefined && safeEqual(fresh, stored)) return;
    if (!vault.store) throw new LaunchwrightError('telegram.vault.read_only', `The token vault "${vault.name}" cannot store the token of bot ${run.lease.botId}.`);
    await vault.store(ref, fresh);
    this.deps.registry.forget(run.lease.botId);
  }

  /** The owner's link and the lease's `link_ref` in one transaction. A lease with a link skips. */
  private async link(run: Run): Promise<void> {
    const hook = this.deps.hooks.owner(run.lease.ownerKind)?.link;
    const current = await this.deps.leases.get(run.lease.id);
    if (!hook || current?.linkRef) return;
    await this.deps.db().transaction(async (tx) => {
      const ref = await hook(current ?? run.lease, { tx });
      if (!(await this.deps.leases.setLink(run.lease.id, ref, { tx }))) {
        throw new LaunchwrightError('telegram.managed.link_raced', `Lease ${run.lease.id} got a link from another run.`, { context: { leaseId: run.lease.id } });
      }
    });
  }

  /**
   * The last step: the lease is active, and the owner's `activated` hook runs, in one transaction.
   * It locks the bot row first, the lock that an owner change takes, and refuses unless the row
   * still names the owner that this run found allowed.
   */
  private async activate(run: Run): Promise<void> {
    const hook = this.deps.hooks.owner(run.lease.ownerKind);
    try {
      await this.deps.db().transaction(async (tx) => {
        const [held] = await tx.select({ owner: bots.ownerUserId }).from(bots).where(eq(bots.botId, run.lease.botId)).for('update');
        if (held?.owner !== run.ownerUserId) throw new LaunchwrightError('telegram.managed.owner_outside', ownerOutside(held?.owner ?? null));
        const needsLink = hook?.link !== undefined;
        const rows = await tx
          .update(leases)
          .set({ state: 'active', activatedAt: (this.deps.clock ?? systemClock).date() })
          .where(and(eq(leases.id, run.lease.id), eq(leases.state, 'attached'), eq(leases.botId, run.lease.botId), ...(needsLink ? [isNotNull(leases.linkRef)] : [])))
          .returning();
        if (rows.length === 0) throw new LaunchwrightError('telegram.managed.lease_moved', `Lease ${run.lease.id} is no longer attached to bot ${run.lease.botId}.`);
        const active = await this.deps.leases.get(run.lease.id, { tx });
        if (active) await hook?.activated?.(active, { tx });
      });
    } catch (error) {
      if (isSqlState(error, SQLSTATE.uniqueViolation)) {
        throw new LaunchwrightError('telegram.managed.bot_in_use', `Bot ${run.lease.botId} serves another lease.`, { cause: error, context: { botId: run.lease.botId } });
      }
      throw error;
    }
  }
}
