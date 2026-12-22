// The rows of scope `environment`: two environments on one database keep their own values.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { configOverrides, ConfigService, defineConfigRegistry, exportConfigDocument, mergeConfigRegistries, pythonConfigRegistry } from '../../../src/index.mts';
import { createTestConfig } from '../../../src/testing/index.mts';
import { DAILY_FAMILY, DAILY_KEY, dailyEntry } from '../../support/python-document.mts';

const SIZE = 'fleet.size';
const REGION = 'fleet.region';
const tsKeys = defineConfigRegistry(
  z.object({
    fleet: z.object({
      size: z.number().int().describe('The fleet size').meta({ scopes: ['environment'] }),
      region: z.string().describe('The fleet region'),
    }),
  }),
  { fleet: { size: 1, region: 'eu' } },
);
const registry = mergeConfigRegistries(tsKeys, pythonConfigRegistry(tsKeys, { version: 1, entries: [dailyEntry] }));

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

async function setup(environment = 'staging') {
  const t = await createTestConfig(registry, { machineId: 'm1', environment });
  closers.push(t.close);
  return t;
}

const refusal = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => undefined,
    (error: unknown) => error,
  );

describe('ConfigService environment rows', () => {
  it('keeps the value of one environment out of the reads of another one', async () => {
    const { db, config } = await setup('staging');
    const production = new ConfigService({ db, registry, machineId: 'm2', environment: 'production', refreshMs: 0 });
    closers.push(() => production.stop());
    await config.set(SIZE, 2, 'ann', 'every environment');
    await config.set(SIZE, 4, 'ann', 'pilot', { scope: 'environment' });
    await production.start();
    expect([config.get(SIZE), production.get(SIZE)]).toEqual([4, 2]);
    await production.set(SIZE, 8, 'ann', 'launch', { scope: 'environment' });
    await config.refresh();
    expect([config.get(SIZE), production.get(SIZE)]).toEqual([4, 8]);
  });

  it('reads and writes the environment that the caller names', async () => {
    const { config } = await setup('staging');
    await config.set(SIZE, 8, 'ann', 'launch', { scope: 'environment', scopeId: 'production' });
    expect(config.get(SIZE)).toBe(1);
    expect(config.forScope({ environment: 'production' }).get(SIZE)).toBe(8);
    expect(config.get(SIZE, { scopeIds: { environment: 'production' } })).toBe(8);
    expect(await config.reset(SIZE, 'ann', 'undo', { scope: 'environment' })).toBe(false);
    expect(await config.reset(SIZE, 'ann', 'undo', { scope: 'environment', scopeId: 'production' })).toBe(true);
  });

  it('puts the environment row between the machine row and the global row', async () => {
    const { config } = await setup();
    await config.set(SIZE, 2, 'ann', 'global');
    await config.set(SIZE, 4, 'ann', 'pilot', { scope: 'environment' });
    expect(config.list().find((r) => r.key === SIZE)).toMatchObject({ value: 4, source: 'environment' });
    await config.set(SIZE, 9, 'ann', 'this machine', { scope: 'machine' });
    expect(config.get(SIZE)).toBe(9);
  });

  it('refuses a write without an environment and a key that takes no environment row', async () => {
    const { db, config } = await setup();
    const unnamed = new ConfigService({ db, registry, machineId: 'm3', refreshMs: 0 });
    closers.push(() => unnamed.stop());
    expect(await refusal(unnamed.set(SIZE, 4, 'ann', 'r', { scope: 'environment' }))).toMatchObject({ code: 'config.scope.invalid' });
    expect(await refusal(config.set(REGION, 'us', 'ann', 'r', { scope: 'environment' }))).toMatchObject({ code: 'config.scope.denied' });
  });

  it('describes the environment of the read only for a key that takes it', async () => {
    const { config } = await setup('staging');
    const environments = (scopeIds?: Record<string, string>) => Object.fromEntries(config.describe({ scopeIds }).map((f) => [f.key, f.environment]));
    expect(environments()).toEqual({ [REGION]: undefined, [SIZE]: 'staging', [DAILY_FAMILY]: 'staging' });
    expect(environments({ environment: 'production' })).toMatchObject({ [SIZE]: 'production' });
  });

  it('describes an anyOf family with a null branch as nullable JSON', async () => {
    const { config } = await setup();
    await config.set(DAILY_KEY, 'none', 'ann', 'no limit', { scope: 'environment' });
    expect(config.describe().find((f) => f.key === DAILY_KEY)).toMatchObject({ type: 'json', nullable: true, family: DAILY_FAMILY, effective: 'none', source: 'environment' });
  });

  it('exports the scope in the scopes of the document entry', () => {
    const entries = exportConfigDocument(tsKeys).entries;
    expect(entries.find((e) => e.key === SIZE)).toMatchObject({ scope: 'global', scopes: ['environment'] });
    expect(entries.find((e) => e.key === REGION)).not.toHaveProperty('scopes');
  });
});

describe('ConfigService guards', () => {
  const tooLarge = (): LaunchwrightError => new LaunchwrightError('fleet.size.total', 'The fleet is too large.', { context: { most: 5 } });

  it('rolls a refused set back with its audit row and its event', async () => {
    const { config } = await setup();
    const events: string[] = [];
    config.useChangeEvents(async (_tx, change) => {
      events.push(change.key);
    });
    config.guard('fleet.', async (change) => {
      if (Number(change.newValue) > 5) throw tooLarge();
    });
    await config.set(SIZE, 5, 'ann', 'fits');
    const error = await refusal(config.set(SIZE, 6, 'ann', 'too many'));
    expect(error).toMatchObject({ code: 'fleet.size.total', message: 'The fleet is too large.', context: { most: 5, key: SIZE, guard: 'fleet.' } });
    await config.refresh();
    expect(config.get(SIZE)).toBe(5);
    expect((await config.history(SIZE)).map((r) => r.reason)).toEqual(['fits']);
    expect(events).toEqual([SIZE]);
  });

  it('rolls a refused reset back with its audit row', async () => {
    const { config } = await setup();
    await config.set(SIZE, 5, 'ann', 'fits');
    config.guard('fleet.', async (change) => {
      if (change.reset) throw tooLarge();
    });
    expect(await refusal(config.reset(SIZE, 'ann', 'undo'))).toMatchObject({ code: 'fleet.size.total' });
    await config.refresh();
    expect(config.get(SIZE)).toBe(5);
    expect(await config.history(SIZE)).toHaveLength(1);
  });

  it('gives the guard a transaction that holds the change', async () => {
    const { config } = await setup();
    const seen: unknown[] = [];
    config.guard('fleet.', async (change, { tx }) => {
      seen.push(change.scopeId, await tx.select({ key: configOverrides.key, value: configOverrides.value }).from(configOverrides));
    });
    await config.set(SIZE, 4, 'ann', 'pilot', { scope: 'environment' });
    expect(seen).toEqual(['staging', [{ key: SIZE, value: 4 }]]);
  });

  it('runs no guard for a key outside its prefix or a reset without a row', async () => {
    const { config } = await setup();
    config.guard('gpu.', () => Promise.reject(tooLarge()));
    await config.set(SIZE, 4, 'ann', 'other prefix');
    expect(config.get(SIZE)).toBe(4);
    expect(await config.reset(DAILY_KEY, 'ann', 'no row')).toBe(false);
  });

  it('checks a write in the transaction of the caller', async () => {
    const { db, config } = await setup();
    config.guard('fleet.', () => Promise.reject(tooLarge()));
    expect(await refusal(db.transaction((tx) => config.set(SIZE, 6, 'ann', 'r', { tx })))).toMatchObject({ context: { guard: 'fleet.' } });
    await config.refresh();
    expect(config.get(SIZE)).toBe(1);
  });

  it('lets an error that is no LaunchwrightError through unchanged', async () => {
    const { config } = await setup();
    const fault = new TypeError('broken guard');
    config.guard('fleet.', () => Promise.reject(fault));
    expect(await refusal(config.set(SIZE, 6, 'ann', 'r'))).toBe(fault);
  });
});
