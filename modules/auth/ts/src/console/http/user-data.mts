// The user data actions of the console: export the data of one user, and erase it.
import { endpoint } from '@launchwrighthq/api';
import { z } from '@launchwrighthq/kernel';
import { USER_DATA_SERVICE } from '../../tokens.mts';
import { audit, userOf } from './accounts.mts';

/** Every row of the user in every module, without credential columns, and the data of each hook. */
export const exportUserData = endpoint({
  summary: 'Export the data of one user',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: z.object({ userId: z.string(), tenantId: z.string(), exportedAt: z.string(), tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))), modules: z.record(z.string(), z.unknown()) }),
  permission: 'users.read',
  async handle({ input, ctx }) {
    await userOf(ctx, input.id);
    return ctx.get(USER_DATA_SERVICE).exportUser(input.id);
  },
});

/** Wipes the personal data of the user in every module, soft-deletes the user rows, and writes the audit row `auth.users.erase`. */
export const eraseUserData = endpoint({
  summary: 'Erase the data of one user',
  tags: ['console'],
  input: z.object({ id: z.string().uuid(), reason: z.string().trim().min(1).max(500).optional() }),
  output: z.object({ userId: z.string(), tables: z.record(z.string(), z.number().int()), hooks: z.array(z.string()) }),
  permission: 'users.erase',
  async handle({ input, ctx }) {
    await userOf(ctx, input.id);
    const report = await ctx.get(USER_DATA_SERVICE).eraseUser(input.id);
    await audit(ctx, { action: 'auth.users.erase', entity: 'user', entityId: input.id, after: { tables: report.tables, hooks: report.hooks }, reason: input.reason });
    return report;
  },
});
