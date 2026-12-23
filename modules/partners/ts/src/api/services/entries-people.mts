// The Users, Payments and payouts, Events and deliveries, and Requests groups of the partner API.
// A payout request is two steps: `prepare` quotes the request and gives a one-time code, and
// `confirm` spends the code and files the request for the quoted amount.
import { DB } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { and, eq } from 'drizzle-orm';
import { deliveriesOfEvents, deliverySchema, getDelivery, listDeliveries, resendDelivery } from '../../http/deliveries.mts';
import { factSchema, factView, listEvents } from '../../http/events.mts';
import { listPayments } from '../../http/payments.mts';
import { withdrawPartnerRequest } from '../../http/requests.mts';
import { getSettlements, payoutLineSchema, quoteSettlement, requestSettlement } from '../../http/settlements.mts';
import { getUser, listUsers, partnerUserSchema } from '../../http/users.mts';
import { facts } from '../../schema.mts';
import { partnerError } from '../../services/errors.mts';
import { hiddenKinds } from '../../services/figure-marks.mts';
import { PARTNER_FACTS } from '../../services/registries-tokens.mts';
import { PARTNERS } from '../../tokens.mts';
import { PARTNER_API_CONFIRMATIONS } from '../tokens.mts';
import { CONFIRMATION_MS, type ConfirmationKey } from './confirmations.mts';
import { apiEntry, type EntryCall, fromTwin, type PartnerApiEntry } from './catalogue.mts';

const PAYOUT_PREPARE = 'payouts_request_prepare';
/** The characters of a wallet address that a quote shows: enough to know it, too few to copy it. */
const ADDRESS_END = 6;

const userTimeline = z.object({ user: partnerUserSchema, events: z.array(factSchema) });

/** The user and the facts of a user of the partner, as the Users drawer reads them. */
const userOf = (call: EntryCall, userId: string) => getUser.def.handle({ input: { userId }, ctx: call.ctx, scope: call.scope }) as Promise<z.infer<typeof userTimeline>>;

const users: PartnerApiEntry[] = [
  fromTwin(listUsers, { group: 'users', path: '/users', tool: 'users_list', leaf: 'users.read' }),
  fromTwin(getUser, { group: 'users', path: '/users/:userId', tool: 'users_get', leaf: 'users.read' }),
  apiEntry({
    group: 'users',
    method: 'GET',
    path: '/users/by-click/:clickId',
    tool: 'users_by_click',
    leaf: 'users.read',
    summary: 'The user of a click id that a tracker sent, with its facts',
    input: z.object({ clickId: z.string().trim().min(1).max(1024) }),
    output: userTimeline,
    async handle(call) {
      const page = await call.ctx.get(PARTNER_FACTS).page(call.scope.org.id, { window: { from: null, to: null }, clickId: call.input.clickId, page: 1, pageSize: 20 });
      const userId = page.rows.find((f) => f.userId !== null)?.userId;
      if (userId === undefined || userId === null) throw partnerError(404, 'partners.user.unknown', 'No user of this partner has that click id.');
      return userOf(call, userId);
    },
  }),
  apiEntry({
    group: 'users',
    method: 'GET',
    path: '/users/:userId/events',
    tool: 'users_events',
    leaf: 'users.read',
    summary: 'The facts of one user of the partner, the oldest first',
    input: z.object({ userId: z.uuid() }),
    output: z.object({ rows: z.array(factSchema) }),
    handle: async (call) => ({ rows: (await userOf(call, call.input.userId)).events }),
  }),
];

const events: PartnerApiEntry[] = [
  fromTwin(listEvents, { group: 'events', path: '/events', tool: 'events_list', leaf: 'events.read' }),
  apiEntry({
    group: 'events',
    method: 'GET',
    path: '/events/:id',
    tool: 'events_get',
    leaf: 'events.read',
    summary: 'One fact of the partner with its deliveries',
    input: z.object({ id: z.uuid() }),
    output: z.object({ event: factSchema, deliveries: z.array(deliverySchema) }),
    async handle(call) {
      const [row] = await call.ctx
        .get(DB)
        .select()
        .from(facts)
        .where(and(eq(facts.partnerId, call.scope.org.id), eq(facts.id, call.input.id)));
      if (row === undefined || (await hiddenKinds(call.ctx, call.scope)).has(row.kind)) throw partnerError(404, 'partners.event.unknown', `No event ${call.input.id}.`, { id: call.input.id });
      const names = await call.ctx.get(PARTNERS).people(call.scope.org.tenantId, row.userId === null ? [] : [row.userId]);
      const found = (await deliveriesOfEvents.def.handle({ input: { factIds: row.id }, ctx: call.ctx, scope: call.scope })) as { rows: Record<string, Array<z.infer<typeof deliverySchema>>> };
      return { event: factView(row, names), deliveries: found.rows[row.id] ?? [] };
    },
  }),
  fromTwin(listDeliveries, { group: 'events', path: '/deliveries', tool: 'deliveries_list', leaf: 'integrations.read' }),
  fromTwin(getDelivery, { group: 'events', path: '/deliveries/:id', tool: 'deliveries_get', leaf: 'integrations.read' }),
  fromTwin(resendDelivery, { group: 'events', path: '/deliveries/:id/resend', tool: 'deliveries_resend', leaf: 'integrations.write' }),
];

const PAYOUT_REFUSALS = [
  { status: 409, code: 'partners.payout.no_wallet', description: 'No wallet is set for the partner; a manager sets it.' },
  { status: 409, code: 'partners.payout.open', description: 'A payout request of the partner is open already.' },
  { status: 409, code: 'partners.payout.minimum', description: 'The available balance is under the minimum request.' },
];

/** The confirmation key of a payout request: the partner and the person of the caller. A proxy tool of the operator has none. */
function payoutKey(call: EntryCall): ConfirmationKey {
  if (call.caller === null) throw partnerError(403, 'partners.twin.read_only', 'An operator cannot request a payout for a partner.');
  return { partner: call.caller.partner, personId: call.caller.personId, tool: PAYOUT_PREPARE };
}

const preparedSchema = z.object({
  amountMinor: z.number().int().describe('What the request asks for: the whole available balance, in minor units'),
  minimumMinor: z.number().int(),
  currency: z.string(),
  rail: z.string(),
  railLabel: z.string(),
  addressEnd: z.string().describe('The last 6 characters of the wallet address'),
  confirmation: z.string().describe(`The one-time code that payouts_request_confirm takes, for ${CONFIRMATION_MS / 60_000} minutes`),
  expiresAt: z.string(),
});

const payouts: PartnerApiEntry[] = [
  fromTwin(listPayments, { group: 'payments', path: '/payments', tool: 'payments_list', leaf: 'payments.read', feature: 'payments' }),
  fromTwin(getSettlements, { group: 'payments', path: '/payouts', tool: 'payouts_get', leaf: 'settlements.read' }),
  apiEntry({
    group: 'payments',
    method: 'POST',
    path: '/payouts/request/prepare',
    tool: PAYOUT_PREPARE,
    leaf: 'settlements.write',
    twoStep: 'prepare',
    partnerOnly: true,
    summary: 'What a payout request would be, and its one-time code',
    description: 'Files no request. Read the amount, the rail and the address end to the person; only after a yes, call payouts_request_confirm with the code.',
    output: preparedSchema,
    errors: PAYOUT_REFUSALS,
    async handle(call) {
      const quote = (await quoteSettlement.def.handle({ input: {}, ctx: call.ctx, scope: call.scope })) as Omit<z.infer<typeof preparedSchema>, 'addressEnd' | 'confirmation' | 'expiresAt'> & { address: string };
      const key = payoutKey(call);
      const issued = await call.ctx.get(PARTNER_API_CONFIRMATIONS).issue(key, { amountMinor: quote.amountMinor });
      const { address, ...shown } = quote;
      return { ...shown, addressEnd: address.slice(-ADDRESS_END), confirmation: issued.code, expiresAt: issued.expiresAt.toISOString() };
    },
  }),
  apiEntry({
    group: 'payments',
    method: 'POST',
    path: '/payouts/request/confirm',
    tool: 'payouts_request_confirm',
    leaf: 'settlements.write',
    twoStep: 'confirm',
    partnerOnly: true,
    confirm: true,
    summary: 'File the payout request that payouts_request_prepare quoted',
    description: 'The code works once, for the person it was given to and the amount it quoted. When the balance moved since, prepare again.',
    input: z.object({ confirmation: z.string().min(1).max(200) }),
    output: payoutLineSchema,
    errors: [
      { status: 409, code: 'partners.api.confirmation_invalid', description: 'The code is unknown, spent, older than 10 minutes, or of another person.' },
      { status: 409, code: 'partners.payout.balance_changed', description: 'The available balance changed since the code was given.' },
      ...PAYOUT_REFUSALS,
    ],
    async handle(call) {
      const key = payoutKey(call);
      const bound = await call.ctx.get(PARTNER_API_CONFIRMATIONS).spend(key, call.input.confirmation);
      if (bound === null) throw partnerError(409, 'partners.api.confirmation_invalid', 'The confirmation code is unknown, spent or expired. Prepare the request again.');
      return requestSettlement.def.handle({ input: { expectedMinor: bound.amountMinor as number }, ctx: call.ctx, scope: call.scope });
    },
  }),
];

/** The partner leaves of the request kinds of this module. The handler checks the leaf of the request itself. */
const REQUEST_LEAVES = ['settlements.write', 'links.write', 'broadcasts.write', 'landings.write'];

const requests: PartnerApiEntry[] = [
  fromTwin(withdrawPartnerRequest, { group: 'requests', path: '/requests/:id/withdraw', tool: 'requests_withdraw', leaf: REQUEST_LEAVES, partnerOnly: true }),
];

export const PEOPLE_ENTRIES: readonly PartnerApiEntry[] = [...users, ...payouts, ...events, ...requests];
