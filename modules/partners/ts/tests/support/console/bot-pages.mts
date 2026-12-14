// The answers of the bot and broadcast routes for the DOM tests: bots of a sample product
// (`podcasts`) in each state, one bot page, an operator review, and broadcasts with their options.
import type { BotWire } from '../../../src/partner/console/bot-parts.tsx';
import type { BroadcastView } from '../../../src/partner/console/broadcast-form.mts';

export const BOT_ID = '0190f0f0-0000-7000-8000-0000000b0001';
export const WAITING_ID = '0190f0f0-0000-7000-8000-0000000b0002';
export const REQUESTED_ID = '0190f0f0-0000-7000-8000-0000000b0003';

export function makeBot(overrides: Partial<BotWire> = {}): BotWire {
  return {
    id: BOT_ID,
    state: 'active',
    reason: null,
    suggestedUsername: 'midnightfiles_bot',
    username: 'midnightfiles_bot',
    telegramBotId: '7001',
    name: 'Midnight Files',
    welcomeText: 'Hi! Tap below and play episode 1 for free.',
    welcomeButton: 'Listen now',
    art: null,
    note: null,
    editMode: 'request',
    requestId: null,
    pendingEdit: null,
    link: { id: '0190f0f0-0000-7000-8000-00000000a009', code: 9, urls: [{ kind: 'start', url: 'https://t.me/midnightfiles_bot?start=c9' }] },
    figures: { starts: 1284, blocked: 136, opens: 1102, registered: 412 },
    createdAt: '2026-11-18T10:00:00.000Z',
    activatedAt: '2026-11-18T10:05:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

export const BOTS = {
  rows: [
    makeBot(),
    makeBot({ id: WAITING_ID, state: 'approved', username: null, telegramBotId: null, name: 'Sleep Stories Bot', suggestedUsername: 'sleepstories_pod_bot', editMode: 'locked', link: null }),
    makeBot({ id: REQUESTED_ID, state: 'requested', username: null, telegramBotId: null, name: 'Cold Case Diaries', suggestedUsername: 'coldcasediaries_bot', editMode: 'direct', requestId: 'req-bot', link: null }),
  ],
  live: 3,
  max: 5,
  manager: true,
};

export const BOT_PAGE = {
  bot: makeBot(),
  figures: { starts: 1284, blocked: 136, opens: 1102, registered: 412 },
  prior: { starts: 1100, blocked: 120, opens: 1018, registered: 370 },
  readers: 1284,
  links: [
    { id: '0190f0f0-0000-7000-8000-00000000a009', code: 9, name: 'Midnight Files bot', isDefault: true, archived: false, urls: [{ kind: 'start', url: 'https://t.me/midnightfiles_bot?start=c9' }], opens: 1102, newUsers: 412, revenueMinor: 180400 },
  ],
  currency: 'USD',
  usersPerDay: [
    { day: '2026-03-01', new: 40, returning: 12 },
    { day: '2026-03-02', new: 35, returning: 18 },
  ],
  paying: 57,
  playedFirst: 233,
  lease: null,
};

export const CHECKLIST = {
  answered: true,
  rows: [
    { key: 'main_app', label: 'Main Mini App', path: 'Bot Settings > Configure Mini App', status: 'done' },
    { key: 'description_picture', label: 'Description picture', path: 'Edit Bot > Edit Description Picture', status: 'todo' },
    { key: 'previews', label: 'Media previews', path: 'Bot Settings > Configure Mini App > Previews', status: 'unknown' },
  ],
};

const lease = (done: string[], failed: { step: string; message: string } | null, botId: string | null = '7002') => ({ state: 'attached', creatingBy: null, botId, steps: { done, failed } });

export const PARTNER_REF = { id: '0190f0f0-0000-7000-8000-0000000000f1', slug: 'mila-reads', name: 'Mila Reads' };

export const OPERATOR_BOTS = {
  rows: [
    { ...makeBot(), partner: PARTNER_REF, lease: lease(['token', 'webhook', 'profile', 'commands', 'menu', 'link', 'activate'], null) },
    { ...makeBot({ id: WAITING_ID, state: 'approved', name: 'Northbeam Weekly', username: 'northbeam_weekly_bot' }), partner: PARTNER_REF, lease: lease(['token', 'webhook', 'profile'], { step: 'commands', message: 'setMyCommands answered 429 Too Many Requests: retry after 30 s.' }) },
    { ...makeBot({ id: REQUESTED_ID, state: 'requested', name: 'Cold Case Diaries', username: null, suggestedUsername: 'coldcasediaries_bot', requestId: 'req-bot' }), partner: PARTNER_REF, lease: null },
  ],
  total: 3,
  manager: true,
};

export const POOL = { rows: [{ telegramBotId: '7010', username: 'nightowlradio_bot', ownerTgId: '42', freeSince: '2026-12-02T10:00:00.000Z' }] };

export const reviewOf = (row: (typeof OPERATOR_BOTS.rows)[number]) => ({ bot: row, partner: PARTNER_REF, lease: row.lease, pooledMatch: null });

export function makeBroadcast(overrides: Partial<BroadcastView> = {}): BroadcastView {
  return {
    id: '0190f0f0-0000-7000-8000-0000000c0001',
    state: 'approved',
    draft: { channel: 'telegram', locale: 'en', title: 'Episode 11 is out', body: 'Play it now.', criteria: {} },
    reach: 1402,
    reason: null,
    requestId: 'req-b1',
    send: { state: 'finished', sendAt: '2026-12-09T17:00:00.000Z', startedAt: '2026-12-09T17:00:00.000Z', finishedAt: '2026-12-09T17:10:00.000Z', lastError: null },
    stats: { recipients: 1402, unreached: 0, sent: 1371, failed: 31, pending: 0, cancelled: 0, opened: 400, converted: 20 },
    createdAt: '2026-12-09T10:00:00.000Z',
    requestedAt: '2026-12-09T10:00:00.000Z',
    decidedAt: '2026-12-09T11:00:00.000Z',
    ...overrides,
  };
}

export const BROADCAST_OPTIONS = {
  channels: ['telegram', 'webpush'],
  criteria: [{ key: 'lastSeen', label: 'Last seen', schema: {} }],
  tokens: [{ key: 'show', label: 'Show', example: 'Midnight Files' }],
  destinations: [{ name: 'episode', label: 'An episode' }],
  art: [{ name: 'cover', label: 'Show cover', keyed: true }],
  offers: [{ name: 'free_month', label: 'Free month', fields: {} }],
  bots: [{ id: BOT_ID, name: 'Midnight Files', username: 'midnightfiles_bot' }],
  links: [{ id: '0190f0f0-0000-7000-8000-00000000a001', code: 2, name: 'YouTube description' }],
  quota: { perDay: 3, used: 2 },
  translate: false,
  upload: true,
};
