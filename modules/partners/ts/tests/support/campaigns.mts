// A world of campaigns on PGlite: the campaign and tag services over fake dated rates and a fake
// clock, and helpers that write claims, payments and ledger lines on chosen UTC days. The app of
// `campaignsApp` mounts the campaign twin routes beside the routes of `growth.mts`.
import { randomUUID } from 'node:crypto';
import type { AuditLog } from '@launchwrighthq/audit';
import { twinRoutes } from '@launchwrighthq/console';
import type { Db } from '@launchwrighthq/db';
import { snapshotDb } from '@launchwrighthq/db/testing';
import { buildHonoApp } from '@launchwrighthq/http';
import { createContainer, LaunchwrightError } from '@launchwrighthq/kernel';
import { FakeFxSource, FxService, FxSourceManager, fxRates } from '@launchwrighthq/payments';
import { fakeClock, type FakeClock } from '@launchwrighthq/kernel/testing';
import { claims } from '@launchwrighthq/referrals/schema';
import { mountCampaignTwins } from '../../src/http/campaigns-routes.mts';
import { facts, ledger, type PartnerRow } from '../../src/schema.mts';
import { CAMPAIGN_RATES, type CampaignRates, type RatedAmount } from '../../src/services/campaign-spend.mts';
import { CampaignService } from '../../src/services/campaigns.mts';
import { PARTNER_KIND } from '../../src/services/partners.mts';
import { TagService } from '../../src/services/tags.mts';
import { type Call } from './app.mts';
import { type GrowthApp, growthApp, TENANT } from './growth.mts';
import { tables } from './integrations.mts';

export { ACTOR, insertLink, insertPartner, TENANT } from './integrations.mts';

/**
 * Dated rates held in memory as USD per unit, with the behaviour of `FxService.convert`: the rate of
 * the day or of the nearest earlier day, and `payments.fx.no_rate` when none exists.
 */
export class FakeRates implements CampaignRates {
  readonly asked: Array<{ currency: string; day: string }> = [];
  private readonly byCurrency = new Map<string, Map<string, string>>();

  set(currency: string, day: string, usdPerUnit: string): this {
    this.byCurrency.set(currency, (this.byCurrency.get(currency) ?? new Map()).set(day, usdPerUnit));
    return this;
  }

  convert(amountMinor: bigint, currency: string, day: string): Promise<RatedAmount> {
    this.asked.push({ currency, day });
    const held = [...(this.byCurrency.get(currency) ?? new Map<string, string>())].sort(([a], [b]) => b.localeCompare(a));
    const found = held.find(([d]) => d <= day);
    if (found === undefined) return Promise.reject(new LaunchwrightError('payments.fx.no_rate', `No rate of ${currency} on or before ${day}.`));
    const [whole = '0', fraction = ''] = found[1].split('.');
    const top = (amountMinor < 0n ? -amountMinor : amountMinor) * BigInt(whole + fraction) * 100n;
    const bottom = 10n ** BigInt((currency === 'TON' ? 9 : 2) + fraction.length);
    const usd = Number((2n * top + bottom) / (2n * bottom));
    return Promise.resolve({ usdMinor: amountMinor < 0n ? -usd : usd, rate: { day: found[0], value: found[1], quoted: 'usd_per_unit' } });
  }
}

export interface CampaignWorld {
  db: Db;
  clock: FakeClock;
  rates: FakeRates;
  audits: Array<Record<string, unknown>>;
  tags: TagService;
  campaigns: CampaignService;
}

export const NOW = '2026-12-14T10:00:00Z';

/** The services on `db`, with the clock at `NOW` unless given. */
export function campaignServices(db: Db, clock: FakeClock = fakeClock(NOW), rates: FakeRates = new FakeRates()): CampaignWorld {
  const audits: Array<Record<string, unknown>> = [];
  const audit = { record: (e: Record<string, unknown>) => Promise.resolve(audits.push(e)) } as unknown as AuditLog;
  const tags = new TagService(db, { audit: () => audit });
  const campaigns = new CampaignService(db, { audit: () => audit, rates: () => rates, tags: () => tags, clock });
  return { db, clock, rates, audits, tags, campaigns };
}

export async function campaignWorld(): Promise<CampaignWorld> {
  return campaignServices(await snapshotDb({ tables }));
}

export interface FxCampaignWorld {
  db: Db;
  fx: FxService;
  /** The fake fx source with no rate until a test sets one. */
  source: FakeFxSource;
  campaigns: CampaignService;
}

/** The campaign service over the dated rates of `payments`, with one fake fx source, at `NOW`. */
export async function fxCampaignWorld(): Promise<FxCampaignWorld> {
  const db = await snapshotDb({ tables: [...tables, fxRates] });
  const clock = fakeClock(NOW);
  const source = new FakeFxSource({ rates: {} }, { clock });
  const manager = new FxSourceManager({ sources: ['fake'], drivers: {} }, createContainer());
  manager.extend('fake', () => source);
  const fx = new FxService({ db, sources: manager, clock });
  const audit = { record: () => Promise.resolve() } as unknown as AuditLog;
  return { db, fx, source, campaigns: new CampaignService(db, { audit: () => audit, rates: () => fx, clock }) };
}

const at = (day: string): Date => new Date(`${day}T12:00:00.000Z`);

/** A claim of a new user through `linkId` on `day`; gives the user id. */
export async function insertClaim(db: Db, partner: PartnerRow, c: { linkId: string | null; day: string; clickId?: string; state?: string }): Promise<string> {
  const userId = randomUUID();
  await db.insert(claims).values({
    tenantId: TENANT,
    inviterId: partner.ownerId,
    inviteeId: userId,
    linkToken: `tok-${userId.slice(0, 8)}`,
    partnerLinkId: c.linkId,
    clickId: c.clickId ?? null,
    state: c.state ?? 'confirmed',
    claimedAt: at(c.day),
  });
  return userId;
}

/** A `user.paid` fact of the user on `day`. */
export async function insertPaid(db: Db, partner: PartnerRow, userId: string, day: string, amountMinor: number, currency = 'USD'): Promise<void> {
  await db.insert(facts).values({ tenantId: TENANT, partnerId: partner.id, userId, kind: 'user.paid', subject: randomUUID(), payload: { amountMinor, currency }, createdAt: at(day) });
}

/** An earning `share` line of the partner for the user on `day`. */
export async function insertEarned(db: Db, partner: PartnerRow, userId: string, day: string, amountMinor: number, currency = 'USD'): Promise<void> {
  await db.insert(ledger).values({ tenantId: TENANT, partnerId: partner.id, kind: 'share', amountMinor, currency, userId, earnedAt: at(day), availableAt: at(day), paymentId: randomUUID() });
}

export interface CampaignsApp extends GrowthApp {
  rates: FakeRates;
  /** A request to the routes of `growth.mts` and the campaign twin routes. */
  request(path: string, init?: Call): Promise<Response>;
}

/** The app of `growth.mts` with the campaign tables, the fake rates bound to `CAMPAIGN_RATES` and the campaign twin routes. */
export async function campaignsApp(): Promise<CampaignsApp> {
  const t = await growthApp();
  const rates = new FakeRates();
  t.app.instance(CAMPAIGN_RATES, rates);
  const hono = buildHonoApp(t.app, [twinRoutes(t.app, { kind: PARTNER_KIND, module: 'partners' }, mountCampaignTwins)]);
  const request = async (path: string, init: Call = {}): Promise<Response> => {
    if (!path.includes('/campaigns')) return t.call(path, init);
    const headers = new Headers(init.jar?.headers());
    if (init.token !== undefined) headers.set('authorization', `Session ${init.token}`);
    if (init.json !== undefined) headers.set('content-type', 'application/json');
    const res = await hono.request(`https://${init.host ?? 'app.example.com'}${path}`, {
      method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
      headers,
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
    });
    return init.jar ? init.jar.take(res) : res;
  };
  return { ...t, rates, request };
}
