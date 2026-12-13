// The operator's ways into a partner console: a 4 h sign-in link for the owner, and a 60 s Log in
// as link that opens the console as the owner. Both need `partners.login_as`, and the service
// audits each one.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { z } from '@launchwrighthq/kernel';
import { PARTNER_SIGN_IN, PARTNERS } from '../../tokens.mts';

export const signInLinkSchema = z.object({
  /** The address of the link, or null when config `partners.host` is not set. */
  url: z.string().nullable(),
  expiresAt: z.string(),
});
export type SignInLinkView = z.infer<typeof signInLinkSchema>;

const input = z.object({ slug: z.string().min(1).max(64) });

export const mintSignInLink = endpoint({
  summary: 'Mint a 4 h sign-in link for the owner of a partner',
  tags: ['console'],
  input,
  output: signInLinkSchema,
  permission: 'partners.login_as',
  async handle({ input: { slug }, ctx }) {
    const actor = rbacActor(ctx);
    const link = await ctx.get(PARTNER_SIGN_IN).operatorLink(await ctx.get(PARTNERS).require(actor.tenantId, slug), actor);
    return { url: link.url, expiresAt: link.expiresAt.toISOString() };
  },
});

export const mintLoginAs = endpoint({
  summary: 'Mint a 60 s Log in as link for a partner',
  tags: ['console'],
  input,
  output: signInLinkSchema,
  permission: 'partners.login_as',
  async handle({ input: { slug }, ctx }) {
    const actor = rbacActor(ctx);
    const link = await ctx.get(PARTNER_SIGN_IN).loginAs(await ctx.get(PARTNERS).require(actor.tenantId, slug), actor);
    return { url: link.url, expiresAt: link.expiresAt.toISOString() };
  },
});
