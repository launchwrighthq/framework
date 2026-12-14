// The answers of the integration, delivery, API and tag routes for the DOM tests: one postbacks
// integration and one Meta integration of a partner of a sample product (`podcasts`).
import type { AttemptRow, DeliveryRow, IntegrationList, IntegrationRow, PostbackRow } from '../../../src/partner/console/integrations-data.tsx';
import { makeFact, makeLink } from './partner-pages.mts';

export const POSTBACKS_ID = '0190f0f0-0000-7000-8000-00000000d001';
export const META_ID = '0190f0f0-0000-7000-8000-00000000d002';
export const POSTBACK_ID = '0190f0f0-0000-7000-8000-00000000e001';
export const DELIVERY_ID = '0190f0f0-0000-7000-8000-00000000f001';
export const TAG_ID = '0190f0f0-0000-7000-8000-00000000a101';

export function makePostback(overrides: Partial<PostbackRow> = {}): PostbackRow {
  return {
    id: POSTBACK_ID,
    integrationId: POSTBACKS_ID,
    method: 'GET',
    url: 'https://t.milareads.net/pb',
    allEvents: true,
    events: [],
    params: [
      { name: 'click_id', source: 'field', field: 'click_id' },
      { name: 'event', source: 'map', map: { 'user.registered': 'reg' } },
    ],
    active: true,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

export function makeIntegration(overrides: Partial<IntegrationRow> = {}): IntegrationRow {
  return {
    id: POSTBACKS_ID,
    type: 'postbacks',
    name: 'Mila tracker',
    allLinks: true,
    linkIds: [],
    goals: [1],
    tags: [{ id: TAG_ID, name: 'tracker' }],
    settings: {},
    credentialSet: true,
    postbacks: [makePostback()],
    sends: ['user.registered', 'goal.1'],
    active: true,
    lastDelivery: { at: '2026-12-13T09:12:00.000Z', outcome: 'delivered' },
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

export function makeMeta(overrides: Partial<IntegrationRow> = {}): IntegrationRow {
  return makeIntegration({
    id: META_ID,
    type: 'meta',
    name: 'Meta winter ads',
    allLinks: false,
    linkIds: [makeLink().id],
    tags: [],
    settings: {
      pixelId: '1184620937451206',
      testCode: 'TEST48213',
      events: [
        { key: 'pageview', on: true, fbEvent: 'PageView' },
        { key: 'user.registered', on: true, fbEvent: 'CompleteRegistration' },
        { key: 'user.paid', on: false, fbEvent: 'Subscribe' },
        { key: 'goal.1', on: true, fbEvent: 'Lead' },
      ],
    },
    postbacks: [],
    sends: ['user.registered', 'goal.1'],
    lastDelivery: null,
    ...overrides,
  });
}

/** The vendor events of the fixture. `Donate` is in no browser list: the wizard shows what the server gives. */
export const META_EVENTS = ['PageView', 'CompleteRegistration', 'Lead', 'Subscribe', 'Donate'];

const enumDefaults = (field: string, page: string) => [
  { key: 'pageview', on: true, [field]: page, where: 'app' as const },
  { key: 'user.registered', on: true, [field]: 'CompleteRegistration', where: 'server' as const },
  { key: 'user.paid', on: true, [field]: 'Subscribe', where: 'server' as const },
  { key: 'goal.1', on: true, [field]: 'Lead', where: 'server' as const },
  { key: 'goal.2', on: false, [field]: 'Lead', where: 'server' as const },
];

export const INTEGRATIONS: IntegrationList = {
  rows: [makeIntegration(), makeMeta()],
  max: 20,
  fields: ['event', 'click_id', 'user_id', 'amount'],
  kinds: [
    { name: 'user.registered', label: 'Registered' },
    { name: 'user.paid', label: 'Payment' },
    { name: 'goal.1', label: '3 episodes' },
    { name: 'goal.2', label: 'Paid' },
  ],
  allowed: ['user.registered'],
  goals: [
    { number: 1, name: '3 episodes' },
    { number: 2, name: 'Paid' },
  ],
  pixel: {
    meta: { eventField: 'fbEvent', events: META_EVENTS, defaults: enumDefaults('fbEvent', 'PageView') },
    tiktok: { eventField: 'ttEvent', events: ['Pageview', 'CompleteRegistration', 'Lead', 'Subscribe'], defaults: enumDefaults('ttEvent', 'Pageview') },
    google: {
      eventField: 'gaEvent',
      events: ['page_view', 'sign_up', 'generate_lead', 'purchase'],
      defaults: [
        { key: 'pageview', on: false, actionId: null, label: null, gaEvent: 'page_view', where: 'app' },
        { key: 'user.registered', on: false, actionId: null, label: null, gaEvent: 'sign_up', where: 'server' },
        { key: 'user.paid', on: false, actionId: null, label: null, gaEvent: 'purchase', where: 'server' },
        { key: 'goal.1', on: false, actionId: null, label: null, gaEvent: 'generate_lead', where: 'server' },
        { key: 'goal.2', on: false, actionId: null, label: null, gaEvent: 'generate_lead', where: 'server' },
      ],
    },
  },
};

export const TAGS = {
  rows: [
    { id: TAG_ID, name: 'tracker', counts: { links: 0, integrations: 1, campaigns: 0 } },
    { id: '0190f0f0-0000-7000-8000-00000000a102', name: 'q4', counts: { links: 1, integrations: 2, campaigns: 0 } },
  ],
};

export function makeDelivery(overrides: Partial<DeliveryRow> = {}): DeliveryRow {
  return {
    id: DELIVERY_ID,
    factId: makeFact().id,
    event: 'goal.1',
    userId: makeFact().userId,
    clickId: 'fb.1.17024.8812',
    linkId: makeLink().id,
    integrationId: POSTBACKS_ID,
    integrationName: 'Mila tracker',
    postbackId: POSTBACK_ID,
    postbackHost: 't.milareads.net',
    outcome: 'retrying',
    attempts: 3,
    lastStatus: 429,
    lastError: 'rate limited',
    nextAttemptAt: '2026-12-13T09:23:00.000Z',
    closedReason: null,
    test: false,
    createdAt: '2026-12-13T09:12:00.000Z',
    ...overrides,
  };
}

export function makeAttempt(overrides: Partial<AttemptRow> = {}): AttemptRow {
  return {
    n: 3,
    at: '2026-12-13T09:21:00.000Z',
    outcome: 'retry',
    status: 429,
    tookMs: 88,
    error: null,
    request: { method: 'POST', url: 'https://t.milareads.net/pb', body: '{"event":"goal1","click_id":"fb.1.17024.8812"}' },
    responseHeaders: { 'retry-after': '120', 'content-type': 'application/json' },
    responseBody: '{"error":"rate_limited","retry_in":120}',
    ...overrides,
  };
}

export const API_ACCESS = {
  enabled: true,
  baseUrl: 'https://partners.podcasts.example/v1/partner',
  header: 'Authorization: Bearer <key>',
  mcpUrl: 'https://partners.podcasts.example/mcp',
  limits: { light: 50000, heavy: 2000, write: 300 },
  keys: { live: 1, max: 10 },
};

export const KEY = {
  id: '0190f0f0-0000-7000-8000-00000000b101',
  name: 'Reporting script',
  access: 'read',
  prefix: 'lwp_8fQ2',
  createdBy: 'u-1',
  createdByName: 'Mila Reyes',
  createdAt: '2026-11-04T10:00:00.000Z',
  lastUsedAt: null,
  rotatable: true,
};

export const APP = {
  id: '0190f0f0-0000-7000-8000-00000000b201',
  clientId: 'client-1',
  clientName: 'Claude',
  access: 'read',
  personId: 'u-1',
  personName: 'Mila Reyes',
  createdAt: '2026-12-02T10:00:00.000Z',
  lastUsedAt: '2026-12-13T09:31:00.000Z',
};

const LINKS_CREATE_MD = [
  '### Create a link',
  '',
  '`POST /v1/partner/links`',
  '',
  'Permission: `links.write`. MCP tool: `links_create`.',
  '',
  '**Body (JSON)**',
  '',
  '| Field | Type | Required | Description |',
  '|---|---|---|---|',
  '| `name` | string | yes | 1 to 40 characters. |',
  '| `tags` | string[] | no | Tag names. |',
  '',
  '**Example**',
  '',
  'Request:',
  '',
  '```json',
  '{ "name": "Winter giveaway" }',
  '```',
  '',
].join('\n');

export const DOCS = {
  baseUrl: 'https://partners.podcasts.example/v1/partner',
  header: 'Authorization: Bearer <key>',
  groups: [
    { group: 'account', label: 'Account', routes: [{ tool: 'me', method: 'GET', path: '/v1/partner/me', leaf: null, cost: 'light', write: false, confirm: false, twoStep: null, summary: 'Who the key is', markdown: '### Who the key is\n\n`GET /v1/partner/me`\n' }] },
    { group: 'links', label: 'Links', routes: [{ tool: 'links_create', method: 'POST', path: '/v1/partner/links', leaf: 'links.write', cost: 'write', write: true, confirm: false, twoStep: null, summary: 'Create a link', markdown: LINKS_CREATE_MD }] },
  ],
};

export const CONSENT = {
  request: 'req_5Tq9vX2m',
  app: { clientId: 'client-1', name: 'Claude', redirectHost: 'claude.ai', registeredAt: '2026-12-14T10:00:00.000Z' },
  as: { personId: 'u-1', name: 'Mila Reyes', email: null, partner: { slug: 'mila-reads', name: 'Mila Reads' }, operatorId: null },
  reads: ['Links', 'Stats', 'Goals'],
  changes: ['Links', 'Goals'],
  access: ['read', 'write'],
};
