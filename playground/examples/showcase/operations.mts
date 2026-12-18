// The operations of the showcase: webhook endpoints with deliveries, the review of some payout
// requests, more audit rows, and queue jobs in every state, with jobs that ended on the day before.
// The queue jobs come last: no worker runs after them, so each keeps its state.
import { randomBytes } from 'node:crypto';
import { APPROVALS } from '@launchwrighthq/approvals';
import { AUDIT } from '@launchwrighthq/audit';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type App, LaunchwrightError } from '@launchwrighthq/kernel';
import { jobs, QUEUE, type QueueDriver } from '@launchwrighthq/queue';
import { WEBHOOKS, type WebhookIo } from '@launchwrighthq/webhooks';
import { eq } from 'drizzle-orm';
import { ago, type ShowcaseClock } from './clock.mts';
import { pump } from './messages.mts';
import type { Person } from './people.mts';
import type { Staff } from './staff.mts';

const TENANT = DEFAULT_TENANT_ID;

/** The host of a webhook endpoint whose receiver answers 500, so its deliveries retry and fail. */
export const FAILING_HOST = 'failing.example.com';

/** The webhook IO of the showcase: no network; a receiver answers 200, or 500 on `FAILING_HOST`. */
export function showcaseWebhookIo(): WebhookIo {
  return {
    fetch: async (url) => new Response('{}', { status: new URL(String(url)).hostname === FAILING_HOST ? 500 : 200 }),
    lookup: async () => [{ address: '93.184.215.14', family: 4 }],
    now: () => Date.now(),
    random: () => 0.5,
  };
}

const ENDPOINTS = [
  { url: 'https://hooks.example.com/billing', events: ['payments.*'], description: 'Billing system' },
  { url: 'https://crm.example.com/webhooks/users', events: ['auth.user.created', 'auth.user.updated'], description: 'CRM sync' },
  { url: `https://${FAILING_HOST}/inbound`, events: ['*'], description: 'Legacy receiver' },
  { url: 'https://analytics.example.com/collect', events: ['broadcasts.*', 'notify.*'], description: 'Analytics export' },
  { url: 'https://partners.example.com/events', events: ['partners.*'], description: 'Partner portal', active: false },
] as const;

const EVENTS = ['payments.settled', 'auth.user.created', 'partners.payout.requested', 'broadcasts.campaign.done', 'payments.refunded'] as const;

export async function seedWebhooks(app: App, clock: ShowcaseClock, staff: Staff): Promise<void> {
  const webhooks = app.get(WEBHOOKS);
  for (const e of ENDPOINTS) await webhooks.createEndpoint(staff.owner, { url: e.url, events: [...e.events], description: e.description, active: !('active' in e) });
  for (let day = 12; day >= 0; day -= 1) {
    clock.at(ago(day, day % 5));
    const name = EVENTS[day % EVENTS.length] as string;
    await webhooks.publish(name, { id: `evt-${day}`, at: ago(day).toISOString() }, TENANT);
    await pump(app, clock);
  }
  clock.reset();
}

/** Approves two payout requests and rejects one; the rest wait for a review. */
export async function seedReviews(app: App, staff: Staff): Promise<void> {
  const approvals = app.get(APPROVALS);
  const waiting = await approvals.list(staff.owner, { state: 'pending', limit: 50 });
  const reviewer = staff.operators[2] ?? staff.owner;
  for (const [i, request] of waiting.slice(0, 3).entries()) {
    if (i === 2) await approvals.review(request.id, 'reject', reviewer, 'The wallet address does not match the contract.');
    // A payout on USDT TRC-20 records the hash of its transfer: 64 hex characters.
    else await approvals.review(request.id, 'approve', reviewer, undefined, { input: { txHash: randomBytes(32).toString('hex') } });
  }
}

/** Audit rows of operator work that has no service of its own in the showcase. */
export async function seedAudit(app: App, clock: ShowcaseClock, staff: Staff, people: readonly Person[]): Promise<void> {
  const audit = app.get(AUDIT);
  for (const [i, person] of people.slice(0, 16).entries()) {
    clock.at(ago(15 - i, i % 7));
    const actor = staff.operators[i % staff.operators.length] ?? staff.owner;
    const action = ['users.note', 'users.sign_out', 'users.export', 'users.block'][i % 4] as string;
    await audit.record({ actor, action, entity: 'auth.user', entityId: person.id, before: { status: 'active' }, after: { status: action === 'users.block' ? 'blocked' : 'active' }, tenantId: TENANT, reason: i % 3 === 0 ? 'Asked by the user' : null, ip: `198.51.100.${20 + i}` });
  }
  clock.reset();
}

type ControlledDriver = QueueDriver & { pause(id: string): Promise<void>; cancel(id: string): Promise<unknown> };

/** One job of `kind` in `state`, through the queue driver as a worker and an operator move it. Gives its id. */
async function jobIn(d: ControlledDriver, kind: string, state: string, n: number): Promise<string> {
  const id = await d.enqueue({ kind, payload: { item: n }, tenantId: TENANT, maxAttempts: state === 'dead' ? 1 : 5, ...(state === 'scheduled' ? { runAt: ago(-1, -n) } : {}) });
  await moveJob(d, id, kind, state, n);
  return id;
}

async function moveJob(d: ControlledDriver, id: string, kind: string, state: string, n: number): Promise<void> {
  if (state === 'queued' || state === 'scheduled') return;
  if (state === 'paused') return d.pause(id);
  if (state === 'cancelled') return void (await d.cancel(id));
  const owner = `showcase-worker-${n % 3}`;
  const [claimed] = await d.claim([kind], owner, 3_600_000, 1);
  if (claimed?.id !== id) throw new LaunchwrightError('showcase.queue', `The showcase claimed job ${claimed?.id ?? 'none'}, not job ${id} of kind ${kind}.`);
  if (state === 'succeeded') return d.complete(id, owner, '{"ok":true}');
  if (state === 'failed') return d.fail(id, 'Error: the receiver answered 503', ago(-0.01), owner);
  if (state === 'dead') return d.fail(id, 'Error: the template "receipt" has no text', undefined, owner);
  if (state === 'waiting') return d.suspend?.(id, `showcase.wait.${n}`, ago(-1), owner);
}

const JOB_STATES = ['succeeded', 'succeeded', 'running', 'failed', 'dead', 'waiting', 'cancelled', 'paused', 'scheduled', 'queued'] as const;
/** The jobs that ended on the day before, so the ended counts of the queue page have a prior period. */
const DAY_BEFORE = ['succeeded', 'succeeded', 'succeeded', 'succeeded', 'failed', 'failed', 'failed', 'failed', 'dead', 'dead'] as const;

/**
 * Moves the end time of a job to `at`. The queue driver stamps the database time, which the
 * showcase clock does not move, so this one typed update puts an ended job on the day before.
 */
async function endedAt(app: App, id: string, at: Date): Promise<void> {
  await app.get(DB).update(jobs).set({ updatedAt: at }).where(eq(jobs.id, id));
}

/** Forty jobs over the registered kinds: the jobs of the day before and the claimed states first, the queued ones last. */
export async function seedQueue(app: App): Promise<void> {
  const queue = app.get(QUEUE);
  const kinds = [...queue.jobs().keys()].slice(0, 6);
  if (kinds.length === 0) throw new LaunchwrightError('showcase.queue', 'The queue has no registered job kind to show.');
  const d = queue.driver() as ControlledDriver;
  let n = 0;
  for (const [i, state] of DAY_BEFORE.entries()) {
    await endedAt(app, await jobIn(d, kinds[n % kinds.length] as string, state, n), ago(1, 2 + i * 2));
    n += 1;
  }
  for (const state of JOB_STATES) {
    for (let k = 0; k < 3; k += 1) {
      await jobIn(d, kinds[(n + k) % kinds.length] as string, state, n);
      n += 1;
    }
  }
}
