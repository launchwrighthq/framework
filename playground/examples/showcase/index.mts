// The showcase seed of the example apps: every console page and client screen gets sample data
// through the services of its module. It lives beside the example server, not under
// packages/db/seeds: a seed there gets only the database, and these steps need the booted app.
import { ACQUISITIONS, AUDIENCE } from '@launchwrighthq/audience';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type App, provider, type Provider } from '@launchwrighthq/kernel';
import { REFERRAL_LINKS, REFERRAL_RATES } from '@launchwrighthq/referrals';
import { WEBHOOKS_IO } from '@launchwrighthq/webhooks';
import { clockProvider, type ShowcaseClock, showcaseClock } from './clock.mts';
import { seedGpu } from './gpu.mts';
import { seedCampaigns } from './messages.mts';
import { seedPartners, seedPayments } from './money.mts';
import { seedNotes } from './notes.mts';
import { seedAudit, seedQueue, seedReviews, seedWebhooks, showcaseWebhookIo } from './operations.mts';
import { type Person, seedPeople } from './people.mts';
import { beatHistory, beatOnline, seedAbtests, seedBots, seedDomains, seedLlm, seedModals, seedTenants } from './platform.mts';
import { seedUserbots } from './userbots.mts';
import { seedApiKeys, seedSettings, seedStaff, type Staff } from './staff.mts';

export { BEAT_TTL_MS, beatOnline } from './platform.mts';

export interface Showcase {
  people: Person[];
  staff: Staff;
}

/** The providers that the showcase needs at boot: its clock, and webhook IO without network. */
export function showcaseProviders(clock: ShowcaseClock = showcaseClock()): { clock: ShowcaseClock; providers: Provider[] } {
  const io = provider({ name: 'showcase-webhooks-io', requires: ['webhooks'], register: (app) => app.singleton(WEBHOOKS_IO, () => showcaseWebhookIo()) });
  return { clock, providers: [clockProvider(clock), io] };
}

/** The referral link of a person, as a landing URL. */
async function inviteUrl(app: App, inviterId: string): Promise<string> {
  const link = await app.get(REFERRAL_LINKS).getOrCreate(DEFAULT_TENANT_ID, inviterId);
  return `https://playground.test/?ref=${link.token}`;
}

/** One rate change of the owner, so the Rates tab of the Referrals page shows a history row. */
async function seedRateChange(app: App, staff: Staff): Promise<void> {
  await app.get(REFERRAL_RATES).set(DEFAULT_TENANT_ID, [1200, 600], { actorId: staff.owner.userId, reason: 'Higher rates for the spring promotion' });
}

/**
 * Seeds every module. A worker runs the due jobs of the webhook and campaign steps; the campaigns
 * come after the webhooks, so the campaign that is still sending keeps its jobs. The queue jobs
 * come last, and no worker runs after them.
 */
export async function seedShowcase(app: App, clock: ShowcaseClock): Promise<Showcase> {
  const staff = await seedStaff(app, clock);
  const people = await seedPeople(app, clock, (id) => inviteUrl(app, id));
  await seedTenants(app, clock);
  await seedDomains(app, clock);
  await seedApiKeys(app, staff);
  await seedSettings(app, staff);
  await seedGpu(app, staff);
  await seedPayments(app, clock, people);
  await seedPartners(app, clock);
  await seedReviews(app, staff);
  await seedWebhooks(app, clock, staff);
  await seedCampaigns(app, clock, staff);
  await seedBots(app);
  await seedUserbots(app, clock, staff);
  await seedLlm(app, people);
  await seedAbtests(app, people);
  await seedModals(app, people);
  await seedNotes(app);
  await seedRateChange(app, staff);
  await seedAudit(app, clock, staff, people);
  await app.get(ACQUISITIONS).backfill();
  await app.get(AUDIENCE).refreshSnapshots();
  await seedQueue(app);
  await beatHistory(app, clock, people);
  await beatOnline(app, people, staff);
  return { people, staff };
}
