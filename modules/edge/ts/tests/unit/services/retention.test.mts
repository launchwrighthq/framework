// Chunk retention over an in-memory store: merge, archive, the prune window and the path rule.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { type ArchiveStore, retainAssets } from '../../../src/index.mts';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const BASE = { site: 'web', prefix: 'chunk-archive', dir: 'assets', days: 14, deploys: 10 };

/** An object store in memory. `failOn` makes the named call throw. */
class MemoryStore implements ArchiveStore {
  readonly objects = new Map<string, { body: Uint8Array; contentType?: string }>();
  failOn: 'list' | 'get' | 'put' | 'deletePrefix' | undefined;

  async *list(prefix: string): AsyncIterable<{ key: string }> {
    this.check('list');
    for (const key of [...this.objects.keys()]) if (key.startsWith(prefix)) yield { key };
  }
  async get(key: string): Promise<Readable | null> {
    this.check('get');
    const o = this.objects.get(key);
    return o === undefined ? null : Readable.from([Buffer.from(o.body)]);
  }
  async put(key: string, body: Uint8Array, opts?: { contentType?: string }): Promise<void> {
    this.check('put');
    this.objects.set(key, { body, ...(opts?.contentType === undefined ? {} : { contentType: opts.contentType }) });
  }
  async deletePrefix(prefix: string): Promise<number> {
    this.check('deletePrefix');
    const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix));
    for (const k of keys) this.objects.delete(k);
    return keys.length;
  }
  seed(key: string, text: string): void {
    this.objects.set(key, { body: new TextEncoder().encode(text) });
  }
  keys(): string[] {
    return [...this.objects.keys()].sort();
  }
  private check(call: MemoryStore['failOn']): void {
    if (this.failOn === call) throw new Error(`store ${call} refused`);
  }
}

async function build(files: Record<string, string>): Promise<string> {
  const folder = await tmpDir();
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
  return folder;
}

async function tree(folder: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  for (const e of entries.filter((x) => x.isFile())) {
    const abs = join(e.parentPath, e.name);
    out[relative(folder, abs).split(sep).join('/')] = await readFile(abs, 'utf8');
  }
  return out;
}

const gens = (store: MemoryStore): number[] =>
  [...new Set(store.keys().filter((k) => k.startsWith('chunk-archive/web/')).map((k) => Number(k.split('/')[2])))].sort((a, b) => b - a);

describe('retainAssets', () => {
  it('carries the chunks of the first deploy into the second deploy', async () => {
    const store = new MemoryStore();
    const first = await build({ 'index.html': 'one', 'assets/app-1.js': 'one', 'assets/css/app-1.css': 'one' });
    const run1 = await retainAssets({ ...BASE, store, folder: first, now: NOW - DAY });
    expect(run1.merged).toBe(0);
    expect(await run1.finish()).toEqual({ archived: 2, pruned: 0 });
    expect(store.objects.get(`chunk-archive/web/${NOW - DAY}/app-1.js`)?.contentType).toBe('text/javascript; charset=utf-8');

    const second = await build({ 'index.html': 'two', 'assets/app-2.js': 'two' });
    const run2 = await retainAssets({ ...BASE, store, folder: second, now: NOW });
    expect(run2.merged).toBe(2);
    expect(await tree(second)).toEqual({ 'index.html': 'two', 'assets/app-2.js': 'two', 'assets/app-1.js': 'one', 'assets/css/app-1.css': 'one' });
    expect(await run2.finish()).toEqual({ archived: 1, pruned: 0 });
    expect(store.keys().filter((k) => k.includes(`/${NOW}/`))).toEqual([`chunk-archive/web/${NOW}/app-2.js`]);
  });

  it('keeps the file of the new build on a clash and merges the newest generation first', async () => {
    const store = new MemoryStore();
    store.seed(`chunk-archive/web/${NOW - 2 * DAY}/shared.js`, 'older');
    store.seed(`chunk-archive/web/${NOW - 2 * DAY}/vendor.js`, 'older');
    store.seed(`chunk-archive/web/${NOW - DAY}/vendor.js`, 'newer');
    store.seed(`chunk-archive/web/${NOW - DAY}/app.js`, 'archived');
    const folder = await build({ 'assets/app.js': 'built' });
    const run = await retainAssets({ ...BASE, store, folder, now: NOW });
    expect(run.merged).toBe(2);
    expect(await tree(folder)).toEqual({ 'assets/app.js': 'built', 'assets/vendor.js': 'newer', 'assets/shared.js': 'older' });
  });

  it('prunes 12 generations over 30 days to the window and keeps the newest 10', async () => {
    const store = new MemoryStore();
    const ages = [0.5, 1, 2, 3, 5, 8, 13, 16, 20, 24, 27, 30];
    for (const age of ages) store.seed(`chunk-archive/web/${NOW - age * DAY}/c.js`, String(age));
    const folder = await build({ 'assets/app.js': 'built' });
    const run = await retainAssets({ ...BASE, store, folder, now: NOW });
    expect(run.merged).toBe(1);
    expect(await run.finish()).toEqual({ archived: 1, pruned: 3 });
    const kept = [0, 0.5, 1, 2, 3, 5, 8, 13, 16, 20].map((age) => NOW - age * DAY);
    expect(gens(store)).toEqual(kept);
  });

  it('keeps every generation of the day window when it holds more than the deploy count', async () => {
    const store = new MemoryStore();
    for (let i = 1; i <= 12; i += 1) store.seed(`chunk-archive/web/${NOW - i * 3_600_000}/c.js`, 'x');
    store.seed(`chunk-archive/web/${NOW - 15 * DAY}/c.js`, 'x');
    const folder = await build({ 'assets/app.js': 'built' });
    const run = await retainAssets({ ...BASE, store, folder, now: NOW });
    expect(await run.finish()).toEqual({ archived: 1, pruned: 1 });
    expect(gens(store)).toHaveLength(13);
  });

  it('prunes only under the prefix of its own site', async () => {
    const store = new MemoryStore();
    const old = NOW - 40 * DAY;
    for (let i = 0; i < 10; i += 1) store.seed(`chunk-archive/web/${NOW - (i + 1) * 1000}/c.js`, 'x');
    store.seed(`chunk-archive/web/${old}/c.js`, 'x');
    store.seed(`chunk-archive/webapp/${old}/c.js`, 'other site');
    store.seed(`chunk-archive/other/${old}/c.js`, 'other site');
    store.seed(`media/${old}/photo.jpg`, 'media');
    const folder = await build({ 'assets/app.js': 'built' });
    const run = await retainAssets({ ...BASE, store, folder, now: NOW });
    await run.finish();
    expect(store.objects.has(`chunk-archive/web/${old}/c.js`)).toBe(false);
    expect(store.keys().filter((k) => !k.startsWith('chunk-archive/web/'))).toEqual([
      `chunk-archive/other/${old}/c.js`,
      `chunk-archive/webapp/${old}/c.js`,
      `media/${old}/photo.jpg`,
    ]);
  });

  it('prunes a generation whose key segment has a leading zero by its stored segment', async () => {
    const store = new MemoryStore();
    for (let i = 0; i < 10; i += 1) store.seed(`chunk-archive/web/${NOW - (i + 1) * 1000}/c.js`, 'x');
    const padded = `0${NOW - 40 * DAY}`;
    store.seed(`chunk-archive/web/${padded}/c.js`, 'x');
    const run = await retainAssets({ ...BASE, store, folder: await build({ 'assets/app.js': 'built' }), now: NOW });
    expect(await run.finish()).toEqual({ archived: 1, pruned: 1 });
    expect(store.objects.has(`chunk-archive/web/${padded}/c.js`)).toBe(false);
  });

  it('never archives or merges an HTML document', async () => {
    const store = new MemoryStore();
    store.seed(`chunk-archive/web/${NOW - DAY}/stale.html`, '<html>old</html>');
    store.seed(`chunk-archive/web/${NOW - DAY}/old.js`, 'old');
    const folder = await build({ 'index.html': 'doc', 'assets/index.html': 'doc', 'assets/page.HTML': 'doc', 'assets/app.js': 'js' });
    const run = await retainAssets({ ...BASE, store, folder, now: NOW });
    expect(run.merged).toBe(1);
    await run.finish();
    expect(Object.keys(await tree(folder)).filter((p) => p.includes('stale'))).toEqual([]);
    expect(store.keys().filter((k) => k.includes(`/${NOW}/`))).toEqual([`chunk-archive/web/${NOW}/app.js`]);
  });

  it('skips an archived key whose path leaves the asset folder', async () => {
    const store = new MemoryStore();
    store.seed(`chunk-archive/web/${NOW - DAY}/../../escape.js`, 'bad');
    store.seed(`chunk-archive/web/${NOW - DAY}/ok.js`, 'ok');
    const folder = await build({ 'assets/app.js': 'js' });
    const run = await retainAssets({ ...BASE, store, folder, now: NOW });
    expect(run.merged).toBe(1);
    expect(await tree(folder)).toEqual({ 'assets/app.js': 'js', 'assets/ok.js': 'ok' });
  });

  it('writes no generation when the deploy fails before finish', async () => {
    const store = new MemoryStore();
    store.seed(`chunk-archive/web/${NOW - DAY}/old.js`, 'old');
    const folder = await build({ 'assets/app.js': 'js' });
    const run = await retainAssets({ ...BASE, store, folder, now: NOW });
    expect(run.merged).toBe(1);
    expect(gens(store)).toEqual([NOW - DAY]);
  });

  it('throws edge.retention.dir for a folder with no asset folder', async () => {
    const folder = await build({ 'index.html': 'doc' });
    const err = await retainAssets({ ...BASE, store: new MemoryStore(), folder, now: NOW }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('edge.retention.dir');
  });

  it('wraps a store error in merge as edge.retention.store with the cause', async () => {
    const store = new MemoryStore();
    store.failOn = 'list';
    const folder = await build({ 'assets/app.js': 'js' });
    const err = await retainAssets({ ...BASE, store, folder, now: NOW }).catch((e: unknown) => e);
    expect((err as LaunchwrightError).code).toBe('edge.retention.store');
    expect(((err as LaunchwrightError).cause as Error).message).toBe('store list refused');
  });

  it('wraps a store error in finish as edge.retention.store', async () => {
    const store = new MemoryStore();
    const folder = await build({ 'assets/app.js': 'js' });
    const run = await retainAssets({ ...BASE, store, folder, now: NOW });
    store.failOn = 'put';
    const err = await run.finish().catch((e: unknown) => e);
    expect((err as LaunchwrightError).code).toBe('edge.retention.store');
  });
});
