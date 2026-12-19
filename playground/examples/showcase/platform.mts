// The platform of the showcase: tenants, custom domains in every state, Telegram bots, LLM calls
// with prices, A/B test exposures, modal shows, people online now and their beats of the last 30 minutes.
import { randomUUID } from 'node:crypto';
import { ABTEST_CATALOG, ABTESTS } from '@launchwrighthq/abtests';
import { ANALYTICS } from '@launchwrighthq/analytics';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import type { App } from '@launchwrighthq/kernel';
import { LLM_LEDGER } from '@launchwrighthq/llm';
import { LLM_PRICES } from '@launchwrighthq/llm/store';
import { MODAL_EVENTS } from '@launchwrighthq/modals';
import { TELEGRAM_BOTS } from '@launchwrighthq/telegram';
import { FakeDnsLookup, TENANCY_DNS, TENANT_DOMAINS, TENANTS } from '@launchwrighthq/tenancy';
import { SYSTEM } from '../../tests/support/playground.mts';
import { ago, DAY_MS, type ShowcaseClock } from './clock.mts';
import type { Person } from './people.mts';
import type { Staff } from './staff.mts';

const TENANT = DEFAULT_TENANT_ID;

const TENANT_NAMES = ['Acme Studio', 'Bright Books', 'Cobalt Coffee', 'Delta Fitness', 'Evergreen School', 'Fable Games', 'Granite Legal', 'Horizon Travel', 'Indigo Health', 'Juniper Shop', 'Kite Labs', 'Lantern Media'];

export async function seedTenants(app: App, clock: ShowcaseClock): Promise<void> {
  const tenants = app.get(TENANTS);
  for (const [i, name] of TENANT_NAMES.entries()) {
    clock.at(ago(29 - i * 2));
    const row = await tenants.create(SYSTEM, { slug: name.toLowerCase().replace(/[^a-z]+/g, '-'), name });
    if (i % 5 === 4) await tenants.setStatus(SYSTEM, row.id, 'suspended');
  }
  clock.reset();
}

/** Domains of the default tenant: the TXT record of a verified one is in the fake DNS, and a failed one waited past its time. */
export async function seedDomains(app: App, clock: ShowcaseClock): Promise<void> {
  const domains = app.get(TENANT_DOMAINS);
  const dns = app.get(TENANCY_DNS).driver('fake') as FakeDnsLookup;
  const hosts = [
    { host: 'app.example.com', end: 'verified' },
    { host: 'shop.example.com', end: 'verified' },
    { host: 'help.example.com', end: 'pending' },
    { host: 'docs.example.net', end: 'failed' },
    { host: 'status.example.org', end: 'pending' },
    { host: 'go.example.com', end: 'verified' },
  ] as const;
  for (const h of hosts) {
    const { domain, record } = await domains.add(SYSTEM, TENANT, h.host);
    if (h.end === 'verified') dns.set(record.name, [record.value]);
    if (h.end === 'failed') clock.at(new Date(Date.now() + 8 * DAY_MS));
    if (h.end !== 'pending') await domains.check(domain.id);
    clock.reset();
  }
}

/** Bots of the tenant on the fake Bot API, beside the bots of the config. */
export async function seedBots(app: App): Promise<void> {
  const bots = app.get(TELEGRAM_BOTS);
  const names = ['support', 'orders', 'alerts', 'news'];
  for (const [i, name] of names.entries()) {
    await bots.add({ token: `${7_100_000_000 + i}:AAH${'k'.repeat(28)}${i}`, name: `${name}_bot`, tenantId: TENANT, transport: i === 3 ? 'polling' : 'webhook' });
  }
}

const MODELS = [
  { driver: 'anthropic', model: 'claude-sonnet-4-5', input: 3, output: 15 },
  { driver: 'anthropic', model: 'claude-haiku-4-5', input: 1, output: 5 },
  { driver: 'openai', model: 'gpt-4.1-mini', input: 0.4, output: 1.6 },
  { driver: 'openai', model: 'gpt-4.1', input: 2, output: 8 },
] as const;
const TASKS = [
  { task: 'chat.reply', prompt: 'chat/reply' },
  { task: 'i18n.translate', prompt: null },
  { task: 'partners.landings', prompt: null },
] as const;

/** The prices of the models, then 40 calls over 30 days with their cost, a few of them failed. */
export async function seedLlm(app: App, people: readonly Person[]): Promise<void> {
  for (const [i, m] of MODELS.entries()) await app.get(LLM_PRICES).set({ driver: m.driver, model: m.model, inputUsdPerMtok: m.input, outputUsdPerMtok: m.output, cacheReadUsdPerMtok: m.input / 10, source: i < 2 ? 'manual' : 'catalogue' });
  const ledger = app.get(LLM_LEDGER);
  for (let n = 0; n < 40; n += 1) {
    const m = MODELS[n % MODELS.length] as (typeof MODELS)[number];
    const t = TASKS[n % TASKS.length] as (typeof TASKS)[number];
    const failed = n % 11 === 10;
    const inputTokens = 600 + ((n * 137) % 2400);
    const outputTokens = failed ? 0 : 120 + ((n * 61) % 900);
    await ledger.record({
      startedAt: ago(Math.floor(n * 0.75), n % 13),
      task: t.task,
      modality: 'chat',
      profile: 'default',
      driver: m.driver,
      model: m.model,
      chainPosition: 0,
      attempt: 1,
      status: failed ? 'error' : 'ok',
      inputTokens,
      outputTokens,
      images: 0,
      requestChars: inputTokens * 4,
      responseChars: outputTokens * 4,
      latencyMs: 700 + ((n * 211) % 5200),
      costUsd: failed ? null : (inputTokens * m.input + outputTokens * m.output) / 1_000_000,
      promptName: t.prompt,
      tenantId: TENANT,
      actor: people[n % people.length]?.id ?? null,
      httpStatus: failed ? 529 : 200,
      errorKind: failed ? 'overloaded' : null,
      error: failed ? 'The provider answered 529: overloaded' : null,
      stopReason: failed ? null : 'end_turn',
    });
  }
}

/** Two thirds of the people see each test; a third of those take its first action. */
export async function seedAbtests(app: App, people: readonly Person[]): Promise<void> {
  const abtests = app.get(ABTESTS);
  for (const test of app.get(ABTEST_CATALOG).list()) {
    for (const [i, person] of people.entries()) {
      if (i % 3 === 2) continue;
      const subject = { tenantId: TENANT, userId: person.id };
      const exposureId = randomUUID();
      await abtests.recordExposure(subject, { exposureId, test: test.name, surface: 'web' });
      const action = test.actions?.[0];
      if (action !== undefined && i % 3 === 0) await abtests.recordAction(subject, { exposureId, test: test.name, action, surface: 'web' });
    }
  }
}

const MODALS = ['welcome', 'upgrade-offer', 'rate-app', 'new-feature'] as const;
const OUTCOMES = ['primary', 'secondary', 'close', 'left', 'replaced'] as const;

export async function seedModals(app: App, people: readonly Person[]): Promise<void> {
  const events = app.get(MODAL_EVENTS);
  for (const [i, person] of people.entries()) {
    for (const [k, modal] of MODALS.entries()) {
      if ((i + k) % 3 === 2) continue;
      const showId = randomUUID();
      const subject = { userId: person.id };
      await events.recordShown(TENANT, subject, { event: 'shown', showId, modal, surface: i % 2 === 0 ? 'web' : 'telegram' });
      if ((i + k) % 5 !== 4) await events.recordClosed(TENANT, subject, { event: 'closed', showId, modal, surface: i % 2 === 0 ? 'web' : 'telegram', outcome: OUTCOMES[(i + k) % OUTCOMES.length] as (typeof OUTCOMES)[number] });
    }
  }
}

/** Countries and pages of the people online now, in the order of the people. */
const ONLINE = [
  { country: 'US', page: 'home' }, { country: 'DE', page: 'browse' }, { country: 'BR', page: 'home' }, { country: 'GB', page: 'library' },
  { country: 'IN', page: 'detail' }, { country: 'FR', page: 'home' }, { country: 'ES', page: 'plans' }, { country: 'US', page: 'browse' },
  { country: 'DE', page: 'rewards' }, { country: 'BR', page: 'detail' }, { country: 'MX', page: 'home' }, { country: 'US', page: 'profile' },
] as const;

/** The longest beat that config `analytics.presence.maxTtlMs` allows by default. */
export const BEAT_TTL_MS = 300_000;

/** Marks the first people and the operators online. The example server calls it again before each beat ends. */
export async function beatOnline(app: App, people: readonly Person[], staff: Staff): Promise<void> {
  const presence = app.get(ANALYTICS).presence;
  for (const [i, person] of people.slice(0, ONLINE.length).entries()) {
    await presence.beat({ userId: person.id, tenantId: TENANT, via: 'session' }, { ...ONLINE[i] }, BEAT_TTL_MS);
  }
  for (const op of staff.operators.slice(0, 3)) await presence.beat(op, { country: 'DE', page: 'console' }, BEAT_TTL_MS);
}

/** Config `analytics.presence.historyMs` keeps 30 minutes by default; the minute in progress comes from `beatOnline`. */
const HISTORY_MINUTES = 29;
const MINUTE_MS = 60_000;

/**
 * The people of the minute `minutesAgo` minutes back: a slow wave from 3 to 15, so the minute bars
 * differ. The group moves one person per minute, so the last 5 minutes hold fewer people than the 30.
 */
function peopleOfMinute(people: readonly Person[], minutesAgo: number): Person[] {
  const size = 8 + Math.round(5 * Math.sin(minutesAgo / 4)) + (minutesAgo % 3);
  return Array.from({ length: size }, (_, k) => people[(minutesAgo + k) % people.length] as Person);
}

/**
 * Beats of the last 29 minutes, one minute at a time on the showcase clock, so the Realtime page has
 * a history. Presence stamps a beat from `CLOCK`, and the cache keeps each roster for the history.
 */
export async function beatHistory(app: App, clock: ShowcaseClock, people: readonly Person[]): Promise<void> {
  const presence = app.get(ANALYTICS).presence;
  const start = clock.now();
  for (let minutesAgo = HISTORY_MINUTES; minutesAgo >= 1; minutesAgo -= 1) {
    clock.at(new Date(start - minutesAgo * MINUTE_MS));
    for (const person of peopleOfMinute(people, minutesAgo)) {
      const place = ONLINE[people.indexOf(person) % ONLINE.length];
      await presence.beat({ userId: person.id, tenantId: TENANT, via: 'session' }, { ...place }, MINUTE_MS);
    }
  }
  clock.reset();
}
