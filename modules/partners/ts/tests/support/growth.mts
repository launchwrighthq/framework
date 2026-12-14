// A test app of the links, facts and goals part of `partners`: the app of `app.mts` and a sample
// product (`podcasts`) that registers one entry in each registry. A visitor helper captures a link
// and signs a user up through it.
import { randomBytes } from 'node:crypto';
import { AUTH, AUTH_METHODS, type FakeMethod, VISITORS } from '@launchwrighthq/auth';
import { type App, type Clock, provider, z } from '@launchwrighthq/kernel';
import { REFERRAL_CAPTURE } from '@launchwrighthq/referrals';
import type { LinkRow, PartnerRow } from '../../src/schema.mts';
import { CONTENT_TARGETS, FUNNELS, OFFER_KINDS, PARTNER_LINKS, USER_COLUMNS } from '../../src/services/registries-tokens.mts';
import { APP_HOST, type PartnersApp, partnersApp, SYSTEM, TENANT } from './app.mts';

export { APP_HOST, PARTNER_HOST, SYSTEM, TENANT } from './app.mts';

/** The items of the sample content target `podcast`. */
export const PODCASTS = [
  { key: 'p1', title: 'Night Shift', art: null },
  { key: 'p2', title: 'Long Road', art: null },
];

/** The sample product: a content target, an offer, a funnel and a user column, with no framework word. */
export function registerPodcasts(app: App): void {
  app.get(CONTENT_TARGETS).register({
    name: 'podcast',
    label: 'Podcast',
    position: { label: 'Second', max: 7200 },
    search: async (_ctx, q) => PODCASTS.filter((p) => p.title.toLowerCase().includes(q.toLowerCase())),
    describe: async (_ctx, key) => PODCASTS.find((p) => p.key === key) ?? null,
    consumed: async () => 2,
    completed: async () => 1,
  });
  app.get(OFFER_KINDS).register({ name: 'free_month', label: 'Free month', fields: z.object({ days: z.number().int().min(1).max(31) }), needsTarget: false, claim: async () => undefined });
  app.get(FUNNELS).register({ name: 'listening', label: 'Listening', steps: [{ key: 'started', label: 'Started', kinds: ['content.started_first'] }] });
  app.get(USER_COLUMNS).register({ name: 'episodes', label: 'Episodes', read: async (_ctx, ids) => new Map(ids.map((id) => [id, 3])) });
}

export interface GrowthApp extends PartnersApp {
  /** A direct link of the partner, made through the service. */
  link(partner: PartnerRow, name?: string): Promise<LinkRow>;
  /** A visitor that arrived through `url` on the web: the capture of `referrals` holds its referral. */
  arrive(url: string): Promise<{ id: string; cookie: string }>;
  /** Signs a user up with the visitor cookie, so the claim hook of `referrals` runs. */
  join(subject: string, cookie?: string): Promise<string>;
}

let seq = 0;

export async function growthApp(opts: { clock?: Clock; partners?: Record<string, unknown>; product?: boolean } = {}): Promise<GrowthApp> {
  const product = provider({ name: 'podcasts', requires: ['partners'], register: registerPodcasts });
  const base = await partnersApp({ ...opts, ...(opts.product !== false ? { providers: [product] } : {}) });
  const app = base.app;
  return {
    ...base,
    link: (partner, name) => app.get(PARTNER_LINKS).create(partner, { name: name ?? `Link ${(seq += 1)}` }, { ...SYSTEM, userId: partner.ownerId }),
    async arrive(url) {
      const cookie = randomBytes(32).toString('base64url');
      const row = await app.get(VISITORS).touch(TENANT, cookie);
      await app.get(REFERRAL_CAPTURE).capture(TENANT, row.id, { kind: 'web', url });
      return { id: row.id, cookie };
    },
    async join(subject, cookie) {
      const token = (app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject });
      const origin = `https://${APP_HOST}`;
      const req = { tenantId: TENANT, locale: 'en', origin, linkUrl: `${origin}/l/{token}`, callbackUrl: `${origin}/cb`, place: {}, ...(cookie !== undefined ? { visitorCookie: cookie } : {}) };
      return (await app.get(AUTH).signIn('fake', { token }, req)).user.id;
    },
  };
}
