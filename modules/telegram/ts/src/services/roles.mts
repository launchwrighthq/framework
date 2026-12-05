// Bot roles held in the database: `DbRoleProvider` reads the rows of
// `telegram_roles` on every update, with no cache, so a revoke holds on the next update and two
// replicas agree. The config roles (`telegram.access.roles`) stay as a seed that no command can
// revoke. The `telegram-roles` feature gives `/grant`, `/revoke` and `/roles` to the admin role.
import { type Db, DEFAULT_TENANT_ID, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type EventBus, LaunchwrightError } from '@launchwrighthq/kernel';
import { and, asc, eq } from 'drizzle-orm';
import type { ActorGrants, PrivilegedUser, RoleProvider } from '../engine/services/access.mts';
import type { TgContext } from '../engine/services/context.mts';
import { defineFeature, type FeatureDef } from '../engine/services/feature.mts';
import { botRoleGranted, botRoleRevoked } from '../events.mts';
import { roles } from '../schema.mts';
import type { BotUserStore } from './users.mts';

/** A role name: lower case, a letter first. */
const ROLE = /^[a-z][a-z0-9_-]{0,31}$/;

export interface DbRolesInput {
  /** The roles of every user. */
  defaultRoles: string[];
  /** Config roles: role name to user ids. They hold on every bot and no command revokes them. */
  roles: Record<string, number[]>;
  /** Role name to permissions. */
  permissions: Record<string, string[]>;
}

/** The tenant of a bot: the runtime's bot directory. */
export type TenantOf = (botId: number) => Promise<string | undefined>;

export class DbRoleProvider implements RoleProvider {
  constructor(
    private readonly db: () => Db,
    private readonly cfg: DbRolesInput,
    private readonly tenantOf: TenantOf,
    /** The bus that gets the events of `events.mts` after each change. */
    private readonly events: () => Pick<EventBus, 'emit'> | undefined = () => undefined,
  ) {}

  async resolve(botId: number, userId: number | undefined): Promise<ActorGrants> {
    const out = [...this.cfg.defaultRoles];
    if (userId !== undefined) {
      for (const [role, ids] of Object.entries(this.cfg.roles)) if (ids.includes(userId) && !out.includes(role)) out.push(role);
      const tenantId = (await this.tenantOf(botId)) ?? DEFAULT_TENANT_ID;
      const rows = await this.db()
        .select({ role: roles.role })
        .from(roles)
        .where(and(eq(roles.tenantId, tenantId), eq(roles.tgUserId, userId)));
      for (const r of rows) if (!out.includes(r.role)) out.push(r.role);
    }
    const permissions = [...new Set(out.flatMap((r) => this.cfg.permissions[r] ?? []))];
    return { roles: out, permissions };
  }

  async privileged(botId: number): Promise<PrivilegedUser[]> {
    const tenantId = (await this.tenantOf(botId)) ?? DEFAULT_TENANT_ID;
    const rows = await this.db().select({ tgUserId: roles.tgUserId }).from(roles).where(eq(roles.tenantId, tenantId));
    const ids = new Set([...Object.values(this.cfg.roles).flat(), ...rows.map((r) => r.tgUserId)]);
    return [...ids].sort((a, b) => a - b).map((userId) => ({ userId }));
  }

  /** Gives `role` to a Telegram user in a tenant. A second grant changes nothing. */
  async grant(tenantId: string, tgUserId: number, role: string, grantedBy: number | null, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).grant(tenantId, tgUserId, role, grantedBy);
    checkRole(role);
    const added = await this.db().insert(roles).values({ tenantId, tgUserId, role, grantedBy }).onConflictDoNothing().returning({ id: roles.id });
    if (added.length > 0) await this.events()?.emit(botRoleGranted, { tenantId, tgUserId, role, grantedBy }, { tx: this.db() });
    return added.length > 0;
  }

  /** Takes `role` from a Telegram user. A config role stays. False when the user did not hold the row. */
  async revoke(tenantId: string, tgUserId: number, role: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).revoke(tenantId, tgUserId, role);
    checkRole(role);
    const gone = await this.db()
      .delete(roles)
      .where(and(eq(roles.tenantId, tenantId), eq(roles.tgUserId, tgUserId), eq(roles.role, role)))
      .returning({ id: roles.id });
    if (gone.length > 0) await this.events()?.emit(botRoleRevoked, { tenantId, tgUserId, role }, { tx: this.db() });
    return gone.length > 0;
  }

  /** The rows of a tenant, by user then role. */
  async list(tenantId: string): Promise<Array<{ tgUserId: number; role: string }>> {
    return this.db().select({ tgUserId: roles.tgUserId, role: roles.role }).from(roles).where(eq(roles.tenantId, tenantId)).orderBy(asc(roles.tgUserId), asc(roles.role));
  }

  /** True when the config seed gives `role` to the user, so no command can take it. */
  seeded(tgUserId: number, role: string): boolean {
    return (this.cfg.roles[role] ?? []).includes(tgUserId);
  }
}

function checkRole(role: string): void {
  if (!ROLE.test(role)) throw new LaunchwrightError('telegram.roles.invalid', `"${role}" is not a role name (lower case, a letter first).`, { context: { role } });
}

export interface RolesFeatureOptions {
  provider: () => DbRoleProvider;
  users: () => BotUserStore;
  /** The role that may run `/grant`, `/revoke` and `/roles`. */
  adminRole: string;
  /** The roles that `/grant` may give. */
  grantable: readonly string[];
  /** Runs after a grant or a revoke, for example a menu sync of the bot. */
  onChange?: (ctx: TgContext) => Promise<void>;
}

/**
 * `/grant <user id | @username> <role>`, `/revoke <user id | @username> <role>` and `/roles`. A
 * username names a user who wrote to the bot (the bot users table). The answers are plain text in
 * English: a project that wants other words writes its own commands on `DbRoleProvider`.
 */
export function rolesFeature(opts: RolesFeatureOptions): FeatureDef {
  const target = async (ctx: TgContext, raw: string | undefined): Promise<number | undefined> => {
    if (!raw) return undefined;
    if (/^[1-9][0-9]{0,15}$/.test(raw)) return Number(raw);
    return (await opts.users().byUsername(ctx.bot.id, raw))?.tgUserId;
  };
  const change = (kind: 'grant' | 'revoke') => async (ctx: TgContext) => {
    const [who, role] = (ctx.command?.args ?? '').trim().split(/\s+/);
    if (!who || !role) {
      await ctx.reply(`Usage: /${kind} <user id or @username> <role>`);
      return;
    }
    if (!opts.grantable.includes(role)) {
      await ctx.reply(`The role "${role}" cannot be given here. Roles: ${opts.grantable.join(', ') || 'none'}.`);
      return;
    }
    const userId = await target(ctx, who);
    if (userId === undefined) {
      await ctx.reply(`No user ${who} has written to this bot.`);
      return;
    }
    const tenantId = ctx.bot.tenantId ?? DEFAULT_TENANT_ID;
    const provider = opts.provider();
    if (kind === 'revoke' && provider.seeded(userId, role)) {
      await ctx.reply(`User ${userId} holds ${role} from config. Change config to take it.`);
      return;
    }
    const changed = kind === 'grant' ? await provider.grant(tenantId, userId, role, ctx.from?.id ?? null) : await provider.revoke(tenantId, userId, role);
    ctx.log?.info(`telegram.roles.${kind}`, { botId: ctx.bot.id, tgUserId: userId, role, by: ctx.from?.id, changed });
    await ctx.reply(changed ? `${kind === 'grant' ? 'Granted' : 'Revoked'} ${role} for ${userId}.` : `No change: ${userId} ${kind === 'grant' ? 'already holds' : 'does not hold'} ${role}.`);
    if (changed) await opts.onChange?.(ctx);
  };
  return defineFeature({
    name: 'telegram-roles',
    access: { roles: [opts.adminRole], chats: ['private'] },
    commands: {
      grant: change('grant'),
      revoke: change('revoke'),
      async roles(ctx) {
        const rows = await opts.provider().list(ctx.bot.tenantId ?? DEFAULT_TENANT_ID);
        await ctx.reply(rows.length === 0 ? 'No granted roles.' : rows.map((r) => `${r.tgUserId} ${r.role}`).join('\n'));
      },
    },
  });
}
