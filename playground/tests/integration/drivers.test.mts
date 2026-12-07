// Each driver that the playground config picks passes the contract suite of its kind, as the
// booted app builds it (the suites of every driver run in each module's own tests and in the gate).
// The mail, storage, queue and cache drivers change through config only, and the same calls work.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { CACHE } from '@launchwrighthq/cache';
import { cacheContract } from '@launchwrighthq/cache/testing';
import { CONFIG, type Driver, z } from '@launchwrighthq/kernel';
import { runContract } from '@launchwrighthq/kernel/testing';
import { MAIL } from '@launchwrighthq/mail';
import { transportContract } from '@launchwrighthq/mail/testing';
import { type ProxyConfig, ProxyProfiles } from '@launchwrighthq/proxy';
import { proxyContract } from '@launchwrighthq/proxy/testing';
import { job, QUEUE } from '@launchwrighthq/queue';
import { queueContract } from '@launchwrighthq/queue/testing';
import { SECRETS, SecretsManager } from '@launchwrighthq/secrets';
import { STORE_SEED, storeContract } from '@launchwrighthq/secrets/testing';
import { STORAGE, StorageManager } from '@launchwrighthq/storage';
import { storageContract } from '@launchwrighthq/storage/testing';
import { TUNNEL } from '@launchwrighthq/tunnel';
import { tunnelContract } from '@launchwrighthq/tunnel/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Booted, bootPlayground, configWith } from '../support/playground.mts';

let booted: Booted;
beforeAll(async () => {
  booted = await bootPlayground();
});
afterAll(async () => booted?.app.shutdown());

/** The default driver of a manager in the booted playground. */
function picked<D extends Driver>(get: () => { driver(name?: string): D }): () => D {
  return () => get().driver();
}

describe('contract suites on the drivers the playground picks', () => {
  runContract(cacheContract, picked(() => booted.app.get(CACHE)));
  // A suite that needs an empty or a seeded store gets a new manager over the picked driver.
  runContract(storageContract, () => {
    const cfg = booted.app.get(CONFIG).section<{ default: string; drivers: Record<string, Record<string, unknown>> }>('storage');
    const root = mkdtempSync(join(tmpdir(), 'lw-playground-storage-'));
    return new StorageManager({ ...cfg, drivers: { ...cfg.drivers, [cfg.default]: { ...cfg.drivers[cfg.default], root } } } as never, booted.app).driver();
  });
  runContract(transportContract, picked(() => booted.app.get(MAIL)));
  runContract(queueContract, picked(() => booted.app.get(QUEUE)));
  runContract(storeContract, () => {
    const cfg = booted.app.get(CONFIG).section<{ default: string }>('secrets');
    const name = booted.app.get(SECRETS).driver().name;
    if (name !== cfg.default) throw new Error(`the playground picks the secrets driver ${name}, and the config names ${cfg.default}`);
    return new SecretsManager({ default: cfg.default, drivers: { [cfg.default]: { values: { ...STORE_SEED } } } } as never, booted.app).driver();
  });
  runContract(tunnelContract, picked(() => booted.app.get(TUNNEL)));
  // A case sees the sticky leases of the cases before it on a shared driver, so each case gets a
  // new driver of the `fake` profile that the playground config declares.
  runContract(proxyContract, () => new ProxyProfiles(booted.app.get(CONFIG).section<ProxyConfig>('proxy').profiles).get('fake'));
});

const ping = job({ kind: 'playground.ping', schema: z.object({ n: z.number().int() }), async handle() {} });

/** The same calls on each of the four kinds, whatever driver the config picks. */
async function exercise(b: Booted): Promise<Record<string, string>> {
  const mail = b.app.get(MAIL).driver();
  const sent = await mail.send({ to: 'user@playground.test', subject: 'Hello', text: 'Hello.' });
  expect(sent.messageId).toBeTruthy();
  const cache = b.app.get(CACHE).driver();
  await cache.set('swap', { ok: true });
  expect(await cache.get('swap')).toEqual({ ok: true });
  const storage = b.app.get(STORAGE).driver();
  await storage.put('swap/a.txt', Buffer.from('abc'), { contentType: 'text/plain' });
  const body = await storage.get('swap/a.txt');
  expect(body).not.toBeNull();
  const chunks: Buffer[] = [];
  for await (const chunk of body as Readable) chunks.push(Buffer.from(chunk as Buffer));
  expect(Buffer.concat(chunks).toString()).toBe('abc');
  const queue = b.app.get(QUEUE);
  queue.register(ping);
  expect(await queue.dispatch(ping, { n: 1 })).toBeTruthy();
  return { mail: mail.name, cache: cache.name, storage: storage.name, queue: queue.driver().name };
}

describe('driver swap through config only', () => {
  it('runs the same calls on the local drivers and on the swapped drivers', async () => {
    const local = await exercise(booted);
    const config = configWith((c) => {
      c.drivers['local'] = { ...c.drivers['local'], mail: 'log', cache: 'fake', storage: 'fake', queue: 'fake' };
    });
    const swapped = await bootPlayground({ config });
    try {
      const other = await exercise(swapped);
      for (const kind of ['mail', 'cache', 'storage', 'queue']) expect(other[kind], kind).not.toBe(local[kind]);
    } finally {
      await swapped.app.shutdown();
    }
  });
});
