// The accounts of the console: the list with its figures, the limits, enable, disable, a test and
// the removal.
import { endpoint } from '@launchwrighthq/api';
import { pageInput, pageWindow } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { CONFIG, z } from '@launchwrighthq/kernel';
import { GAP_MAX, type UserbotsConfig } from '../../config.mts';
import type { UserbotAccount } from '../../services/accounts.mts';
import { USERBOT_ACCOUNTS } from '../../tokens.mts';
import { companyGate } from '../services/gate.mts';
import { refused } from '../services/refusals.mts';

const count = z.number().int();
const time = z.string().nullable();
const quota = z.object({ used: count, limit: count, left: count });
const sum = z.object({ left: count, limit: count });

export const accountSchema = z.object({
  id: z.string(),
  label: z.string(),
  username: z.string().nullable(),
  tgUserId: z.string(),
  /** The calling code and the last two digits. */
  phoneHint: z.string(),
  country: z.string().nullable(),
  /** `resting` waits for `restUntil` after a flood wait of Telegram. */
  state: z.enum(['active', 'resting', 'signed_out', 'banned', 'disabled']),
  restUntil: time,
  /** The Telegram app, such as `app0`. */
  app: z.string(),
  /** False when the keys of the app are gone. The account does not connect then. */
  appConfigured: z.boolean(),
  /** A call holds the account now. */
  busy: z.boolean(),
  lookups: quota,
  calls: quota,
  /** The first 24 hours of the account, with a part of its limits. */
  firstDay: z.boolean(),
  /** The own limits. Null takes the value of `defaults`. */
  limits: z.object({ lookupsPerDay: count.nullable(), callsPerDay: count.nullable(), gapSeconds: count.nullable() }),
  lastOkAt: time,
  /** The error name of Telegram, or `no_answer`, `no_exit`, `session_unreadable` or `app_missing`. */
  lastError: z.string().nullable(),
  lastErrorAt: time,
  createdAt: z.string(),
});
export type AccountView = z.infer<typeof accountSchema>;

export const listSchema = z.object({
  rows: z.array(accountSchema),
  total: count,
  figures: z.object({ total: count, ready: count, lookups: sum, calls: sum, attention: count }),
  /** The env keys to set before an account can sign in. Empty when a Telegram app is configured. */
  missingEnv: z.array(z.string()),
  /** The limits of an account with no limit of its own. */
  defaults: z.object({ lookupsPerDay: count, callsPerDay: count, gapSeconds: count }),
});
export type ListView = z.infer<typeof listSchema>;

const iso = (at: Date | null): string | null => at?.toISOString() ?? null;

export function accountView({ day, restUntil, lastOkAt, lastErrorAt, createdAt, ...account }: UserbotAccount): AccountView {
  return {
    ...account,
    lookups: day.lookup,
    calls: day.call,
    restUntil: iso(restUntil),
    lastOkAt: iso(lastOkAt),
    lastErrorAt: iso(lastErrorAt),
    createdAt: createdAt.toISOString(),
  };
}

const idInput = z.object({ id: z.uuid() });
const before = ({ id }: { id: string }, ctx: RequestContext): Promise<AccountView> => refused(async () => accountView(await ctx.get(USERBOT_ACCOUNTS).get(id)));
const audit = (action: string) => ({ action: `userbots.${action}`, entity: 'userbots.account', entityId: ({ id }: { id: string }) => id, before });

export const listAccounts = endpoint({
  summary: 'List the Telegram accounts with their figures of today',
  tags: ['console'],
  input: pageInput(),
  output: listSchema,
  permission: 'userbots.read',
  gate: companyGate('userbots.read'),
  async handle({ input, ctx }) {
    const accounts = ctx.get(USERBOT_ACCOUNTS);
    const all = await accounts.list();
    const { limit, offset } = pageWindow(input);
    const { lookupsPerDay, callsPerDay, gapSeconds } = ctx.get(CONFIG).section<UserbotsConfig>('userbots');
    return {
      rows: all.slice(offset, offset + limit).map(accountView),
      total: all.length,
      figures: accounts.figures(all),
      missingEnv: accounts.apps.length === 0 ? ['TELEGRAM_APP0_ID', 'TELEGRAM_APP0_HASH'] : [],
      defaults: { lookupsPerDay, callsPerDay, gapSeconds },
    };
  },
});

const perDay = z.number().int().min(0).max(100_000).nullable().optional();

/** An absent field keeps its value, and null goes back to the default. */
export const setLimits = endpoint({
  summary: 'Set the own limits of a Telegram account',
  tags: ['console'],
  input: idInput.extend({ lookupsPerDay: perDay, callsPerDay: perDay, gapSeconds: z.number().int().min(0).max(GAP_MAX).nullable().optional() }),
  output: accountSchema,
  permission: 'userbots.write',
  gate: companyGate('userbots.write'),
  audit: audit('limits'),
  handle({ input: { id, lookupsPerDay, callsPerDay, gapSeconds }, ctx }) {
    const limits = {
      ...(lookupsPerDay === undefined ? {} : { lookupsPerDay }),
      ...(callsPerDay === undefined ? {} : { callsPerDay }),
      ...(gapSeconds === undefined ? {} : { gapSeconds }),
    };
    return refused(async () => accountView(await ctx.get(USERBOT_ACCOUNTS).setLimits(id, limits)));
  },
});

export const enableAccount = endpoint({
  summary: 'Let a disabled Telegram account take calls again',
  tags: ['console'],
  input: idInput,
  output: accountSchema,
  permission: 'userbots.write',
  gate: companyGate('userbots.write'),
  audit: audit('enable'),
  handle: ({ input, ctx }) => refused(async () => accountView(await ctx.get(USERBOT_ACCOUNTS).enable(input.id))),
});

export const disableAccount = endpoint({
  summary: 'Keep a Telegram account out of the pool',
  tags: ['console'],
  input: idInput,
  output: accountSchema,
  permission: 'userbots.write',
  gate: companyGate('userbots.write'),
  audit: audit('disable'),
  handle: ({ input, ctx }) => refused(async () => accountView(await ctx.get(USERBOT_ACCOUNTS).disable(input.id))),
});

/** Connects the account and reads itself. It counts as one call and can take 30 s. */
export const testAccount = endpoint({
  summary: 'Connect a Telegram account and read itself',
  tags: ['console'],
  input: idInput,
  output: z.object({ me: z.object({ id: z.string(), username: z.string().nullable(), firstName: z.string().nullable() }), account: accountSchema }),
  permission: 'userbots.write',
  gate: companyGate('userbots.write'),
  audit: audit('test'),
  handle: ({ input, ctx }) =>
    refused(async () => {
      const { me, account } = await ctx.get(USERBOT_ACCOUNTS).test(input.id);
      return { me, account: accountView(account) };
    }),
});

/**
 * Signs the account out of Telegram and deletes it. `userbots.sign_out.unconfirmed` keeps it.
 * `force` deletes the row alone, and the session stays alive in Telegram.
 */
export const removeAccount = endpoint({
  summary: 'Sign a Telegram account out and delete it',
  tags: ['console'],
  input: idInput.extend({ force: z.boolean().default(false) }),
  output: z.object({ removed: z.literal(true), signedOut: z.boolean() }),
  permission: 'userbots.write',
  gate: companyGate('userbots.write'),
  audit: audit('remove'),
  handle: ({ input, ctx }) =>
    refused(async () => {
      const { signedOut } = await ctx.get(USERBOT_ACCOUNTS).remove(input.id, { force: input.force });
      return { removed: true as const, signedOut };
    }),
});
