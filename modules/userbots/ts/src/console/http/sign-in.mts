// The sign-in steps of the console. `idempotency` is off: its store would keep a hash of the code
// and of the password.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import type { RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import type { SignInStep } from '../../services/sign-in.mts';
import { USERBOT_ACCOUNTS, USERBOT_SIGN_IN } from '../../tokens.mts';
import { companyGate } from '../services/gate.mts';
import { refused } from '../services/refusals.mts';
import { accountSchema, accountView } from './accounts.mts';

/** What the dialog shows next. The name `passwordHint` keeps the hint out of the audit row. */
export const signInSchema = z.discriminatedUnion('next', [
  z.object({ next: z.literal('code'), loginId: z.string(), phoneHint: z.string(), expiresAt: z.string() }),
  z.object({ next: z.literal('password'), loginId: z.string(), passwordHint: z.string().nullable(), expiresAt: z.string() }),
  z.object({ next: z.literal('done'), loginId: z.string(), account: accountSchema }),
]);
export type SignInView = z.infer<typeof signInSchema>;

async function stepView(ctx: RequestContext, step: SignInStep): Promise<SignInView> {
  if (step.next === 'done') return { next: 'done', loginId: step.loginId, account: accountView(await ctx.get(USERBOT_ACCOUNTS).get(step.accountId)) };
  const expiresAt = step.expiresAt.toISOString();
  if (step.next === 'code') return { next: 'code', loginId: step.loginId, phoneHint: step.phoneHint, expiresAt };
  return { next: 'password', loginId: step.loginId, passwordHint: step.hint, expiresAt };
}

const audit = (step: string) => ({ action: `userbots.sign-in.${step}`, entity: 'userbots.login', entityId: (_input: unknown, result: SignInView) => result.loginId });

const startInput = z
  .object({ label: z.string().trim().min(1).max(64).optional(), phone: z.string().trim().min(1).max(32).optional(), accountId: z.uuid().optional() })
  .refine((v) => (v.accountId === undefined ? v.label !== undefined && v.phone !== undefined : v.label === undefined && v.phone === undefined), 'Give a label and a phone, or an accountId');

/** Telegram sends a code. `accountId` signs a known account in again with its stored phone number. */
export const startSignIn = endpoint({
  summary: 'Start the sign-in of a Telegram account',
  tags: ['console'],
  input: startInput,
  output: signInSchema,
  permission: 'userbots.write',
  gate: companyGate('userbots.write'),
  rateLimit: '5/10m',
  idempotency: false,
  audit: audit('start'),
  handle: ({ input: { label = '', phone = '', accountId }, ctx }) =>
    refused(async () => stepView(ctx, await ctx.get(USERBOT_SIGN_IN).start(accountId === undefined ? { label, phone } : { accountId }, rbacActor(ctx).userId))),
});

export const sendCode = endpoint({
  summary: 'Give the code of a Telegram sign-in',
  tags: ['console'],
  input: z.object({ id: z.uuid(), code: z.string().trim().min(1).max(16) }),
  output: signInSchema,
  permission: 'userbots.write',
  gate: companyGate('userbots.write'),
  idempotency: false,
  audit: audit('code'),
  handle: ({ input, ctx }) => refused(async () => stepView(ctx, await ctx.get(USERBOT_SIGN_IN).code(input.id, input.code))),
});

export const sendPassword = endpoint({
  summary: 'Give the password of a Telegram sign-in',
  tags: ['console'],
  input: z.object({ id: z.uuid(), password: z.string().min(1).max(256) }),
  output: signInSchema,
  permission: 'userbots.write',
  gate: companyGate('userbots.write'),
  idempotency: false,
  audit: audit('password'),
  handle: ({ input, ctx }) => refused(async () => stepView(ctx, await ctx.get(USERBOT_SIGN_IN).password(input.id, input.password))),
});
