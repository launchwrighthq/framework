// One access policy for the gate, the command menu and /help: each asks `allows(actor, rule)`, so
// a command that a user cannot run is never in the user's menu or help.
import type { ChatType } from './types.mts';

/** Who sends an update, as the access policy sees it. */
export interface TgActor {
  botId: number;
  userId?: number;
  chatId?: number;
  chatType?: ChatType;
  locale: string;
  roles: readonly string[];
  permissions: ReadonlySet<string>;
}

/**
 * A rule. A string is a role name, an array is any of the roles. An object holds conditions that
 * must all pass: `roles` (any of them), `permission`, `chats` (the chat types), `test`.
 */
export type AccessRule =
  | string
  | readonly string[]
  | {
      roles?: readonly string[];
      permission?: string;
      chats?: readonly ChatType[];
      test?: (actor: TgActor) => boolean | Promise<boolean>;
    };

export interface AccessPolicy {
  /** True when the actor passes the rule. No rule: true. */
  allows(actor: TgActor, rule: AccessRule | undefined): Promise<boolean>;
}

export class DefaultAccessPolicy implements AccessPolicy {
  async allows(actor: TgActor, rule: AccessRule | undefined): Promise<boolean> {
    if (rule === undefined) return true;
    if (typeof rule === 'string') return actor.roles.includes(rule);
    if (Array.isArray(rule)) return rule.some((r) => actor.roles.includes(r as string));
    const r = rule as Exclude<AccessRule, string | readonly string[]>;
    if (r.roles && !r.roles.some((role) => actor.roles.includes(role))) return false;
    if (r.permission !== undefined && !actor.permissions.has(r.permission)) return false;
    if (r.chats && (actor.chatType === undefined || !r.chats.includes(actor.chatType))) return false;
    if (r.test && !(await r.test(actor))) return false;
    return true;
  }
}

/** The roles and permissions of one user of one bot. */
export interface ActorGrants {
  roles: string[];
  permissions?: string[];
}

/** A user with more than the default roles. The menu sync gives each one a chat scope. */
export interface PrivilegedUser {
  userId: number;
  /** The menu language of the user. Default: the default locale. */
  locale?: string;
}

/** Where roles come from. Bind your own in `TELEGRAM_ROLES` (for example, from the `rbac` module). */
export interface RoleProvider {
  resolve(botId: number, userId: number | undefined): Promise<ActorGrants>;
  /** The users whose roles differ from the default, per bot. */
  privileged(botId: number): Promise<PrivilegedUser[]>;
}

export interface ConfigRolesInput {
  /** The roles of every user. Default `['user']`. */
  defaultRoles: string[];
  /** Role name to user ids, for example `{ admin: [1001] }`. */
  roles: Record<string, number[]>;
  /** Role name to permissions, for example `{ admin: ['telegram.bots.write'] }`. */
  permissions: Record<string, string[]>;
}

/**
 * Roles from config `telegram.access`. The roles of `roles` hold on the bots of `botIds` only (the
 * config bots); every other bot (a `db` or `managed` bot) gives its users the default roles.
 */
export class ConfigRoleProvider implements RoleProvider {
  private readonly botIds: ReadonlySet<number>;

  constructor(
    private readonly cfg: ConfigRolesInput,
    botIds: readonly number[],
  ) {
    this.botIds = new Set(botIds);
  }

  async resolve(botId: number, userId: number | undefined): Promise<ActorGrants> {
    const roles = [...this.cfg.defaultRoles];
    if (userId !== undefined && this.botIds.has(botId)) {
      for (const [role, ids] of Object.entries(this.cfg.roles)) if (ids.includes(userId) && !roles.includes(role)) roles.push(role);
    }
    const permissions = [...new Set(roles.flatMap((r) => this.cfg.permissions[r] ?? []))];
    return { roles, permissions };
  }

  async privileged(botId: number): Promise<PrivilegedUser[]> {
    if (!this.botIds.has(botId)) return [];
    const ids = new Set(Object.values(this.cfg.roles).flat());
    return [...ids].sort((a, b) => a - b).map((userId) => ({ userId }));
  }
}
