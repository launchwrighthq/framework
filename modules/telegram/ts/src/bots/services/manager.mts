// The managed bot manager. A manager bot of the brand hears `managed_bot`: a new bot from an allowed
// creator is adopted (token sealed in the vault), matched to a lease, else kept in the pool. A later
// update of a held bot records its new owner and token, and an owner outside the allowed set
// suspends its leases. The operator actions (assign, activate, end) and the send path of a leased
// bot are here too.
import { DEFAULT_TENANT_ID, type Db, type WriteOptions } from '@launchwrighthq/db';
import { LaunchwrightError, type Logger, messageOf, safeEqual } from '@launchwrighthq/kernel';
import { and, eq, inArray } from 'drizzle-orm';
import type { Params } from '../../engine/services/api.mts';
import type { BotRef } from '../../engine/services/context.mts';
import type { DeliveryResult, Sender, SendOptions } from '../../engine/services/sender.mts';
import type { TgManagedBotUpdated } from '../../engine/services/types.mts';
import { bots, leases } from '../../schema.mts';
import type { TokenVault } from '../drivers/vault/contract.mts';
import { type Activation, type ActivationResult, ownerOutside } from './activation.mts';
import { HOLDING, type Lease, type LeaseStore, type OpenLease, type PooledBot, WAITING } from './leases.mts';
import type { ManagedBotRegistry } from './managed-hooks.mts';
import type { BotRegistry } from './registry.mts';

export interface ManagerDeps {
  db: () => Db;
  registry: BotRegistry;
  leases: LeaseStore;
  activation: Activation;
  hooks: ManagedBotRegistry;
  sender: Sender;
  vault: () => TokenVault;
  /** The Mini App that a leased bot opens (config `telegram.managed.miniAppUrl`). */
  miniAppUrl?: string;
  log?: Logger;
}

/** What a `managed_bot` update did. */
export type ManagedBotOutcome = 'refused' | 'pooled' | 'matched' | 'refreshed' | 'foreign';

/** What an assign did. `assigned` comes with the activation run. */
export type AssignResult = { outcome: 'assigned'; activation: ActivationResult } | { outcome: 'not_in_pool' | 'not_waiting' };

export class ManagedBotManager {
  constructor(private readonly deps: ManagerDeps) {}

  get leases(): LeaseStore {
    return this.deps.leases;
  }

  get hooks(): ManagedBotRegistry {
    return this.deps.hooks;
  }

  /** One `managed_bot` update of manager bot `manager`. */
  async onManagedBot(manager: BotRef, update: TgManagedBotUpdated): Promise<ManagedBotOutcome> {
    const tenantId = manager.tenantId ?? DEFAULT_TENANT_ID;
    const [held] = await this.deps.db().select({ tenantId: bots.tenantId, kind: bots.kind }).from(bots).where(eq(bots.botId, update.bot.id));
    if (!held) return this.adopt(manager, tenantId, update);
    if (held.tenantId !== tenantId || held.kind !== 'managed') {
      this.deps.log?.warn('telegram.managed.foreign', { managerBotId: manager.id, botId: update.bot.id });
      return 'foreign';
    }
    await this.refresh(manager, update);
    return 'refreshed';
  }

  /** A bot this tenant has never held: adopted from an allowed creator only, then matched or pooled. */
  private async adopt(manager: BotRef, tenantId: string, update: TgManagedBotUpdated): Promise<ManagedBotOutcome> {
    const creator = update.user.id;
    if (!(await this.deps.activation.allowed(tenantId, creator))) {
      this.deps.log?.warn('telegram.managed.refused', { managerBotId: manager.id, botId: update.bot.id, creator });
      return 'refused';
    }
    const bot = await this.deps.registry.adopt(manager.id, update, { tenantId, duties: 'skip' });
    const match = this.deps.hooks.hooks().match ?? ((input) => this.deps.leases.match(input));
    const leaseId = await match({ tenantId, creatorId: creator, username: update.bot.username });
    if (leaseId === undefined || !(await this.deps.leases.attach(leaseId, bot.id, { creator }))) {
      this.deps.log?.info('telegram.managed.pooled', { botId: bot.id, tenantId });
      return 'pooled';
    }
    await this.deps.activation.run(leaseId);
    return 'matched';
  }

  /**
   * A held bot: its owner, names and token as Telegram reports them now. An owner change to an
   * account outside the allowed set suspends the leases of the bot, in the transaction that locks
   * the bot row, so the activate step either sees the new owner or is undone.
   */
  private async refresh(manager: BotRef, update: TgManagedBotUpdated): Promise<void> {
    const id = update.bot.id;
    const owner = update.user.id;
    const [row] = await this.deps.db().select({ tenantId: bots.tenantId, name: bots.name }).from(bots).where(eq(bots.botId, id));
    if (!row) return;
    const allowed = await this.deps.activation.allowed(row.tenantId, owner);
    const token = await (await this.deps.registry.api(manager.id)).getManagedBotToken(id);
    const suspended = await this.deps.db().transaction(async (tx) => {
      const [before] = await tx.select({ owner: bots.ownerUserId }).from(bots).where(eq(bots.botId, id)).for('update');
      await tx
        .update(bots)
        .set({ ownerUserId: owner, username: update.bot.username ?? null, firstName: update.bot.first_name ?? null })
        .where(eq(bots.botId, id));
      if (allowed || before?.owner === owner) return [];
      return this.deps.leases.suspendBot(id, ownerOutside(owner), { tx });
    });
    const vault = this.deps.vault();
    const stored = await vault.get({ id, name: row.name });
    if ((stored === undefined || !safeEqual(token, stored)) && vault.store) {
      await vault.store({ id, name: row.name }, token);
      this.deps.registry.forget(id);
    }
    await this.tellSuspended(suspended, ownerOutside(owner));
  }

  private async tellSuspended(list: readonly Lease[], reason: string): Promise<void> {
    if (list.length === 0) return;
    this.deps.log?.warn('telegram.managed.suspended', { leases: list.map((l) => l.id), reason });
    for (const kind of new Set(list.map((l) => l.ownerKind))) {
      await this.deps.hooks.owner(kind)?.suspended?.(
        list.filter((l) => l.ownerKind === kind),
        reason,
      );
    }
  }

  /**
   * Suspends the leases of every managed bot of the tenant that Telegram account `userId` owns.
   * Call it when that account leaves the allowed set. The leases it moved.
   */
  async suspendOwnedBy(tenantId: string, userId: number): Promise<Lease[]> {
    const reason = ownerOutside(userId);
    const moved = await this.deps.db().transaction(async (tx) => {
      const owned = await tx
        .select({ botId: bots.botId })
        .from(bots)
        .where(and(eq(bots.tenantId, tenantId), eq(bots.kind, 'managed'), eq(bots.ownerUserId, userId)))
        .for('update');
      const out: Lease[] = [];
      for (const { botId } of owned) out.push(...(await this.deps.leases.suspendBot(botId, reason, { tx })));
      return out;
    });
    await this.tellSuspended(moved, reason);
    return moved;
  }

  /** Opens a lease that waits for a bot. */
  open(input: OpenLease, opts: WriteOptions = {}): Promise<Lease> {
    return this.deps.leases.open(input, opts);
  }

  /** Runs activation from the first step not done. */
  activate(leaseId: string): Promise<ActivationResult> {
    return this.deps.activation.run(leaseId);
  }

  /** Sets the profile of the bot of an active lease again, after its owner changed it. False when the lease is not active. */
  refreshProfile(leaseId: string): Promise<boolean> {
    return this.deps.activation.refreshProfile(leaseId);
  }

  /** Gives a pooled bot of the lease's tenant to a waiting lease, then runs activation. */
  async assign(leaseId: string, botId: number): Promise<AssignResult> {
    const lease = await this.deps.leases.get(leaseId);
    if (!lease || !WAITING.includes(lease.state) || lease.botId !== null) return { outcome: 'not_waiting' };
    const outcome = await this.deps.db().transaction(async (tx) => {
      const [bot] = await tx
        .select({ id: bots.botId })
        .from(bots)
        .where(and(eq(bots.botId, botId), eq(bots.tenantId, lease.tenantId), eq(bots.kind, 'managed'), eq(bots.active, true)))
        .for('update');
      if (!bot) return 'not_in_pool' as const;
      const [held] = await tx.select({ id: leases.id }).from(leases).where(and(eq(leases.botId, botId), inArray(leases.state, [...HOLDING])));
      if (held) return 'not_in_pool' as const;
      return (await this.deps.leases.attach(leaseId, botId, { tx })) ? ('assigned' as const) : ('not_waiting' as const);
    });
    if (outcome !== 'assigned') return { outcome };
    return { outcome, activation: await this.deps.activation.run(leaseId) };
  }

  /**
   * Ends a lease. A bot that it held is free again: its menu button goes back to the default, and
   * its webhook stays, so it answers every message with the moved card. False when it was ended.
   */
  async end(leaseId: string): Promise<boolean> {
    const before = await this.deps.leases.end(leaseId);
    if (!before) return false;
    if (before.botId === null || !HOLDING.includes(before.state)) return true;
    this.deps.registry.forget(before.botId);
    try {
      await (await this.deps.registry.api(before.botId)).setChatMenuButton({ type: 'default' });
    } catch (error) {
      this.deps.log?.warn('telegram.managed.menu_not_cleared', { leaseId, botId: before.botId, error: messageOf(error) });
    }
    return true;
  }

  pool(tenantId: string): Promise<PooledBot[]> {
    return this.deps.leases.pool(tenantId);
  }

  /** True when bot `botId` serves an active lease of tenant `tenantId`: its Mini App may sign in. */
  async serves(tenantId: string, botId: number): Promise<boolean> {
    return (await this.deps.leases.activeOf(botId))?.tenantId === tenantId;
  }

  /** The active lease that bot `botId` serves, if any. */
  activeLease(botId: number): Promise<Lease | undefined> {
    return this.deps.leases.activeOf(botId);
  }

  /** The Mini App address of a managed bot: `bot` names it, then `params`, on `route` when given. */
  launchUrl(botId: number, route?: string, params: Record<string, string> = {}): string {
    if (!this.deps.miniAppUrl) throw new LaunchwrightError('telegram.managed.no_miniapp', 'Config telegram.managed.miniAppUrl is not set.', { context: { key: 'telegram.managed.miniAppUrl' } });
    const url = new URL(this.deps.miniAppUrl);
    if (route) url.pathname = `${url.pathname.replace(/\/+$/, '')}/${route.replace(/^\/+/, '')}`;
    url.searchParams.set('bot', String(botId));
    for (const [name, value] of Object.entries(params)) if (value !== '') url.searchParams.set(name, value);
    return url.toString();
  }

  /**
   * The address that creates the bot of a lease in Telegram, for the manager bot of its tenant:
   * `https://t.me/newbot/<manager>/<suggested username>?name=<name>`.
   */
  async creationLink(lease: Lease): Promise<string> {
    const managers = await Promise.all(this.deps.registry.managers().map((name) => this.deps.registry.byName(name)));
    const manager = managers.find((m) => m && (m.tenantId ?? DEFAULT_TENANT_ID) === lease.tenantId);
    if (!manager) throw new LaunchwrightError('telegram.managed.no_manager', `Tenant ${lease.tenantId} has no manager bot.`, { context: { tenantId: lease.tenantId } });
    const username = manager.username ?? (await (await this.deps.registry.api(manager.id)).getMe()).username;
    return `https://t.me/newbot/${username}/${lease.suggestedUsername ?? ''}?name=${encodeURIComponent(lease.name)}`;
  }

  /**
   * Sends one Bot API call through the bot of an active lease, for a broadcast: the rate gate, the
   * 429 wait and the blocked set of the sender. A lease that is not active gives `lease_inactive`.
   */
  async deliver(leaseId: string, method: string, params: Params & { chat_id: number | string }, opts: SendOptions = {}): Promise<DeliveryResult> {
    const lease = await this.deps.leases.get(leaseId);
    if (!lease || lease.state !== 'active' || lease.botId === null) return { status: 'permanent', reason: 'lease_inactive' };
    const result = await this.deps.sender.deliver(await this.deps.registry.api(lease.botId), method, params, opts);
    if (result.status === 'permanent' && result.reason === 'unauthorized') this.deps.registry.forget(lease.botId);
    return result;
  }
}
