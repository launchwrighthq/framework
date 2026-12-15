// The hooks of the managed bot manager. The product gives the welcome card, the commands of a
// leased bot and the check of who may own a bot. Each owner kind (for example `partner`) gives the
// link step, the activation write, the start and block records, and the profile of its leases.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { BotRef } from '../../engine/services/context.mts';
import type { ButtonSpec } from '../../engine/services/keyboard.mts';
import type { TgUser } from '../../engine/services/types.mts';
import type { BotProfile } from '../../menu/services/profile-sync.mts';
import type { Lease } from './leases.mts';

/** What a leased bot sends on `/start` (`welcome`), and what a free bot sends (`moved`). */
export interface WelcomeCard {
  text: string;
  /** A photo: an address or a `file_id`. With it, `text` is the caption. */
  photo?: string;
  keyboard?: readonly (readonly ButtonSpec[])[];
  parseMode?: 'HTML' | 'MarkdownV2';
}

export interface CardInput {
  kind: 'welcome' | 'moved';
  bot: BotRef;
  /** The active lease. Absent for `moved`. */
  lease?: Lease;
  reader: TgUser;
  locale: string;
  /** The `/start` payload, or ''. */
  payload: string;
  /** The Mini App address of this bot, with the payload as `startapp` when there is one. */
  launchUrl: string;
  t: (key: string, values?: Record<string, unknown>) => string;
}

/** One command of a leased bot: a line and a button that opens a Mini App route. */
export interface LeasedCommand {
  /** 1 to 32 of a-z, 0-9 and _. Not `start`. */
  command: string;
  /** The i18n key of the menu description. */
  description: string;
  /** The Mini App route, for example `/vip`. */
  route: string;
  /** The i18n keys of the line and of the button. */
  text: string;
  button: string;
  /** The menu order, ascending. Default: the order of registration. */
  priority?: number;
}

/** A `/start` of a reader in a leased bot. */
export interface LeaseStart {
  userId: number;
  chatId: number;
  payload: string;
  locale: string;
  username?: string;
  firstName?: string;
}

/** The hooks of one owner kind. Each write hook gets the transaction of the lease write. */
export interface LeaseOwner {
  kind: string;
  /** The link step: makes the link of the lease and gives its id. It runs once per lease. */
  link?(lease: Lease, opts: { tx: Db }): Promise<string>;
  /** Runs in the transaction that makes the lease active. A throw keeps the lease `attached`. */
  activated?(lease: Lease, opts: { tx: Db }): Promise<void>;
  /** The leases that a change of the bot owner suspended, after the commit. */
  suspended?(leases: readonly Lease[], reason: string): Promise<void>;
  /** A `/start` in the bot of an active lease. */
  started?(lease: Lease, start: LeaseStart): Promise<void>;
  /** A reader blocked (`kicked`) or unblocked (`member`) the bot of an active lease. */
  membership?(lease: Lease, change: { userId: number; status: 'kicked' | 'member' }): Promise<void>;
  /**
   * The profile that the profile step sets. Default: config `dbBots.profile` with the lease name.
   * `ManagedBotManager.refreshProfile` sets it again on a live bot, for example after an edit. A
   * `photo` uploads as the profile photo of the bot through its own token; null removes it. A
   * static photo must be a JPEG. A photo error fails no step: the lease steps keep it in `photo`.
   */
  profile?(lease: Lease): Promise<BotProfile | undefined>;
  /** The names of the bot of an active lease as the `getMe` sync read them, after their write. */
  synced?(lease: Lease, me: { username: string | null; firstName: string | null }): Promise<void>;
}

/** The hooks of the product. */
export interface ManagedBotHooks {
  /** True when this Telegram account may own a managed bot of the tenant. Default: every account. */
  allowedOwner?(input: { tenantId: string; userId: number }): Promise<boolean>;
  /** The lease that a new bot fills, or undefined for the pool. Default: `LeaseStore.match`. */
  match?(input: { tenantId: string; creatorId: number; username?: string | undefined }): Promise<string | undefined>;
  /** The welcome and moved cards. Default: a line and a button from the engine texts. */
  card?(input: CardInput): Promise<WelcomeCard>;
}

const COMMAND = /^[a-z0-9_]{1,32}$/;

function refuse(code: string, message: string, context: Record<string, unknown>): never {
  throw new LaunchwrightError(code, message, { context });
}

/** The registered hooks, owners and commands. Register them in the `register` or `boot` of a provider. */
export class ManagedBotRegistry {
  private product: ManagedBotHooks = {};
  private readonly owners = new Map<string, LeaseOwner>();
  private readonly list: LeasedCommand[] = [];
  private sealed = false;

  /** Sets product hooks. A hook set twice throws `telegram.managed.duplicate`. */
  configure(hooks: ManagedBotHooks): void {
    for (const key of Object.keys(hooks) as (keyof ManagedBotHooks)[]) {
      if (this.product[key] !== undefined) refuse('telegram.managed.duplicate', `The managed bot hook "${key}" is set already.`, { hook: key });
    }
    this.product = { ...this.product, ...hooks };
  }

  registerOwner(owner: LeaseOwner): void {
    if (this.owners.has(owner.kind)) refuse('telegram.managed.duplicate', `The lease owner kind "${owner.kind}" is registered already.`, { kind: owner.kind });
    this.owners.set(owner.kind, owner);
  }

  /** Adds a command. Throws `telegram.managed.sealed` after the leased bot feature was built. */
  registerCommand(command: LeasedCommand): void {
    if (this.sealed) refuse('telegram.managed.sealed', `Command /${command.command} comes after the leased bot feature was built. Register it in register() or boot().`, { command: command.command });
    if (!COMMAND.test(command.command) || command.command === 'start') refuse('telegram.managed.command', `Command "${command.command}" must be 1 to 32 of a-z, 0-9 and _, and not start.`, { command: command.command });
    if (this.list.some((c) => c.command === command.command)) refuse('telegram.managed.duplicate', `Command /${command.command} is registered already.`, { command: command.command });
    this.list.push(command);
  }

  hooks(): ManagedBotHooks {
    return this.product;
  }

  owner(kind: string): LeaseOwner | undefined {
    return this.owners.get(kind);
  }

  /** The commands, and no more registrations after this call. */
  seal(): readonly LeasedCommand[] {
    this.sealed = true;
    return [...this.list];
  }
}
