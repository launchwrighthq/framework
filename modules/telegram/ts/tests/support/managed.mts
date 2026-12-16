// The managed bot manager over the harness: the lease store, activation with the real webhook,
// profile and menu syncs against the fake Bot API, the manager bot feature and the leased bot
// feature. A recording owner kind `partner` keeps each hook call.
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { Activation, type ActivationDuties } from '../../src/bots/services/activation.mts';
import { leasedBotsFeature } from '../../src/bots/services/leased-bot.mts';
import { type Lease, LeaseStore } from '../../src/bots/services/leases.mts';
import { managedBotsFeature } from '../../src/bots/services/managed.mts';
import { type LeasedCommand, type LeaseOwner, type LeaseStart, type ManagedBotHooks, ManagedBotRegistry } from '../../src/bots/services/managed-hooks.mts';
import { ManagedBotManager } from '../../src/bots/services/manager.mts';
import { DefaultAccessPolicy } from '../../src/engine/services/access.mts';
import { MenuSync } from '../../src/menu/services/menu-sync.mts';
import { type BotProfile, ProfileSync } from '../../src/menu/services/profile-sync.mts';
import type { TgUser } from '../../src/engine/services/types.mts';
import { makeUpdate, TEST_USER } from '../../src/testing/index.mts';
import { BOT_B, type Harness, harness } from './harness.mts';

export const MINI_APP = 'https://app.example.com/tg';
/** The operator who opens creation links: the test user of the fake. */
export const OPERATOR = TEST_USER.id;
export const PARTNER_BOT = { id: 444444, username: 'pod_partner_bot' };
export const READER: TgUser = { id: 5001, is_bot: false, first_name: 'Reader', language_code: 'en' };
export const VIP: LeasedCommand = { command: 'vip', description: 'cmd.vip', route: '/vip', text: 'vip.line', button: 'vip.button' };

/** What the owner hooks saw. */
export interface OwnerLog {
  links: string[];
  activated: string[];
  suspended: Array<{ ids: string[]; reason: string }>;
  starts: Array<{ lease: string; start: LeaseStart }>;
  membership: Array<{ lease: string; userId: number; status: string }>;
  synced: Array<{ lease: string; username: string | null; firstName: string | null }>;
}

export interface ManagedStack {
  h: Harness;
  hooks: ManagedBotRegistry;
  leases: LeaseStore;
  manager: ManagedBotManager;
  log: OwnerLog;
  /** The accounts that may own a managed bot. */
  allowed: Set<number>;
  /** Owner hooks that throw once, by name. */
  failOnce: Set<'link' | 'activated'>;
  /** What the owner `profile` hook gives; undefined gives the default profile. */
  face: { profile?: BotProfile };
}

export interface StackOptions {
  commands?: LeasedCommand[];
  hooks?: ManagedBotHooks;
  duties?: Partial<ActivationDuties>;
}

function recordingOwner(log: OwnerLog, failOnce: Set<'link' | 'activated'>, face: { profile?: BotProfile }): LeaseOwner {
  return {
    kind: 'partner',
    async link(lease: Lease) {
      if (failOnce.delete('link')) throw new Error('link store down');
      log.links.push(lease.id);
      return `link-${log.links.length}`;
    },
    async activated(lease) {
      if (failOnce.delete('activated')) throw new Error('approval store down');
      log.activated.push(lease.id);
    },
    async suspended(list, reason) {
      log.suspended.push({ ids: list.map((l) => l.id), reason });
    },
    async started(lease, start) {
      log.starts.push({ lease: lease.id, start });
    },
    async membership(lease, change) {
      log.membership.push({ lease: lease.id, ...change });
    },
    async profile() {
      return face.profile;
    },
    async synced(lease, me) {
      log.synced.push({ lease: lease.id, ...me });
    },
  };
}

export function managedStack(db: Db, opts: StackOptions = {}): ManagedStack {
  const h = harness({ db });
  const hooks = new ManagedBotRegistry();
  const allowed = new Set<number>([OPERATOR]);
  const failOnce = new Set<'link' | 'activated'>();
  const log: OwnerLog = { links: [], activated: [], suspended: [], starts: [], membership: [], synced: [] };
  const face: { profile?: BotProfile } = {};
  hooks.configure({ allowedOwner: async ({ userId }) => allowed.has(userId), ...opts.hooks });
  hooks.registerOwner(recordingOwner(log, failOnce, face));
  for (const command of opts.commands ?? []) hooks.registerCommand(command);
  const leases = new LeaseStore(() => db);
  const syncDeps = { api: (botId: number) => h.registry.api(botId), translator: () => h.translator, store: () => h.sessions };
  const profile = new ProfileSync(syncDeps);
  const menu = new MenuSync({ ...syncDeps, features: h.features, policy: new DefaultAccessPolicy(), roles: h.roles });
  const holder: { manager?: ManagedBotManager } = {};
  const self = (): ManagedBotManager => holder.manager as ManagedBotManager;
  const activation = new Activation({
    db: () => db,
    leases,
    registry: h.registry,
    vault: () => h.vault,
    hooks,
    duties: {
      webhook: (bot) => h.runtime.setWebhook(bot),
      profile: (bot, p) => profile.sync(bot, p, { force: true }),
      commands: (bot) => menu.sync(bot, { force: true }),
      menu: (bot) => profile.sync(bot, { menuButton: { text: 'Open', url: self().launchUrl(bot.id) } }, { force: true }),
      ...opts.duties,
    },
    defaultProfile: (lease) => ({ name: lease.name }),
  });
  const manager = new ManagedBotManager({ db: () => db, registry: h.registry, leases, activation, hooks, sender: h.sender, vault: () => h.vault, miniAppUrl: MINI_APP });
  holder.manager = manager;
  h.features.add(managedBotsFeature(() => h.registry, h.registry.managers(), (bot, update) => self().onManagedBot(bot, update)));
  h.features.add(leasedBotsFeature(self, hooks.seal()));
  return { h, hooks, leases, manager, log, allowed, failOnce, face };
}

/** Opens a lease, marks it creating by the operator, and sends the manager bot the creation of its bot. */
export async function createdLease(s: ManagedStack, bot: { id: number; username: string } = PARTNER_BOT): Promise<Lease> {
  const lease = await s.manager.open({ tenantId: DEFAULT_TENANT_ID, ownerKind: 'partner', ownerId: 'p1', name: 'Pod Bot', suggestedUsername: bot.username });
  await s.leases.markCreating(lease.id, OPERATOR);
  await sendCreation(s, TEST_USER, bot);
  return (await s.leases.get(lease.id)) as Lease;
}

/** The `managed_bot` update of `owner` and `bot` through the manager bot. */
export async function sendCreation(s: ManagedStack, owner: TgUser, bot: { id: number; username: string }): Promise<void> {
  const manager = await s.h.registry.get(BOT_B.id);
  if (!manager) throw new Error('the harness has no manager bot');
  await s.h.runtime.process(manager, makeUpdate.managedBot(owner, bot));
}
