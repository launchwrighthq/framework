// The operator endpoints of the money of a partner: the wallet of the Payouts card, and the mount
// of every operator money endpoint for the console extension of `partners`.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import type { ApiBuilder } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { PARTNER_TERMS } from '../services/payouts-setup.mts';
import { approveRequest, getRequest, listRequests, rejectRequest } from './requests.mts';
import { getTerms, partnerOf, putFactKinds, putTerms, termsCard, termsCardSchema } from './terms.mts';

export const putWallet = endpoint({
  summary: 'Set or clear the payout wallet of a partner',
  tags: ['console'],
  input: z.object({
    slug: z.string().min(1).max(64),
    /** Both null clear the wallet. */
    rail: z.string().min(1).max(64).nullable(),
    address: z.string().trim().max(200).nullable(),
    reason: z.string().trim().max(500).optional(),
  }),
  output: termsCardSchema,
  permission: 'partners.settlement',
  async handle({ input, ctx }) {
    await ctx.get(PARTNER_TERMS).set(await partnerOf(ctx, input.slug), { rail: input.rail, address: input.address }, rbacActor(ctx), input.reason ? { reason: input.reason } : {});
    return termsCard(ctx, input.slug);
  },
});

/**
 * Mounts the operator money endpoints under `/v1/console`. `partnersConsole` calls it:
 * - `GET /partners/:slug/terms` (`partners.read`), `PUT /partners/:slug/terms` and
 *   `PUT /partners/:slug/fact-kinds` (`partners.write`), and `PUT /partners/:slug/wallet`
 *   (`partners.settlement`);
 * - `GET /partner-requests` and `GET /partner-requests/:id` (`approvals.read`),
 *   `POST /partner-requests/:id/approve` and `/reject` (`approvals.review` and the leaf of the kind).
 */
export function moneyConsoleEndpoints(a: ApiBuilder): void {
  a.get('/partners/:slug/terms', getTerms, { id: 'console.partners.terms.get' });
  a.put('/partners/:slug/terms', putTerms, { id: 'console.partners.terms.put' });
  a.put('/partners/:slug/fact-kinds', putFactKinds, { id: 'console.partners.fact-kinds.put' });
  a.put('/partners/:slug/wallet', putWallet, { id: 'console.partners.wallet.put' });
  a.get('/partner-requests', listRequests, { id: 'console.partners.requests.list' });
  a.get('/partner-requests/:id', getRequest, { id: 'console.partners.requests.get' });
  a.post('/partner-requests/:id/approve', approveRequest, { id: 'console.partners.requests.approve' });
  a.post('/partner-requests/:id/reject', rejectRequest, { id: 'console.partners.requests.reject' });
}
