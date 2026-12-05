import { dbProvider } from '@launchwrighthq/db';
import { BootError, CLOCK, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { PERMISSIONS, rbacProvider } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { describe, expect, it } from 'vitest';
import { WEBHOOKS, WEBHOOKS_IO, webhooksProvider, WebhookService } from '../../src/index.mts';
import { SEALED } from '../support/world.mts';

const quiet = jsonLogger({ write: () => undefined });
const providers = [dbProvider, queueProvider, secretsProvider, rbacProvider, webhooksProvider];
const base = {
  db: { driver: 'pglite' },
  queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false } },
  secrets: { default: 'fake', sealed: SEALED },
};

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('webhooksProvider', () => {
  it('binds WEBHOOKS and WEBHOOKS_IO and registers its leaves', async () => {
    const app = createApp({ providers, config: base, logger: quiet });
    await app.boot();
    expect(app.get(WEBHOOKS)).toBeInstanceOf(WebhookService);
    expect(app.get(WEBHOOKS_IO).fetch.name).toBeDefined();
    expect(app.get(PERMISSIONS).all()).toEqual(expect.arrayContaining(['webhooks.read', 'webhooks.write']));
    expect(app.bindings().find((b) => b.token === 'webhooks')).toMatchObject({ boundBy: 'webhooks', lifetime: 'singleton' });
    await app.shutdown();
  });

  it('reads the time of WEBHOOKS_IO from the CLOCK of the app', async () => {
    const clock = fakeClock('2026-06-07T08:09:10Z');
    const fixed = provider({ name: 'fixed-clock', register: (a) => a.instance(CLOCK, clock) });
    const app = createApp({ providers: [...providers, fixed], config: base, logger: quiet });
    await app.boot();
    expect(app.get(WEBHOOKS_IO).now()).toBe(clock.now());
    await app.shutdown();
  });

  it('keeps the prune schedule of one app when another app in the process shuts down', async () => {
    const first = createApp({ providers, config: base, logger: quiet });
    const second = createApp({ providers, config: base, logger: quiet });
    await first.boot();
    await second.boot();
    await first.shutdown();
    expect(registeredSchedules().map((s) => s.name)).toContain('webhooks.prune');
    await second.shutdown();
    expect(registeredSchedules().map((s) => s.name)).not.toContain('webhooks.prune');
  });

  it('fails boot with BootError that names secrets.sealed.key when the sealed box has no key', async () => {
    const app = createApp({ providers, config: { ...base, secrets: { default: 'fake' } }, env: 'production', logger: quiet });
    const error = await failure(app.boot());
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'webhooks.sealed', context: { module: 'webhooks', key: 'secrets.sealed.key', envFile: '.env.production' } });
    expect((error as Error).message).toContain('secrets.sealed.key');
    await app.shutdown();
  });

  it('fails with BootError that names the key for a bad config value', () => {
    const create = () => createApp({ providers, config: { ...base, webhooks: { maxAttempts: 0 } }, env: 'production', logger: quiet });
    expect(create).toThrow(BootError);
    expect(create).toThrow(expect.objectContaining({ context: expect.objectContaining({ key: 'webhooks.maxAttempts', envFile: '.env.production' }) }));
  });

  it('fails boot when the queue driver cannot delay a job', async () => {
    const app = createApp({ providers, config: { ...base, queue: { ...base.queue, default: 'sqs', drivers: { sqs: { queueUrl: 'https://sqs.eu-west-1.amazonaws.com/1/q.fifo', region: 'eu-west-1' } } } }, logger: quiet });
    const error = await failure(app.boot());
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'queue.capability', context: expect.objectContaining({ job: 'webhooks.deliver', capabilities: ['delay'] }) });
    await app.shutdown();
  });

  it('fails at createApp when the queue module is missing', () => {
    expect(() => createApp({ providers: [dbProvider, secretsProvider, rbacProvider, webhooksProvider], config: base, logger: quiet })).toThrow(
      expect.objectContaining({ code: 'kernel.provider.missing' }),
    );
  });
});
