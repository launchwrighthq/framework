// The console endpoints of the mail outbox: the list of rows and "send again".
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { DEFAULT_TENANT_ID, pageInput } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import type { OutboxRow, OutboxScope } from '../../services/outbox.mts';
import { MAIL } from '../../tokens.mts';

const STATES = ['pending', 'sent', 'failed'] as const;

/** An outbox row without its payload: the payload can hold personal data and one-time tokens. */
export const outboxRowSchema = z.object({
  id: z.string(),
  kind: z.string(),
  recipient: z.string(),
  state: z.enum(STATES),
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  driver: z.string().nullable(),
  messageId: z.string().nullable(),
  availableAt: z.string(),
  sentAt: z.string().nullable(),
  createdAt: z.string(),
});
export type OutboxRowView = z.infer<typeof outboxRowSchema>;

function view(r: OutboxRow): OutboxRowView {
  return {
    id: r.id,
    kind: r.kind,
    recipient: r.recipient,
    state: r.state as OutboxRowView['state'],
    attempts: r.attempts,
    lastError: r.lastError,
    driver: r.driver,
    messageId: r.messageId,
    availableAt: r.availableAt.toISOString(),
    sentAt: r.sentAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

/** The rows of the actor's tenant. In the default tenant (a single-tenant project) also the rows without a tenant. */
function scopeOf(ctx: RequestContext): OutboxScope {
  const tenantId = rbacActor(ctx).tenantId;
  return { tenantId, system: tenantId === DEFAULT_TENANT_ID };
}

export const listOutbox = endpoint({
  summary: 'List the mail outbox rows of this tenant, newest first',
  tags: ['console'],
  input: z.object({
    state: z.enum(STATES).optional(),
    kind: z.string().max(200).optional(),
    ...pageInput().shape,
  }),
  output: z.object({ rows: z.array(outboxRowSchema), total: z.number().int() }),
  permission: 'mail.read',
  async handle({ input, ctx }) {
    const { rows, total } = await ctx.get(MAIL).outbox.list({
      scope: scopeOf(ctx),
      page: input.page,
      pageSize: input.pageSize,
      ...(input.state ? { state: input.state } : {}),
      ...(input.kind ? { kind: input.kind } : {}),
    });
    return { rows: rows.map(view), total };
  },
});

/** Puts a row back to `pending`: the `mail.outbox` job sends it again on its next run. */
export const resendOutbox = endpoint({
  summary: 'Send one mail outbox row again',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: outboxRowSchema,
  permission: 'mail.send',
  audit: { action: 'mail.outbox.resend', entity: 'mail.outbox' },
  async handle({ input, ctx }) {
    const row = await ctx.get(MAIL).outbox.resend(input.id, { scope: scopeOf(ctx) });
    if (row === undefined) throw new HttpError(404, 'mail.outbox.not-found', `No mail outbox row ${input.id} in this tenant`);
    return view(row);
  },
});
