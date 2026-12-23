// The bot registry: bots from config (`static`), bots in `telegram_bots` (`db`), and bots that a
// manager bot adopted (`managed`, Bot API 9.6 `managed_bot`). Tokens come from the token vault and
// are cached in memory until Telegram refuses one (401).
import { DEFAULT_TENANT_ID, type Db } from '@launchwrighthq/db';
import { LaunchwrightError, type Logger } from '@launchwrighthq/kernel';
import { and, asc, eq } from 'drizzle-orm';
import { BotApi, botIdOfToken, type FetchFn } from '../../engine/services/api.mts';
import type { BotRef } from '../../engine/services/context.mts';
import type { BotDirectory } from '../../engine/services/runtime.mts';
import type { TgManagedBotUpdated } from '../../engine/services/types.mts';
import { type BotRow, bots } from '../../schema.mts';
import type { TokenVault } from '../drivers/vault/contract.mts';

/** A bot from config `telegram.bots.<name>`. */
export interface StaticBot {
  name: string;
  /** The bot id. Taken from the token when the token is in config. */
  id: number;
  username?: string;
  transport: 'webhook' | 'polling';
  /** A manager bot adopts managed bots. */
  manager: boolean;
  tenantId?: string;
}

export interface RegistryDeps {
  static: readonly StaticBot[];
  vault: () => TokenVault;
  /** The tokens of config bots by bot name, for a config bot that the vault has no token of. */
  tokens?: Readonly<Record<string, string | undefined>>;
  /** The database for `db` and `managed` bots. Without it, only config bots exist. */
  db?: () => Db | undefined;
  api: { apiUrl?: string; timeoutMs?: number; fetch?: FetchFn };
  /** How long a database bot stays in memory. Default 60000. */
  rowTtlMs?: number;
  now?: () => number;
  log?: Logger;
  /**
   * Runs after `add` and `adopt` wrote the bot: the provider sets its webhook, its menu and its
   * profile here. A failure goes to the caller; the row and the token stay.
   */
  onAdded?: (bot: BotRef) => Promise<void>;
}

export interface AddBotInput {
  token: string;
  name: string;
  tenantId?: string;
  transport?: 'webhook' | 'polling';
}

function refOfRow(row: BotRow): BotRef {
  return {
    id: row.botId,
    name: row.name,
    ...(row.username ? { username: row.username } : {}),
    // A row is never a config bot, whatever its kind column says: `featureKey` stays `<kind>:<id>`.
    kind: row.kind === 'managed' ? 'managed' : 'db',
    transport: row.transport === 'polling' ? 'polling' : 'webhook',
    tenantId: row.tenantId,
  };
}

/** A bot with its state, for a list of bots. A config bot is always active. */
export interface RegisteredBot extends BotRef {
  /** A config bot without a tenant belongs to the default tenant. */
  tenantId: string;
  active: boolean;
  /** `config` for a bot of config `telegram.bots`, `db` for a row of `telegram_bots`. */
  source: 'config' | 'db';
}

export class BotRegistry implements BotDirectory {
  private readonly clients = new Map<number, BotApi>();
  private readonly rows = new Map<number, { ref: BotRef | undefined; at: number }>();
  private readonly now: () => number;
  /** The config bots, then the bots that `attach` added in this process. */
  private readonly statics: StaticBot[] = [];
  /** The token source of each attached bot, by bot id. */
  private readonly attached = new Map<number, () => Promise<string>>();

  constructor(private readonly deps: RegistryDeps) {
    this.now = deps.now ?? Date.now;
    for (const bot of deps.static) {
      if (this.statics.some((b) => b.name === bot.name)) {
        throw new LaunchwrightError('telegram.bots.duplicate', `Two config bots use the name "${bot.name}".`, { context: { key: `telegram.bots.${bot.name}` } });
      }
      this.statics.push(bot);
    }
  }

  /**
   * Adds a bot of this process only, with its own token source, for a bot whose token lives in
   * the config of another module. It behaves as a config bot: a feature selects it by its name,
   * and `token()` reads `token` instead of the vault. Call it before the pollers start.
   */
  attach(bot: StaticBot, token: () => Promise<string>): BotRef {
    const taken = this.statics.find((b) => b.name === bot.name || b.id === bot.id);
    if (taken) {
      throw new LaunchwrightError('telegram.bots.duplicate', `Bot "${bot.name}" (${bot.id}) cannot attach: bot "${taken.name}" (${taken.id}) has that name or id.`, {
        context: { bot: bot.name },
      });
    }
    this.statics.push(bot);
    this.attached.set(bot.id, token);
    this.forget(bot.id);
    return this.staticRef(bot);
  }

  private db(): Db | undefined {
    return this.deps.db?.();
  }

  private staticRef(bot: StaticBot): BotRef {
    return {
      id: bot.id,
      name: bot.name,
      ...(bot.username ? { username: bot.username } : {}),
      kind: bot.manager ? 'manager' : 'static',
      transport: bot.transport,
      ...(bot.tenantId ? { tenantId: bot.tenantId } : {}),
    };
  }

  /** The config bots that adopt managed bots. */
  managers(): string[] {
    return this.statics.filter((b) => b.manager).map((b) => b.name);
  }

  async list(): Promise<BotRef[]> {
    const out = this.statics.map((b) => this.staticRef(b));
    const db = this.db();
    if (db) {
      const rows = await db.select().from(bots).where(eq(bots.active, true));
      for (const row of rows) if (!out.some((b) => b.id === row.botId)) out.push(refOfRow(row));
    }
    return out;
  }

  async get(botId: number): Promise<BotRef | undefined> {
    const known = this.statics.find((b) => b.id === botId);
    if (known) return this.staticRef(known);
    const db = this.db();
    if (!db) return undefined;
    const cached = this.rows.get(botId);
    if (cached && this.now() - cached.at < (this.deps.rowTtlMs ?? 60_000)) return cached.ref;
    const [row] = await db
      .select()
      .from(bots)
      .where(and(eq(bots.botId, botId), eq(bots.active, true)));
    const ref = row ? refOfRow(row) : undefined;
    this.rows.set(botId, { ref, at: this.now() });
    return ref;
  }

  async byName(name: string, tenantId?: string): Promise<BotRef | undefined> {
    const known = this.statics.find((b) => b.name === name);
    if (known) return this.staticRef(known);
    const db = this.db();
    if (!db) return undefined;
    const [row] = await db
      .select()
      .from(bots)
      .where(and(eq(bots.name, name), eq(bots.tenantId, tenantId ?? DEFAULT_TENANT_ID), eq(bots.active, true)));
    return row ? refOfRow(row) : undefined;
  }

  private registered(bot: StaticBot): RegisteredBot {
    return { ...this.staticRef(bot), tenantId: bot.tenantId ?? DEFAULT_TENANT_ID, active: true, source: 'config' };
  }

  /** One bot by id, active or not, from config or `telegram_bots`. It reads the row, not the cache. */
  async find(botId: number): Promise<RegisteredBot | undefined> {
    const known = this.statics.find((b) => b.id === botId);
    if (known) return this.registered(known);
    const db = this.db();
    if (!db) return undefined;
    const [row] = await db.select().from(bots).where(eq(bots.botId, botId));
    return row ? { ...refOfRow(row), tenantId: row.tenantId, active: row.active, source: 'db' } : undefined;
  }

  /** The bots of one tenant, active or not: config bots first, then the rows by name. */
  async forTenant(tenantId: string): Promise<RegisteredBot[]> {
    const out = this.statics.filter((b) => (b.tenantId ?? DEFAULT_TENANT_ID) === tenantId).map((b) => this.registered(b));
    const db = this.db();
    if (!db) return out;
    const rows = await db.select().from(bots).where(eq(bots.tenantId, tenantId)).orderBy(asc(bots.name));
    for (const row of rows) {
      if (!this.statics.some((b) => b.id === row.botId)) out.push({ ...refOfRow(row), tenantId: row.tenantId, active: row.active, source: 'db' });
    }
    return out;
  }

  /** The token of a bot from its attached source, else the vault, else config for a config bot. Throws `telegram.bots.token` when there is none. */
  async token(bot: Pick<BotRef, 'id' | 'name'>): Promise<string> {
    const source = this.attached.get(bot.id);
    // The id finds the config bot: a database row can carry the name of one.
    const known = source ? undefined : this.statics.find((b) => b.id === bot.id);
    const token = source ? await source() : (await this.deps.vault().get({ id: bot.id, name: bot.name })) ?? (known && this.deps.tokens?.[known.name]);
    if (!token) throw new LaunchwrightError('telegram.bots.token', `The token vault has no token for bot "${bot.name}" (${bot.id}).`, { context: { bot: bot.name } });
    if (botIdOfToken(token) !== bot.id) {
      throw new LaunchwrightError('telegram.bots.token', `The token of bot "${bot.name}" belongs to another bot id.`, { context: { bot: bot.name, key: `telegram.bots.${bot.name}.id` } });
    }
    return token;
  }

  async api(botId: number): Promise<BotApi> {
    const cached = this.clients.get(botId);
    if (cached) return cached;
    const bot = await this.get(botId);
    if (!bot) throw new LaunchwrightError('telegram.bots.unknown', `No active bot has id ${botId}.`, { context: { botId } });
    const client = new BotApi({ token: await this.token(bot), ...this.deps.api });
    this.clients.set(botId, client);
    return client;
  }

  /** Drops the cached client and row of a bot. The next call reads the vault again. */
  forget(botId: number): void {
    this.clients.delete(botId);
    this.rows.delete(botId);
  }

  /** Refuses a database bot whose name is the name of a config bot. */
  private requireFreeName(op: string, name: string): void {
    if (this.statics.some((b) => b.name === name)) {
      throw new LaunchwrightError('telegram.bots.name_taken', `${op}: the name "${name}" belongs to a config bot. Give the bot another name.`, {
        context: { bot: name, key: `telegram.bots.${name}` },
      });
    }
  }

  private requireDb(op: string): Db {
    const db = this.db();
    if (!db) throw new LaunchwrightError('telegram.bots.no_db', `${op} needs the db module: bots that are not in config live in telegram_bots.`);
    return db;
  }

  private requireWritableVault(op: string): TokenVault & Required<Pick<TokenVault, 'store' | 'remove'>> {
    const vault = this.deps.vault();
    if (!vault.supports('write') || !vault.store || !vault.remove) {
      throw new LaunchwrightError('telegram.vault.read_only', `${op} needs a token vault with "write" (sealed or secrets), not "${vault.name}".`, {
        context: { key: 'telegram.vault.default' },
      });
    }
    return vault as TokenVault & Required<Pick<TokenVault, 'store' | 'remove'>>;
  }

  /** Adds a bot by token: `getMe` checks the token, a `db` row holds the bot, the vault holds the token. */
  async add(input: AddBotInput): Promise<BotRef> {
    this.requireFreeName('add', input.name);
    const db = this.requireDb('add');
    const vault = this.requireWritableVault('add');
    const probe = new BotApi({ token: input.token, ...this.deps.api });
    const me = await probe.getMe();
    const values = {
      tenantId: input.tenantId ?? DEFAULT_TENANT_ID,
      botId: probe.botId,
      name: input.name,
      username: me.username,
      kind: 'db',
      transport: input.transport ?? 'webhook',
      active: true,
    };
    await db.insert(bots).values(values).onConflictDoUpdate({ target: bots.botId, set: { username: me.username, name: input.name, active: true } });
    await vault.store({ id: probe.botId, name: input.name }, input.token);
    this.forget(probe.botId);
    const ref: BotRef = { id: probe.botId, name: input.name, username: me.username, kind: 'db', transport: values.transport === 'polling' ? 'polling' : 'webhook', tenantId: values.tenantId };
    await this.deps.onAdded?.(ref);
    return ref;
  }

  /**
   * Adopts a managed bot from a `managed_bot` update of a manager bot: the manager reads the token
   * with `getManagedBotToken`, a `managed` row holds the bot and its owner, the vault holds the
   * token. A second update for the same bot updates the owner, the username and the token.
   * A new row gets `transport` (default `webhook`), and a bot that the table holds keeps its own.
   * `duties: 'skip'` leaves the webhook, the menu and the profile to the activation of a lease.
   */
  async adopt(managerBotId: number, update: TgManagedBotUpdated, opts: { tenantId?: string; name?: string; transport?: BotRef['transport']; duties?: 'run' | 'skip' } = {}): Promise<BotRef> {
    const db = this.requireDb('adopt');
    const vault = this.requireWritableVault('adopt');
    const manager = await this.api(managerBotId);
    const botId = update.bot.id;
    const token = await manager.getManagedBotToken(botId);
    const username = update.bot.username ?? null;
    const firstName = update.bot.first_name ?? null;
    const name = opts.name ?? (username ? username.toLowerCase() : `bot${botId}`);
    this.requireFreeName('adopt', name);
    const tenantId = opts.tenantId ?? (await this.get(managerBotId))?.tenantId ?? DEFAULT_TENANT_ID;
    const [row] = await db
      .insert(bots)
      .values({ tenantId, botId, name, username, firstName, kind: 'managed', transport: opts.transport ?? 'webhook', managerBotId, ownerUserId: update.user.id, active: true })
      .onConflictDoUpdate({ target: bots.botId, set: { username, firstName, ownerUserId: update.user.id, managerBotId, active: true } })
      .returning({ transport: bots.transport });
    await vault.store({ id: botId, name }, token);
    this.forget(botId);
    this.deps.log?.info('telegram.bots.adopted', { managerBotId, botId, ownerUserId: update.user.id });
    const ref: BotRef = { id: botId, name, ...(username ? { username } : {}), kind: 'managed', transport: row?.transport === 'polling' ? 'polling' : 'webhook', tenantId };
    if (opts.duties !== 'skip') await this.deps.onAdded?.(ref);
    return ref;
  }

  /** Turns a database bot off: the webhook route answers 404 for it. */
  async deactivate(botId: number): Promise<void> {
    await this.requireDb('deactivate').update(bots).set({ active: false }).where(eq(bots.botId, botId));
    this.forget(botId);
  }
}
