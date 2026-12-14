// The answers of the domain and landing routes for the DOM tests: the domains of a partner of a
// sample product (`podcasts`), the landings gallery, the builder and one build of each step.
import type { DomainList, DomainView } from '../../../src/partner/console/partner-domains.page.tsx';
import type { BuilderStatusView, BuildView, LandingCard } from '../../../src/partner/console/landing-data.tsx';
import type { PlacementView } from '../../../src/partner/console/landing-link.tsx';

export function makeDomain(overrides: Partial<DomainView> = {}): DomainView {
  return {
    id: '0190f0f0-0000-7000-8000-0000000dd001',
    hostname: 'go.milareads.com',
    kind: 'cname',
    state: 'live',
    verification: 'active',
    tls: 'active',
    cnameTarget: 'cname.podcasts.example',
    nameServers: [],
    lastError: null,
    liveLinks: 4,
    removable: false,
    addedAt: '2026-11-12T10:00:00.000Z',
    checkedAt: '2026-12-13T10:00:00.000Z',
    liveAt: '2026-11-12T10:20:00.000Z',
    ...overrides,
  };
}

export const DOMAINS: DomainList = {
  rows: [
    makeDomain(),
    makeDomain({ id: '0190f0f0-0000-7000-8000-0000000dd002', hostname: 'listen.milareads.com', state: 'pending_cert', tls: 'pending', liveLinks: 0, removable: true }),
    makeDomain({ id: '0190f0f0-0000-7000-8000-0000000dd003', hostname: 'pods.milareads.net', state: 'pending_cname', verification: 'pending', tls: 'none', liveLinks: 0, removable: true }),
    makeDomain({ id: '0190f0f0-0000-7000-8000-0000000dd004', hostname: 'milareads.fm', state: 'failed', verification: 'failed', tls: 'none', liveLinks: 0, removable: true, lastError: 'The DNS provider cannot flatten a CNAME at the root.' }),
  ],
  used: 4,
  max: 5,
  enabled: true,
  cnameTarget: 'cname.podcasts.example',
  reason: null,
};

export function makeCard(overrides: Partial<LandingCard> = {}): LandingCard {
  return {
    id: '0190f0f0-0000-7000-8000-0000000aa001',
    subject: { kind: 'podcast', key: 'midnight-files', title: 'Midnight Files', art: null },
    template: 'generic',
    pill: 'live',
    owner: 'own',
    public: false,
    generation: 3,
    liveGeneration: 2,
    variants: ['a', 'b'],
    reason: null,
    askedFor: null,
    usedBy: [{ linkId: '0190f0f0-0000-7000-8000-00000000a011', code: 11, name: 'Midnight Files landing' }],
    createdAt: '2026-11-20T10:00:00.000Z',
    ...overrides,
  };
}

export const CARDS: LandingCard[] = [
  makeCard(),
  makeCard({ id: '0190f0f0-0000-7000-8000-0000000aa002', subject: { kind: 'podcast', key: 'cold-case', title: 'Cold Case Diaries', art: null }, pill: 'draft', generation: 1, liveGeneration: null, variants: [], usedBy: [] }),
  makeCard({ id: '0190f0f0-0000-7000-8000-0000000aa003', subject: { kind: 'podcast', key: 'sleep', title: 'Sleep Stories', art: null }, pill: 'review', askedFor: 'public', generation: 1, liveGeneration: 1, usedBy: [] }),
  makeCard({ id: '0190f0f0-0000-7000-8000-0000000aa004', subject: { kind: 'podcast', key: 'true-crime', title: 'True Crime Hour', art: null }, pill: 'rejected', reason: 'The hook names a rating', generation: 1, liveGeneration: null, usedBy: [] }),
  makeCard({ id: '0190f0f0-0000-7000-8000-0000000aa005', subject: { kind: 'podcast', key: 'night-shift', title: 'Night Shift', art: null }, pill: 'public', owner: 'house', public: true, generation: 1, liveGeneration: 1, usedBy: [] }),
];

export const BUILDER_ON: BuilderStatusView = {
  on: true,
  reason: null,
  generations: { used: 3, total: 5, resetsAt: '2026-12-15T00:00:00.000Z' },
  runsPerGeneration: 6,
  locales: ['en', 'de'],
  templates: [{ name: 'generic', label: 'Generic', steps: ['target', 'moments', 'cuts', 'words', 'variants', 'publish'] }],
};

export const BUILDER_LLM_OFF: BuilderStatusView = { on: false, reason: 'llm', generations: null, runsPerGeneration: 6, locales: ['en'], templates: [] };

const MOMENTS = [
  { id: 'm1', part: 1, at: 192, beat: null, reason: 'Opens on a question that the show answers later.' },
  { id: 'm2', part: 1, at: 1110, beat: 1, reason: 'Everyone in town says the fire was in June.' },
  { id: 'm3', part: 2, at: 425, beat: 2, reason: 'The report says September.' },
  { id: 'm4', part: 3, at: 1351, beat: 3, reason: 'Her sister kept every receipt.' },
];

export function makeBuild(overrides: Partial<BuildView> = {}): BuildView {
  return {
    id: '0190f0f0-0000-7000-8000-0000000bb001',
    landingId: '0190f0f0-0000-7000-8000-0000000aa002',
    generation: 1,
    subject: { kind: 'podcast', key: 'cold-case' },
    template: 'generic',
    step: 'moments',
    state: 'draft',
    steps: ['target', 'moments', 'cuts', 'words', 'variants', 'publish'],
    proposals: { beats: [1, 2, 3].map((n) => ({ number: n, summary: `Beat ${n}` })), moments: MOMENTS },
    selection: { kept: ['m1', 'm2', 'm3', 'm4'], hero: 'm1', beats: {}, nudges: {} },
    words: {},
    variants: [],
    visibility: null,
    runs: [],
    files: [],
    runsUsed: 2,
    runsCap: 6,
    gaps: ['variant a, en: the words are missing'],
    createdAt: '2026-12-14T09:12:00.000Z',
    ...overrides,
  };
}

export const WORDS = {
  a: {
    hooks: [
      ['One receipt.', 'Thirty years of silence.'],
      ['A missing tape.', 'A town that forgot.'],
      ['The fire was in June.', 'Or was it?'],
    ] as Array<[string, string]>,
    locales: { en: { hook: ['One receipt.', 'Thirty years of silence.'] as [string, string], beats: [{ title: 'The receipt', line: 'Dated the day after she left.' }, { title: 'The fire', line: 'June, says the town.' }, { title: 'The sister', line: 'She kept every receipt.' }] } },
  },
};

export const PLACEMENT: PlacementView = {
  slug: 'mf8k2q0a',
  address: 'https://go.milareads.com/l/mf8k2q0a',
  door: 'web',
  secondaryDoor: 'telegram',
  opensIn: 'same',
  offerDelayS: 8,
  offerHours: 24,
  language: null,
  status: 'live',
  variants: [
    { landingId: makeCard().id, variant: 'a', weight: 70 },
    { landingId: makeCard().id, variant: 'b', weight: 30 },
  ],
};

export const FUNNEL = {
  rows: [
    { landingId: makeCard().id, variant: 'a', steps: { view: 2950, cta: 902, tg: 300, install: 70, play: 1900, offer_claimed: 150 }, registered: 301, paid: 31 },
    { landingId: makeCard().id, variant: 'b', steps: { view: 1260, cta: 278, tg: 102, install: 26, play: 755, offer_claimed: 61 }, registered: 111, paid: 9 },
  ],
};
