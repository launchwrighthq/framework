// What `partners` calls of the managed bot manager of `telegram`. A partner bot is the owner of a
// lease of owner kind `partner`; the manager adopts bots, matches them to leases, runs activation
// and serves readers, and calls back the lease hooks of `bots-lease.mts`. `partners` imports
// nothing of `telegram` here, so an app without it runs the request pages alone: the shapes below
// are the parts of `ManagedBotManager` and its `LeaseStore` that the bots read.
import type { Db } from '@launchwrighthq/db';

/** The owner kind of the leases of partner bots. */
export const PARTNER_LEASE_KIND = 'partner';

/** The activation steps in their order, as the manager stores them. */
export const ACTIVATION_STEPS = ['token', 'webhook', 'profile', 'commands', 'menu', 'link', 'activate'] as const;

export interface LeaseSteps {
  done: string[];
  failed: { step: string; message: string } | null;
  /** Why the last profile write set no photo, or null after a photo that Telegram took. */
  photo?: { message: string } | null;
}

/** A lease as the manager gives it. Telegram ids are numbers there. */
export interface LeaseView {
  id: string;
  tenantId: string;
  ownerKind: string;
  ownerId: string;
  name: string;
  suggestedUsername: string | null;
  botId: number | null;
  /** `waiting`, `creating`, `attached`, `active` or `ended`. */
  state: string;
  creatingBy: number | null;
  steps: LeaseSteps;
  linkRef: string | null;
  activatedAt: Date | null;
  endedAt: Date | null;
}

/** The bytes of a profile photo: the shape of `BotPhoto` of `telegram`. */
export interface PartnerBotPhoto {
  type: 'static' | 'animated';
  bytes: Uint8Array;
  contentType: string;
}

/** The Telegram profile of a partner bot: the shape of `BotProfile` of `telegram` without the menu button. */
export interface PartnerBotProfile {
  name: string;
  description?: string;
  shortDescription?: string;
  /**
   * The welcome art as the profile photo. Null removes the photo; undefined leaves it. A function
   * reads it when the profile step runs, so a failed read fails no step.
   */
  photo?: PartnerBotPhoto | null | (() => Promise<PartnerBotPhoto | null>);
}

/** A managed bot that no lease holds. */
export interface PooledBot {
  botId: number;
  username: string | null;
  ownerUserId: number | null;
}

/** One row of the BotFather checklist. `unknown`: Telegram did not answer. */
export interface ChecklistRow {
  key: string;
  label: string;
  path: string;
  status: 'done' | 'todo' | 'manual' | 'unknown';
}

export type UsernameOnTelegram = 'free' | 'taken' | 'unknown';

export interface BotManagerPort {
  /** Opens a lease that waits for a bot, in the transaction of the caller. */
  open(input: { tenantId: string; ownerKind: string; ownerId: string; name: string; suggestedUsername?: string }, opts: { tx?: Db }): Promise<LeaseView>;
  lease(id: string, opts?: { tx?: Db }): Promise<LeaseView | undefined>;
  /** An operator opened the creation link in Telegram account `operatorId`. False when the lease does not wait. */
  markCreating(id: string, operatorId: number): Promise<boolean>;
  /** Back to waiting. False when the lease is not `creating`. */
  cancelCreation(id: string): Promise<boolean>;
  creationLink(leaseId: string): Promise<string>;
  /** Gives a pooled bot to a waiting lease, then runs activation. */
  assign(leaseId: string, botId: number): Promise<{ outcome: string }>;
  /** Runs activation from the first step not done. Safe to run twice. */
  activate(leaseId: string): Promise<{ outcome: string; steps: LeaseSteps }>;
  /** Sets the profile of the bot of an active lease again, from the owner `profile` hook. False when the lease is not active. */
  refreshProfile(leaseId: string): Promise<boolean>;
  /** Ends a lease; its bot, when it held one, answers "moved" from now on. */
  end(leaseId: string): Promise<boolean>;
  /** Ends a lease that holds no bot, in the transaction of the caller. */
  endWaiting(leaseId: string, opts: { tx: Db }): Promise<void>;
  pool(tenantId: string): Promise<PooledBot[]>;
  /** Whether `t.me/<username>` names an account, through the client of `telegram`. */
  usernameOnTelegram(username: string): Promise<UsernameOnTelegram>;
  /** The username of a managed bot as Telegram last gave it. `tx`: the read joins the lease transaction. */
  username(botId: number, opts?: { tx?: Db }): Promise<string | null>;
  /** The BotFather checklist of a held bot, read from `getMe`. */
  checklist(botId: number): Promise<ChecklistRow[]>;
  /** The Telegram account of an app user, for the creation link. Null: the user linked none. */
  telegramIdOf(tenantId: string, userId: string): Promise<number | null>;
}

/** The parts of `ManagedBotManager` of `telegram` that the port calls. */
export interface ManagerLike {
  open(input: { tenantId: string; ownerKind: string; ownerId: string; name: string; suggestedUsername?: string }, opts?: { tx?: Db }): Promise<LeaseView>;
  activate(leaseId: string): Promise<{ outcome: string; steps: LeaseSteps }>;
  refreshProfile(leaseId: string): Promise<boolean>;
  assign(leaseId: string, botId: number): Promise<{ outcome: string }>;
  end(leaseId: string): Promise<boolean>;
  pool(tenantId: string): Promise<PooledBot[]>;
  readonly leases: {
    get(id: string, opts?: { tx?: Db }): Promise<LeaseView | undefined>;
    markCreating(id: string, operatorId: number): Promise<boolean>;
    cancelCreation(id: string): Promise<boolean>;
    end(id: string, opts?: { tx?: Db }): Promise<unknown>;
  };
}

/**
 * What the port needs beside the manager: the reads of `telegram` that the manager does not give.
 * `creationLink` is `ManagedBotManager.creationLink` with the lease of the store.
 */
export type PortExtras = Pick<BotManagerPort, 'creationLink' | 'usernameOnTelegram' | 'username' | 'checklist' | 'telegramIdOf'>;

/** The port over the managed bot manager of `telegram`. The app builds it in its provider. */
export function managerPort(m: ManagerLike, extras: PortExtras): BotManagerPort {
  return {
    open: (input, opts) => m.open(input, opts),
    lease: (id, opts) => m.leases.get(id, opts),
    markCreating: (id, operatorId) => m.leases.markCreating(id, operatorId),
    cancelCreation: (id) => m.leases.cancelCreation(id),
    creationLink: (leaseId) => extras.creationLink(leaseId),
    assign: (leaseId, botId) => m.assign(leaseId, botId),
    activate: (leaseId) => m.activate(leaseId),
    refreshProfile: (leaseId) => m.refreshProfile(leaseId),
    end: (leaseId) => m.end(leaseId),
    async endWaiting(leaseId, opts) {
      await m.leases.end(leaseId, opts);
    },
    pool: (tenantId) => m.pool(tenantId),
    usernameOnTelegram: (u) => extras.usernameOnTelegram(u),
    username: (botId, opts) => extras.username(botId, opts),
    checklist: (botId) => extras.checklist(botId),
    telegramIdOf: (tenantId, userId) => extras.telegramIdOf(tenantId, userId),
  };
}

/** The storage that keeps the welcome art uploads: the part of a `storage` driver that the bots call. */
export interface BotArtStore {
  presign(key: string, opts: { method: 'PUT'; expiresIn: number; contentType?: string }): Promise<string>;
  head(key: string): Promise<{ size: number; contentType?: string } | null>;
  /** The bytes of an upload, or null when the key holds none. */
  get(key: string): Promise<AsyncIterable<Uint8Array> | null>;
}
