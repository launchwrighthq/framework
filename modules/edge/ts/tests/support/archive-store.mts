// An in-memory `ArchiveStore` for the retention tests of the deploy commands. `failOn` makes one call throw.
import { Readable } from 'node:stream';
import type { ArchiveStore } from '../../src/index.mts';

export type ArchiveCall = 'list' | 'get' | 'put' | 'deletePrefix';

export class MemoryArchive implements ArchiveStore {
  readonly objects = new Map<string, { body: Uint8Array; contentType?: string }>();
  readonly calls: ArchiveCall[] = [];
  failOn: ArchiveCall | undefined;

  async *list(prefix: string): AsyncIterable<{ key: string }> {
    this.call('list');
    for (const key of [...this.objects.keys()].sort()) if (key.startsWith(prefix)) yield { key };
  }

  async get(key: string): Promise<Readable | null> {
    this.call('get');
    const obj = this.objects.get(key);
    return obj === undefined ? null : Readable.from([Buffer.from(obj.body)]);
  }

  async put(key: string, body: Uint8Array, opts: { contentType?: string } = {}): Promise<void> {
    this.call('put');
    this.objects.set(key, { body, ...(opts.contentType !== undefined ? { contentType: opts.contentType } : {}) });
  }

  async deletePrefix(prefix: string): Promise<number> {
    this.call('deletePrefix');
    const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix));
    for (const key of keys) this.objects.delete(key);
    return keys.length;
  }

  /** The archived keys, sorted. */
  keys(): string[] {
    return [...this.objects.keys()].sort();
  }

  private call(name: ArchiveCall): void {
    this.calls.push(name);
    if (this.failOn === name) throw new Error(`store ${name} is down`);
  }
}
