import { inspect } from 'node:util';
import { SEALED_BOX } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { endpoints, lwSignature, secretAad, verifyInbound } from '../../../src/index.mts';
import { recordingWorld, SYSTEM_A, TENANT_A, type World } from '../../support/world.mts';

const worlds: World[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.app.shutdown();
});

async function start(webhooks: Record<string, unknown> = {}) {
  const w = await recordingWorld(() => new Response(null, { status: 200 }), webhooks);
  worlds.push(w);
  return w;
}

describe('WebhookEndpoints with webhooks.secretPrefix', () => {
  it('makes and rotates secrets with the configured prefix', async () => {
    const w = await start({ secretPrefix: 'whsec_' });
    const { endpoint, secret } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const rotated = await w.webhooks.rotateSecret(SYSTEM_A, endpoint.id);
    expect([secret, rotated]).toEqual([expect.stringMatching(/^whsec_[A-Za-z0-9_-]{43}$/), expect.stringMatching(/^whsec_[A-Za-z0-9_-]{43}$/)]);
    expect(rotated).not.toBe(secret);
  });
});

describe('WebhookEndpoints with a secret of the caller', () => {
  const FIRST = 'customer-key-0123456789-abcdefghij';
  const SECOND = 'customer-key-9876543210-abcdefghij';
  const input = { url: 'https://hooks.example/in', events: ['*'] };

  it('signs with the given secret at create and after a rotate, and keeps it sealed', async () => {
    const w = await start();
    const { endpoint, secret } = await w.webhooks.createEndpoint(SYSTEM_A, { ...input, secret: FIRST });
    expect(secret).toBe(FIRST);
    expect(JSON.stringify(endpoint)).not.toContain(FIRST);
    const verified = async (key: string) => {
      await w.webhooks.publish('order.paid', {}, TENANT_A);
      await w.runJobs();
      const call = w.fetch.calls.at(-1)!;
      return verifyInbound(new TextEncoder().encode(call.body), call.headers, lwSignature(key), { now: w.io.time }).json();
    };
    expect(await verified(FIRST)).toMatchObject({ type: 'order.paid' });
    expect(await w.webhooks.rotateSecret(SYSTEM_A, endpoint.id, { secret: SECOND })).toBe(SECOND);
    expect(await verified(SECOND)).toMatchObject({ type: 'order.paid' });
    const [row] = await w.db.select().from(endpoints);
    expect(row?.secret).not.toContain(SECOND);
    expect(w.app.get(SEALED_BOX).open(row!.secret, secretAad(endpoint.id))).toBe(SECOND);
  });

  it('keeps the given secret in a rotate on the transaction of the caller', async () => {
    const w = await start();
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, input);
    expect(await w.db.transaction((tx) => w.webhooks.rotateSecret(SYSTEM_A, endpoint.id, { tx, secret: SECOND }))).toBe(SECOND);
  });

  it.each(['k'.repeat(31), 'x'.repeat(257), 'customer key 0123456789 abcdefghij', 'customer-key-0123456789-abcdefghij\n'])('refuses the secret %j and does not name it', async (bad) => {
    const w = await start();
    const { endpoint, secret } = await w.webhooks.createEndpoint(SYSTEM_A, input);
    for (const call of [() => w.webhooks.createEndpoint(SYSTEM_A, { ...input, secret: bad }), () => w.webhooks.rotateSecret(SYSTEM_A, endpoint.id, { secret: bad })]) {
      const error = await call().then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toMatchObject({ code: 'webhooks.endpoint.invalid', context: { issues: ['secret'] } });
      expect(inspect(error, { depth: 10 })).not.toContain(bad.trim());
    }
    const [row] = await w.db.select().from(endpoints);
    expect(w.app.get(SEALED_BOX).open(row!.secret, secretAad(endpoint.id))).toBe(secret);
  });
});

describe('WebhookEndpoints.updateEndpoint with disabledReason', () => {
  it('marks the endpoint off with the reason and the time', async () => {
    const w = await start();
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const off = await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false, disabledReason: 'account' });
    expect(off).toMatchObject({ active: false, disabledReason: 'account' });
    expect(off.disabledAt?.getTime()).toBe(w.io.time);
    expect(await w.webhooks.publish('order.paid', {}, TENANT_A)).toEqual([]);
    expect(await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: true })).toMatchObject({ active: true, disabledAt: null, disabledReason: null });
  });

  it('marks only the time for a null reason, and active true clears it', async () => {
    const w = await start();
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const off = await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false, disabledReason: null });
    expect(off).toMatchObject({ active: false, disabledReason: null });
    expect(off.disabledAt?.getTime()).toBe(w.io.time);
    expect(await w.webhooks.publish('order.paid', {}, TENANT_A)).toEqual([]);
    expect(await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: true })).toMatchObject({ active: true, disabledAt: null, disabledReason: null });
    await expect(w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { disabledReason: null })).rejects.toThrow(expect.objectContaining({ code: 'webhooks.endpoint.invalid' }));
  });

  it('leaves the mark empty for active false without a reason', async () => {
    const w = await start();
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    expect(await w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false })).toMatchObject({ active: false, disabledAt: null, disabledReason: null });
  });

  it('refuses a reason without active false or longer than 64 characters', async () => {
    const w = await start();
    const { endpoint } = await w.webhooks.createEndpoint(SYSTEM_A, { url: 'https://hooks.example/in', events: ['*'] });
    const invalid = expect.objectContaining({ code: 'webhooks.endpoint.invalid' });
    await expect(w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { disabledReason: 'account' })).rejects.toThrow(invalid);
    await expect(w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: true, disabledReason: 'account' })).rejects.toThrow(invalid);
    await expect(w.webhooks.updateEndpoint(SYSTEM_A, endpoint.id, { active: false, disabledReason: 'x'.repeat(65) })).rejects.toThrow(invalid);
    expect(await w.webhooks.getEndpoint(SYSTEM_A, endpoint.id)).toMatchObject({ active: true, disabledReason: null });
  });
});
