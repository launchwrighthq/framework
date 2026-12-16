import assert from 'node:assert/strict';
import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { STORAGE_SPEC_VERSION, type StorageDriver } from '../drivers/storage/contract.mts';
import { readText } from '../services/body.mts';

/** The error code of a failed call, or `ok` when the call resolved. */
async function outcome(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return 'ok';
  } catch (err) {
    assert.ok(err instanceof LaunchwrightError, `expected a LaunchwrightError, got ${String(err)}`);
    return err.code;
  }
}

/**
 * The contract suite of the put with `ifAbsent`. Every TS storage driver runs it:
 * `runContract(storageConditionalPutContract, () => new MyDriver(...))`. A driver with the
 * capability `conditionalPut` writes a key once, and a driver without it refuses the option.
 */
export const storageConditionalPutContract = defineContract<StorageDriver>(
  'storage.conditional-put',
  STORAGE_SPEC_VERSION,
  [
    {
      name: 'a put with ifAbsent writes a new key and refuses an existing one with storage.exists',
      async run(d) {
        if (!d.supports('conditionalPut')) return;
        await d.put('t1/lock.json', 'first', { ifAbsent: true, contentType: 'application/json' });
        assert.equal(await outcome(d.put('t1/lock.json', 'second', { ifAbsent: true })), 'storage.exists');
        assert.equal(await readText(await d.get('t1/lock.json')), 'first');
        await d.put('t1/lock.json', 'third');
        assert.equal(await readText(await d.get('t1/lock.json')), 'third');
      },
    },
    {
      name: 'a put with ifAbsent writes again after a delete',
      async run(d) {
        if (!d.supports('conditionalPut')) return;
        await d.put('t1/lock.json', 'first', { ifAbsent: true });
        await d.delete('t1/lock.json');
        await d.put('t1/lock.json', 'second', { ifAbsent: true });
        assert.equal(await readText(await d.get('t1/lock.json')), 'second');
      },
    },
    {
      name: 'two puts with ifAbsent at once let exactly one write',
      async run(d) {
        if (!d.supports('conditionalPut')) return;
        const results = await Promise.all(['a', 'b'].map((body) => outcome(d.put('t1/race.json', body, { ifAbsent: true }))));
        assert.deepEqual([...results].sort(), ['ok', 'storage.exists']);
        const winner = results[0] === 'ok' ? 'a' : 'b';
        assert.equal(await readText(await d.get('t1/race.json')), winner);
      },
    },
    {
      name: 'a driver without conditionalPut refuses ifAbsent and writes nothing',
      async run(d) {
        if (d.supports('conditionalPut')) return;
        assert.equal(await outcome(d.put('t1/lock.json', 'first', { ifAbsent: true })), 'storage.capability.missing');
        assert.equal(await d.head('t1/lock.json'), null);
      },
    },
  ],
  { casesFile: moduleFixture(import.meta.url, 'contract/conditional-put.cases.json') },
);
