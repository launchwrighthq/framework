import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { STORAGE_SPEC_VERSION, type ObjectInfo, type StorageDriver } from '../drivers/storage/contract.mts';
import { readText } from '../services/body.mts';

const CAPABILITIES = new Set(['presign', 'multipart', 'copyServerSide', 'stream', 'conditionalPut']);

async function collect(items: AsyncIterable<ObjectInfo>): Promise<string[]> {
  const keys: string[] = [];
  for await (const item of items) keys.push(item.key);
  return keys.sort();
}

async function rejectsWith(fn: () => Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(fn, (err: unknown) => {
    assert.ok(err instanceof LaunchwrightError, `expected LaunchwrightError ${code}, got ${String(err)}`);
    assert.equal(err.code, code);
    return true;
  });
}

/**
 * The contract suite of the `storage` driver kind.
 * Every driver runs it: `runContract(storageContract, () => new MyDriver(...))`.
 * Each case gets a new, empty store.
 */
export const storageContract = defineContract<StorageDriver>('storage', STORAGE_SPEC_VERSION, [
  {
    name: 'names only known capabilities',
    run(d) {
      for (const cap of d.capabilities) assert.ok(CAPABILITIES.has(cap), `unknown capability ${cap}`);
    },
  },
  {
    name: 'put then get gives the same bytes for text, bytes and a stream',
    async run(d) {
      await d.put('t1/a/one.txt', 'hello');
      await d.put('t1/a/two.bin', new Uint8Array([0, 1, 2, 255]));
      await d.put('t1/a/three.txt', Readable.from([Buffer.from('str'), Buffer.from('eam')]));
      assert.equal(await readText(await d.get('t1/a/one.txt')), 'hello');
      const two = await d.get('t1/a/two.bin');
      assert.ok(two);
      const bytes: number[] = [];
      for await (const chunk of two) bytes.push(...(chunk as Buffer));
      assert.deepEqual(bytes, [0, 1, 2, 255]);
      assert.equal(await readText(await d.get('t1/a/three.txt')), 'stream');
    },
  },
  {
    name: 'put replaces an object',
    async run(d) {
      await d.put('t1/doc.txt', 'first');
      await d.put('t1/doc.txt', 'second version');
      assert.equal(await readText(await d.get('t1/doc.txt')), 'second version');
      assert.equal((await d.head('t1/doc.txt'))?.size, 14);
    },
  },
  {
    name: 'get and head give nothing for a missing key',
    async run(d) {
      assert.equal(await d.get('t1/missing.txt'), null);
      assert.equal(await d.head('t1/missing.txt'), null);
    },
  },
  {
    name: 'head gives the key, the size and the content type when the driver keeps it',
    async run(d) {
      await d.put('t1/media/42/poster.g1.jpg', 'jpeg-bytes', { contentType: 'image/jpeg' });
      const info = await d.head('t1/media/42/poster.g1.jpg');
      assert.ok(info);
      assert.equal(info.key, 't1/media/42/poster.g1.jpg');
      assert.equal(info.size, 10);
      if (info.contentType !== undefined) assert.equal(info.contentType, 'image/jpeg');
    },
  },
  {
    name: 'delete removes an object and ignores a missing key',
    async run(d) {
      await d.put('t1/gone.txt', 'x');
      await d.delete('t1/gone.txt');
      assert.equal(await d.head('t1/gone.txt'), null);
      await d.delete('t1/gone.txt');
    },
  },
  {
    name: 'list gives every key under a prefix, nested keys included',
    async run(d) {
      for (const key of ['t1/media/1/a.jpg', 't1/media/1/b.jpg', 't1/media/2/c.jpg', 't1/mediax/d.jpg', 't2/media/1/e.jpg']) {
        await d.put(key, key);
      }
      assert.deepEqual(await collect(d.list('t1/media/')), ['t1/media/1/a.jpg', 't1/media/1/b.jpg', 't1/media/2/c.jpg']);
      assert.deepEqual(await collect(d.list('t1/media')), [
        't1/media/1/a.jpg',
        't1/media/1/b.jpg',
        't1/media/2/c.jpg',
        't1/mediax/d.jpg',
      ]);
      assert.deepEqual(await collect(d.list('t3/')), []);
      const [first] = await (async () => {
        const out: ObjectInfo[] = [];
        for await (const item of d.list('t1/media/2/')) out.push(item);
        return out;
      })();
      assert.equal(first?.size, 't1/media/2/c.jpg'.length);
    },
  },
  {
    name: 'delete by prefix deletes only the keys under the prefix and counts them',
    async run(d) {
      for (const key of ['t1/x/1.txt', 't1/x/2/3.txt', 't1/y/4.txt']) await d.put(key, 'v');
      assert.equal(await d.deletePrefix('t1/x/'), 2);
      assert.deepEqual(await collect(d.list('t1/')), ['t1/y/4.txt']);
      await rejectsWith(() => d.deletePrefix(''), 'storage.prefix.empty');
    },
  },
  {
    name: 'copy makes a second object and keeps the source',
    async run(d) {
      await d.put('t1/src.txt', 'copy me', { contentType: 'text/plain' });
      await d.copy('t1/src.txt', 't1/dst/copy.txt');
      assert.equal(await readText(await d.get('t1/dst/copy.txt')), 'copy me');
      assert.equal(await readText(await d.get('t1/src.txt')), 'copy me');
      await rejectsWith(() => d.copy('t1/none.txt', 't1/other.txt'), 'storage.not_found');
    },
  },
  {
    name: 'copy with metadata replaces the metadata of the target and keeps the source',
    async run(d) {
      const source = { contentType: 'text/plain', metadata: { owner: 'a' } };
      const keeps = await d.put('t1/src.txt', 'copy me', source).then(
        () => true,
        (err: unknown) => {
          if (err instanceof LaunchwrightError && err.code === 'storage.option.unsupported') return false;
          throw err;
        },
      );
      if (!keeps) {
        await d.put('t1/src.txt', 'copy me');
        await rejectsWith(() => d.copy('t1/src.txt', 't1/dst.txt', { metadata: { owner: 'b' } }), 'storage.option.unsupported');
        return;
      }
      await d.copy('t1/src.txt', 't1/same.txt');
      await d.copy('t1/src.txt', 't1/dst.txt', { metadata: { owner: 'b' } });
      assert.deepEqual((await d.head('t1/same.txt'))?.metadata, { owner: 'a' });
      const target = await d.head('t1/dst.txt');
      assert.deepEqual(target?.metadata, { owner: 'b' });
      assert.equal(target?.contentType, 'text/plain');
      assert.deepEqual((await d.head('t1/src.txt'))?.metadata, { owner: 'a' });
      assert.equal(await readText(await d.get('t1/dst.txt')), 'copy me');
    },
  },
  {
    name: 'copy with a content type sets the type of the target and keeps the source',
    async run(d) {
      const metadata = await d.put('t1/src.txt', 'copy me', { contentType: 'text/plain', metadata: { owner: 'a' } }).then(
        () => ({ owner: 'a' }),
        async (err: unknown) => {
          if (!(err instanceof LaunchwrightError && err.code === 'storage.option.unsupported')) throw err;
          await d.put('t1/src.txt', 'copy me', { contentType: 'text/plain' });
          return undefined;
        },
      );
      await d.copy('t1/src.txt', 't1/dst.md', { contentType: 'text/markdown' });
      const source = await d.head('t1/src.txt');
      const target = await d.head('t1/dst.md');
      assert.ok(source && target);
      if (source.contentType !== undefined) {
        assert.equal(source.contentType, 'text/plain');
        assert.equal(target.contentType, 'text/markdown');
      }
      if (metadata !== undefined) assert.deepEqual(target.metadata, metadata);
      assert.equal(await readText(await d.get('t1/dst.md')), 'copy me');
      await rejectsWith(() => d.copy('t1/none.txt', 't1/other.md', { contentType: 'text/markdown' }), 'storage.not_found');
    },
  },
  {
    name: 'copy without a checksum gives the same bytes',
    async run(d) {
      await d.put('t1/src.bin', new Uint8Array([9, 8, 7]));
      await d.copy('t1/src.bin', 't1/dst.bin', { checksum: false });
      const body = await d.get('t1/dst.bin');
      assert.ok(body);
      const bytes: number[] = [];
      for await (const chunk of body) bytes.push(...(chunk as Buffer));
      assert.deepEqual(bytes, [9, 8, 7]);
      await rejectsWith(() => d.copy('t1/none.bin', 't1/other.bin', { checksum: false }), 'storage.not_found');
    },
  },
  {
    name: 'a key with an equals sign or a leading dot goes through put, get, list and copy',
    async run(d) {
      await d.put('t1/dt=2026-11-20/a.txt', 'part');
      await d.put('t1/.thumbs/a.txt', 'thumb');
      assert.equal(await readText(await d.get('t1/dt=2026-11-20/a.txt')), 'part');
      assert.equal(await readText(await d.get('t1/.thumbs/a.txt')), 'thumb');
      assert.deepEqual(await collect(d.list('t1/')), ['t1/.thumbs/a.txt', 't1/dt=2026-11-20/a.txt']);
      assert.deepEqual(await collect(d.list('t1/.th')), ['t1/.thumbs/a.txt']);
      await d.copy('t1/.thumbs/a.txt', 't1/.thumbs/b.txt');
      assert.equal(await readText(await d.get('t1/.thumbs/b.txt')), 'thumb');
    },
  },
  {
    name: 'refuses an invalid key',
    async run(d) {
      for (const key of ['', '../etc/passwd', '/abs', 't1/..', 't1/./x', 't1//x', 't1/a b', 't1/p.g0.jpg']) {
        await rejectsWith(() => d.put(key, 'x'), 'storage.key.invalid');
      }
      await rejectsWith(() => d.get('t1/../x'), 'storage.key.invalid');
    },
  },
  {
    name: 'get stream gives the body with the capability stream, and is absent without it',
    async run(d) {
      if (!d.supports('stream')) {
        assert.equal(d.getStream, undefined);
        return;
      }
      assert.ok(d.getStream);
      const body = Buffer.alloc(300_000, 7);
      await d.put('t1/big.bin', body);
      const stream = await d.getStream('t1/big.bin');
      assert.ok(stream);
      let size = 0;
      for await (const chunk of stream) size += (chunk as Buffer).length;
      assert.equal(size, body.length);
      assert.equal(await d.getStream('t1/missing.bin'), null);
      await rejectsWith(() => d.getStream?.('t1/../x') ?? Promise.resolve(), 'storage.key.invalid');
    },
  },
  {
    name: 'presign gives a URL with the capability and refuses without it',
    async run(d) {
      if (!d.supports('presign')) {
        await rejectsWith(() => d.presign('t1/a.txt', { method: 'GET', expiresIn: 60 }), 'storage.capability.missing');
        return;
      }
      const get = await d.presign('t1/media/1/a.jpg', { method: 'GET', expiresIn: 60 });
      assert.ok(new URL(get).pathname.endsWith('/t1/media/1/a.jpg'), get);
      const put = await d.presign('t1/media/1/a.jpg', { method: 'PUT', expiresIn: 60, contentType: 'image/jpeg' });
      assert.notEqual(put, get);
      await rejectsWith(() => d.presign('t1/a.txt', { method: 'GET', expiresIn: 0 }), 'storage.presign.expires');
      await rejectsWith(() => d.presign('t1/a.txt', { method: 'GET', expiresIn: 604801 }), 'storage.presign.expires');
      await rejectsWith(() => d.presign('../a', { method: 'GET', expiresIn: 60 }), 'storage.key.invalid');
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/storage.cases.json') });
