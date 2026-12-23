import { registeredSchedules } from '@launchwrighthq/queue';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sha256 } from '../../../src/drivers/pixel/contract.mts';
import type { FakePixel } from '../../../src/drivers/pixel/fake.mts';
import { RETENTION_CRON, RETENTION_TASK } from '../../../src/jobs/retention.job.mts';
import { links } from '../../../src/schema.mts';
import { webhooksTransport } from '../../../src/services/integrations-provider.mts';
import { PARTNER_BROWSER_IDS, PARTNER_DELIVERIES, PARTNER_INTEGRATIONS, PIXEL_DRIVERS } from '../../../src/services/integrations-tokens.mts';
import { PARTNER_FACTS } from '../../../src/services/registries-tokens.mts';
import { insertLink } from '../../support/integrations.mts';
import { type IntegrationsApp, integrationsApp, TENANT } from '../../support/integrations-app.mts';
import * as webhooks from '@launchwrighthq/webhooks';
import { createApp } from '@launchwrighthq/kernel';

const POSTBACK = { method: 'POST' as const, url: 'https://track.example/pb', body: '{}', secret: 'lwpb_test', event: 'user.registered', deliveryId: 'd-1' };

/** The transport over a fetch that gives `res`. */
function transportOf(res: () => Response) {
  const app = createApp({ providers: [], config: {}, env: 'test' });
  app.instance(webhooks.WEBHOOKS_IO, { fetch: () => Promise.resolve(res()), lookup: undefined, now: () => 1_765_706_400_000 } as never);
  return webhooksTransport(webhooks as unknown as Parameters<typeof webhooksTransport>[0], app);
}

/** A body that gives `text`, then fails as a body does when the timeout ends it. */
const stalled = (text: string): ReadableStream<Uint8Array> => {
  let sent = false;
  return new ReadableStream({
    pull(c) {
      if (sent) c.error(new DOMException('The operation timed out.', 'TimeoutError'));
      else c.enqueue(new TextEncoder().encode(text));
      sent = true;
    },
  });
};

describe('webhooksTransport', () => {
  it('counts a body that stalls after a 200 as delivered and keeps what arrived', async () => {
    const out = await transportOf(() => new Response(stalled('par'), { status: 200 })).send(POSTBACK);
    expect(out).toMatchObject({ kind: 'delivered', status: 200, response: { body: 'par' } });
  });

  it('retries a body that stalls after a 503', async () => {
    expect(await transportOf(() => new Response(stalled(''), { status: 503 })).send(POSTBACK)).toMatchObject({ kind: 'retry', status: 503 });
  });
});

describe('bootIntegrations', () => {
  let t: IntegrationsApp;
  beforeEach(async () => {
    t = await integrationsApp();
  });
  afterEach(async () => {
    await t.close();
  });

  it('runs the clean-up of the delivery log on a cron schedule', () => {
    expect(registeredSchedules().find((s) => s.name === RETENTION_TASK)).toMatchObject({ cron: RETENTION_CRON, def: { kind: RETENTION_TASK } });
  });

  it('gives a pixel event the browser ids of the user and the page address of the link', async () => {
    const { partner } = await t.owner();
    const [link] = await t.db.select().from(links).where(eq(links.id, await insertLink(t.db, partner)));
    await t.app.get(PARTNER_INTEGRATIONS).create(partner, { type: 'meta', name: 'Meta', allLinks: true, settings: { pixelId: '123456789012345' }, credential: 'meta-token' }, { userId: partner.ownerId, tenantId: TENANT });
    const userId = crypto.randomUUID();
    await t.app.get(PARTNER_BROWSER_IDS).record(TENANT, crypto.randomUUID(), userId, { fbp: 'fb.1.1.1', fbc: 'fb.1.1.other' });
    await t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId, linkId: link!.id, kind: 'user.registered', payload: { params: { fbc: 'fb.1.1.arrival' } } });
    await t.app.get(PARTNER_DELIVERIES).attempt(t.queue.jobs[0]!.deliveryId);
    const [call] = (t.app.get(PIXEL_DRIVERS).meta as FakePixel).calls;
    // The click of the arrival brought the user to this partner, so it wins over the stored one.
    expect(call?.event.identity).toEqual({ externalId: sha256(userId), clickIds: { fbp: 'fb.1.1.1', fbc: 'fb.1.1.arrival' } });
    expect(call?.event.sourceUrl).toContain(link!.token);
  });
});
