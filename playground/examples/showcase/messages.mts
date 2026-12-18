// The messages of the showcase: broadcast campaigns in every state, sent to the people in the
// in-app inbox, which gives the notification deliveries and their rates.
import { BROADCASTS } from '@launchwrighthq/broadcasts';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import type { App } from '@launchwrighthq/kernel';
import { OUTBOX, QUEUE } from '@launchwrighthq/queue';
import { ago, type ShowcaseClock } from './clock.mts';
import type { Staff } from './staff.mts';

const TENANT = DEFAULT_TENANT_ID;

/**
 * Each campaign with its text and what happens to it; `daysAgo` is the send day. Four campaigns
 * reach every person: on PGlite one in-app delivery takes about 0.14 s, so more would slow the boot.
 */
const CAMPAIGNS = [
  { name: 'Welcome series', text: 'Welcome aboard. Here are three things to try first.', end: 'done', daysAgo: 27 },
  { name: 'Spring release', text: 'The spring release is out: faster search and new filters.', end: 'done', daysAgo: 24 },
  { name: 'Weekly digest 1', text: 'Your week in review: five picks for you.', end: 'done', daysAgo: 21 },
  { name: 'Survey invite', text: 'Tell us how we are doing. It takes two minutes.', end: 'draft', daysAgo: 18 },
  { name: 'Weekly digest 2', text: 'Your week in review: new collections are live.', end: 'done', daysAgo: 14 },
  { name: 'Annual plan offer', text: 'Save 30 percent with the annual plan this week.', end: 'sending', daysAgo: 0 },
  { name: 'Weekly digest 3', text: 'Your week in review: the most saved items.', end: 'draft', daysAgo: 7 },
  { name: 'Maintenance notice', text: 'A short maintenance window is planned for Sunday.', end: 'cancelled', daysAgo: 5 },
  { name: 'Referral bonus', text: 'Invite a friend and you both get a free week.', end: 'paused', daysAgo: 2 },
  { name: 'Holiday hours', text: 'Support answers within one day over the holidays.', end: 'scheduled', daysAgo: -3 },
  { name: 'Product tips', text: 'Three short tips to get more from your plan.', end: 'draft', daysAgo: 0 },
  { name: 'Weekly digest 4', text: 'Your week in review: new this week.', end: 'draft', daysAgo: 0 },
] as const;

/** The job kinds that carry the showcase data. A maintenance job, such as `queue.retention`, enqueues itself again at once. */
const PUMPED = ['broadcasts.expand', 'notify.route', 'notify.deliver', 'webhooks.deliver', 'partners.deliver'];

/**
 * Relays the outbox and runs the due jobs of the showcase kinds until neither has work, 60 rounds
 * at most, on the real time: a delivery job that meets a clock in the past sets itself due again.
 */
export async function pump(app: App, clock: ShowcaseClock): Promise<void> {
  clock.reset();
  const outbox = app.get(OUTBOX);
  const worker = app.get(QUEUE).worker({ scheduler: false, concurrency: 16, kinds: PUMPED });
  for (let i = 0; i < 60; i += 1) {
    const relayed = await outbox.relay();
    if ((await worker.runOnce()) === 0 && relayed === 0) return;
  }
}

export async function seedCampaigns(app: App, clock: ShowcaseClock, staff: Staff): Promise<void> {
  const broadcasts = app.get(BROADCASTS);
  for (const c of CAMPAIGNS) {
    clock.at(ago(Math.max(c.daysAgo, 0) + 1));
    const row = await broadcasts.create(TENANT, { name: c.name, channels: ['in-app'], audience: { criteria: {} }, words: { fallback: 'en', byLocale: { en: { text: c.text } } }, createdBy: staff.owner.userId });
    if (c.end === 'draft') continue;
    if (c.end === 'scheduled') {
      clock.reset();
      await broadcasts.send(TENANT, row.id, { at: ago(c.daysAgo) });
      continue;
    }
    clock.at(ago(c.daysAgo));
    await broadcasts.send(TENANT, row.id);
    if (c.end === 'paused') await broadcasts.pause(TENANT, row.id);
    if (c.end === 'cancelled') await broadcasts.cancel(TENANT, row.id);
    if (c.end === 'done') {
      await pump(app, clock);
      await broadcasts.finishIfDone(row.id);
    }
  }
  clock.reset();
}
