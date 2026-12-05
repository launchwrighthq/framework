// `withAudit`: an audit row for each successful call of a handler (`audit: true`).
import type { Token } from '@launchwrighthq/kernel';
import { AUDIT } from '../tokens.mts';
import type { Actor, AuditLog } from './types.mts';

/** What `withAudit` needs from the handler context: the actor and the container. */
export interface AuditContext {
  actor: Actor;
  get<T>(token: Token<T>): T;
  /** The client address of the request. It goes to the `ip` column. */
  ip?: string | undefined;
}

export interface WithAuditOptions<I, R, C extends AuditContext> {
  /** A dotted verb, for example `notes.publish`. */
  action: string;
  entity: string;
  /** The id of the changed entity. It gets the result, so a create can give the new id. */
  entityIdFrom: (input: I, result: R) => string;
  /** Loads the state before the call. When absent, `before` is null (a create). */
  before?: (input: I, ctx: C) => unknown;
  /** The state after the call. When absent, the result of the handler. */
  after?: (result: R, input: I, ctx: C) => unknown;
  meta?: (input: I, result: R, ctx: C) => Record<string, unknown> | undefined;
  /** The reason the actor gave, for the `reason` column. */
  reason?: (input: I, result: R, ctx: C) => string | undefined;
  /** The log to write to. When absent, `ctx.get(AUDIT)`. */
  log?: AuditLog;
}

/**
 * Wraps a handler `(input, ctx) => Promise<result>`. It loads `before`, runs the handler, then
 * records one row with the actor and tenant of `ctx.actor`. A handler that throws records
 * nothing. A failed audit write throws, so the caller sees it.
 */
export function withAudit<I, R, C extends AuditContext>(
  handler: (input: I, ctx: C) => Promise<R>,
  opts: WithAuditOptions<I, R, C>,
): (input: I, ctx: C) => Promise<R> {
  return async (input, ctx) => {
    const before = opts.before ? await opts.before(input, ctx) : null;
    const result = await handler(input, ctx);
    const after = opts.after ? await opts.after(result, input, ctx) : result;
    const meta = opts.meta?.(input, result, ctx);
    const reason = opts.reason?.(input, result, ctx);
    const log = opts.log ?? ctx.get(AUDIT);
    await log.record({
      actor: ctx.actor,
      action: opts.action,
      entity: opts.entity,
      entityId: opts.entityIdFrom(input, result),
      before,
      after,
      tenantId: ctx.actor.tenantId,
      ...(meta === undefined ? {} : { meta }),
      ...(reason === undefined ? {} : { reason }),
      ...(ctx.ip === undefined ? {} : { ip: ctx.ip }),
    });
    return result;
  };
}
