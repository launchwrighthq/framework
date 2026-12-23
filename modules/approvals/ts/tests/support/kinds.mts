// A test kind whose `apply` writes a row through the transaction, so a rollback is visible.
import { col, scopedQuery, table, tenantScope } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { definePermissions } from '@launchwrighthq/rbac';
import { defineApprovalKind } from '../../src/index.mts';

export const TENANT_A = '0190f0f0-0000-7000-8000-00000000000a';
export const TENANT_B = '0190f0f0-0000-7000-8000-00000000000b';

/** The rows that `apply` writes. */
export const effects = table('app', 'approval_effects', {
  id: col.id(),
  tenantId: col.tenantId(),
  note: col.text(),
});

export const broadcastPermissions = definePermissions('broadcasts', ['approve']);

/** Controls of the test kind. `failures` makes the next n applies throw after their write. */
export const control = { applies: 0, failures: 0 };

export const sendBroadcast = defineApprovalKind({
  kind: 'broadcasts.send',
  schema: z.object({ text: z.string().min(1) }),
  permission: 'broadcasts.approve',
  async apply(payload, ctx) {
    await scopedQuery(ctx.db, effects, tenantScope(ctx.tenantId)).insert({ note: payload.text });
    if (control.failures > 0) {
      control.failures -= 1;
      throw new Error('the broadcast service is down');
    }
    control.applies += 1;
  },
});

/** A kind whose approval stays open until the requester closes it, as a bot waits for its activation. */
export const openBot = defineApprovalKind({
  kind: 'bots.open',
  schema: z.object({ bot: z.string().min(1) }),
  permission: 'broadcasts.approve',
  subject: (p) => p.bot,
  keepOpen: true,
  async apply(payload, ctx) {
    await scopedQuery(ctx.db, effects, tenantScope(ctx.tenantId)).insert({ note: `approved ${payload.bot}` });
  },
  async reject(payload, ctx) {
    await scopedQuery(ctx.db, effects, tenantScope(ctx.tenantId)).insert({ note: `rejected ${payload.bot}` });
  },
});

/** A kind with a review detail and an input of the reviewer, as a payout takes its transaction hash. */
export const payOut = defineApprovalKind({
  kind: 'payouts.send',
  schema: z.object({ amount: z.number().int() }),
  permission: 'broadcasts.approve',
  input: z.object({ txHash: z.string().min(1) }),
  load: async (payload, ctx) => ({ amount: payload.amount, state: ctx.request.state }),
  async apply(payload, ctx) {
    const { txHash } = ctx.input as { txHash: string };
    await scopedQuery(ctx.db, effects, tenantScope(ctx.tenantId)).insert({ note: `paid ${payload.amount} in ${txHash}` });
  },
});
