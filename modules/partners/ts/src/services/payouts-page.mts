// The data of the Settlements page and of the Payouts widget: the terms, the balances, the earned
// and withdrawn sums, the wallet, the requests and the earnings table. Every figure comes from the
// ledger and the payouts.
import type { Db } from '@launchwrighthq/db';
import type { PartnerRow, PayoutRow } from '../schema.mts';
import type { Window } from './facts-range.mts';
import { type Balance, balanceOf, type EarningGroup, earnedOf, earningsOf, type EarningsRow, type ShareBases, shareBasesOf, withdrawnOf } from './ledger-read.mts';
import { waitingOf } from './ledger-waiting.mts';
import { type PayoutService, payoutsVisible } from './payouts.mts';
import type { RailRegistry } from './rails.mts';
import type { PartnerTerms, TermsService } from './terms.mts';

export interface PayoutLine {
  id: string;
  requestId: string | null;
  amountMinor: number;
  currency: string;
  rail: string;
  railLabel: string;
  address: string;
  state: string;
  requestedAt: Date;
  decidedAt: Date | null;
  txHash: string | null;
  /** The explorer page of the transaction, or null. */
  explorerUrl: string | null;
  note: string | null;
  reason: string | null;
}

export interface SettlementsPage {
  /** False when the partner has nothing to see: the model is off, no money is held, no payment waits and no request is open. */
  visible: boolean;
  /** True while a model is on. */
  enabled: boolean;
  terms: Omit<PartnerTerms, 'rail' | 'address'>;
  balance: Balance & { minimumMinor: number };
  earned: { totalMinor: number; inRangeMinor: number };
  /** How many shares count from the payment without its fee, and how many from its price. */
  shareBases: ShareBases;
  /** The payments with no exchange rate yet. They earn when the rate exists. */
  waiting: { payments: number; currencies: string[] };
  withdrawn: { minor: number; lastAt: Date | null };
  wallet: { rail: string; label: string; address: string } | null;
  canRequest: boolean;
  /** The usual wait for a decision, in hours. */
  usualWaitHours: number;
  open: PayoutLine | null;
  requests: PayoutLine[];
  earnings: { group: EarningGroup; rows: EarningsRow[] };
}

export interface SettlementsQuery {
  /** The window of the Earned tile; null is all time. */
  earnedIn: { from: Date; to: Date } | null;
  group: EarningGroup;
  /** The window of the earnings table. */
  earningsIn: Window;
  now: Date;
}

export function payoutLine(p: PayoutRow, rails: RailRegistry): PayoutLine {
  const rail = rails.find(p.rail);
  return {
    id: p.id,
    requestId: p.requestId,
    amountMinor: p.amountMinor,
    currency: p.currency,
    rail: p.rail,
    railLabel: rail?.label ?? p.rail,
    address: p.address,
    state: p.state,
    requestedAt: p.requestedAt,
    decidedAt: p.decidedAt,
    txHash: p.txHash,
    explorerUrl: p.txHash !== null ? (rail?.explorer(p.txHash) ?? null) : null,
    note: p.note,
    reason: p.reason,
  };
}

export async function settlementsPage(db: Db, p: PartnerRow, q: SettlementsQuery, deps: { terms: TermsService; payouts: PayoutService; rails: RailRegistry; usualWaitHours: number }): Promise<SettlementsPage> {
  const [terms, balance, earned, withdrawn, rows, earnings, shareBases, waiting] = await Promise.all([
    deps.terms.current(p),
    balanceOf(db, p.id, q.now),
    earnedOf(db, p.id, q.earnedIn),
    withdrawnOf(db, p.id),
    deps.payouts.list(p.id),
    earningsOf(db, p.id, { group: q.group, ...q.earningsIn, now: q.now }),
    shareBasesOf(db, p),
    waitingOf(db, p),
  ]);
  const requests = rows.map((r) => payoutLine(r, deps.rails));
  const open = requests.find((r) => r.state === 'pending') ?? null;
  const minimumMinor = deps.payouts.minimumOf(p);
  const visible = payoutsVisible(terms.model, balance, open !== null) || waiting.payments > 0;
  const wallet = terms.rail !== null && terms.address !== null ? { rail: terms.rail, label: deps.rails.find(terms.rail)?.label ?? terms.rail, address: terms.address } : null;
  return {
    visible,
    enabled: terms.model !== 'off',
    terms: {
      model: terms.model,
      shareBp: terms.shareBp,
      cpaRule: terms.cpaRule,
      payoutDays: terms.payoutDays,
      cpaHoldDays: terms.cpaHoldDays,
      minRequestMinor: terms.minRequestMinor,
      currency: terms.currency,
      goalPrices: terms.goalPrices,
    },
    balance: { ...balance, minimumMinor },
    earned,
    shareBases,
    waiting,
    withdrawn,
    wallet,
    canRequest: visible && open === null && wallet !== null && balance.availableMinor > 0 && balance.availableMinor >= minimumMinor,
    usualWaitHours: deps.usualWaitHours,
    open,
    requests,
    earnings: { group: q.group, rows: earnings },
  };
}
