// The answers of the partner page routes for the DOM tests: one partner with a revenue share, two
// links, two goals and one user of a sample product (`podcasts`).
import type { PartnerView } from '../../../src/console/index.mts';
import type { FactView } from '../../../src/http/events.mts';
import type { LinkView } from '../../../src/http/links.mts';
import type { OverviewView } from '../../../src/http/overview.mts';
import type { PayoutLineView, SettlementsView } from '../../../src/http/settlements.mts';
import { PARTNER_LEAF_NAMES } from '../../../src/services/leaves.mts';

export const ALL_LEAVES = [...PARTNER_LEAF_NAMES];

/** A partner as the operator pages read it. */
export function makePartnerView(overrides: Partial<PartnerView> = {}): PartnerView {
  return {
    id: '0190f0f0-0000-7000-8000-0000000000f1',
    tenantId: '0190f0f0-0000-7000-8000-000000000001',
    slug: 'mila-reads',
    name: 'Mila Reads',
    status: 'active',
    house: false,
    ownerId: 'u-mila',
    ownerName: 'Mila Reyes',
    ownerEmail: null,
    members: 0,
    features: [],
    links: 0,
    users: 0,
    integrations: [],
    offers: [],
    netMinor: 0,
    grossMinor: 0,
    currency: 'USD',
    createdAt: '2026-09-03T10:00:00.000Z',
    removedAt: null,
    ...overrides,
  };
}

/** Every part of the Overview in one answer: each widget reads its own part of it. */
export function makeOverview(overrides: Partial<OverviewView> = {}): OverviewView {
  return {
    section: 'tiles',
    currency: 'USD',
    tiles: { opens: 642, newUsers: 48, goalMet: 35, payingUsers: 6, payments: 9, revenueMinor: 71230 },
    prior: { opens: 610, newUsers: 43, goalMet: 32, payingUsers: 7, payments: 8, revenueMinor: 68610 },
    active: [{ day: '2026-12-12', active: 40, new: 12, returning: 28 }],
    daily: [{ day: '2026-12-12', registered: 12, goalMet: 5, paidFirst: 2 }],
    funnels: [
      {
        name: 'link',
        label: 'Link',
        steps: [
          { key: 'opened', label: 'Opened', people: 1000 },
          { key: 'registered', label: 'Registered', people: 70 },
        ],
      },
      { name: 'listening', label: 'Listening', steps: [{ key: 'started', label: 'Started', people: 40 }] },
    ],
    geo: [
      { country: 'DE', users: 14, revenueMinor: 3000 },
      { country: 'US', users: 31, revenueMinor: 9000 },
    ],
    payments: { days: [{ day: '2026-12-12', payments: 3, revenueMinor: 2997, earnedMinor: 749 }], model: 'share', shareBp: 2500 },
    links: [{ id: 'link-1', code: 1, name: 'Default', opens: 9140, newUsers: 512, paying: 61, revenueMinor: 790420 }],
    ...overrides,
  };
}

export function makeLine(overrides: Partial<PayoutLineView> = {}): PayoutLineView {
  return {
    id: 'payout-1',
    requestId: 'req-1',
    amountMinor: 184000,
    currency: 'USD',
    rail: 'usdt-trc20',
    railLabel: 'USDT, TRC-20',
    address: 'TQ5kF8vJr3xWq9Lm2Rz9wXaPb7Nc4Hd6Ue',
    state: 'paid',
    requestedAt: '2026-12-01T10:12:00.000Z',
    decidedAt: '2026-12-01T12:00:00.000Z',
    txHash: '8e1f0000000000000000000000000000000000000000000000000000000c2a0',
    explorerUrl: 'https://tronscan.org/#/transaction/8e1f',
    note: null,
    reason: null,
    ...overrides,
  };
}

export function makeSettlements(overrides: Partial<SettlementsView> = {}): SettlementsView {
  return {
    visible: true,
    enabled: true,
    terms: { model: 'share', shareBp: 2500, cpaRule: 'each', payoutDays: 14, cpaHoldDays: 0, minRequestMinor: 5000, currency: 'USD', goalPrices: {} },
    balance: { availableMinor: 213015, pendingMinor: 116425, nextUnlockAt: null, minimumMinor: 5000 },
    earned: { totalMinor: 940680, inRangeMinor: 481240 },
    shareBases: { net: 0, price: 38 },
    waiting: { payments: 0, currencies: [] },
    withdrawn: { minor: 611240, lastAt: '2026-12-01T12:00:00.000Z' },
    wallet: { rail: 'usdt-trc20', label: 'USDT, TRC-20', address: 'TQ5kF8vJr3xWq9Lm2Rz9wXaPb7Nc4Hd6Ue' },
    canRequest: true,
    usualWaitHours: 48,
    open: null,
    requests: [makeLine()],
    earnings: { group: 'week', rows: [{ start: '2026-12-07', payments: 38, goals: 0, earnedMinor: 29640, refundsMinor: 0, netMinor: 29640, pendingMinor: 29640, availableMinor: 0 }] },
    ...overrides,
  };
}

export function makeLink(overrides: Partial<LinkView> = {}): LinkView {
  return {
    id: '0190f0f0-0000-7000-8000-00000000a001',
    code: 1,
    name: 'YouTube description',
    kind: 'direct',
    target: null,
    offer: { kind: 'free_month', fields: { days: 30 }, limit: null, taken: 0 },
    goalPrompt: null,
    params: [{ name: 'click_id', enabled: true, required: true }],
    faces: [
      { kind: 'web', url: 'https://podcasts.example/?ref=p_abc' },
      { kind: 'miniapp', url: 'https://t.me/podcasts_bot/app?startapp=p_abc' },
    ],
    tags: [{ id: '0190f0f0-0000-7000-8000-00000000c001', name: 'tracker' }],
    counts: { opens: 4388, newUsers: 301, goalMet: 214, revenueMinor: 441075, lastEventAt: '2026-12-12T10:00:00.000Z', missingParams: 12 },
    createdAt: '2026-11-02T10:00:00.000Z',
    archivedAt: null,
    ...overrides,
  };
}

export const LINK_OPTIONS = {
  targets: [{ name: 'podcast', label: 'Podcast', position: { label: 'Second', max: 7200 } }],
  offers: [{ name: 'free_month', label: 'Free month', needsTarget: false, fields: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 31 } }, required: ['days'] } }],
  counters: [{ name: 'episodes_heard', label: 'Episodes heard' }],
  params: ['click_id', 'utm_source'],
};

export const GOALS = {
  rows: [
    { number: 1, name: '3 episodes', condition: { kind: 'content_consumed', params: { count: 3, percent: 80 } }, met: 912, locked: true, removed: false, createdAt: '2026-09-03T10:00:00.000Z' },
    { number: 2, name: 'Paid', condition: { kind: 'paid', params: {} }, met: 0, locked: false, removed: false, createdAt: '2026-12-12T10:00:00.000Z' },
  ],
  max: 20,
};

export const CONDITIONS = {
  rows: [
    { name: 'content_consumed', label: 'Content played', params: { type: 'object', properties: { count: { type: 'integer', minimum: 1 }, percent: { type: 'integer', minimum: 50, maximum: 100 } } } },
    { name: 'paid', label: 'Paid', params: { type: 'object', properties: {} } },
  ],
};

export const KINDS = {
  rows: [
    { name: 'user.registered', label: 'Registered' },
    { name: 'user.paid', label: 'Payment' },
    { name: 'goal.1', label: '3 episodes' },
  ],
};

export const USER_ID = '0190f0f0-0000-7000-8000-00000000b001';

export function makeFact(overrides: Partial<FactView> = {}): FactView {
  return { id: '0190f0f0-0000-7000-8000-00000000c001', kind: 'user.registered', userId: USER_ID, name: 'Dan Kim', clickId: 'fb.1.17024', linkId: makeLink().id, payload: {}, createdAt: '2026-12-12T20:58:00.000Z', ...overrides };
}

export function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    userId: USER_ID,
    name: 'Dan Kim',
    email: 'dan@example.com',
    joinedAt: '2026-12-12T20:58:00.000Z',
    linkId: makeLink().id,
    linkCode: 1,
    linkName: 'YouTube description',
    clickId: 'fb.1.17024',
    country: 'DE',
    goals: [1, 2],
    utm: { utm_source: 'facebook', utm_medium: 'cpc' },
    paidMinor: 999,
    columns: { episodes: 14 },
    ...overrides,
  };
}
