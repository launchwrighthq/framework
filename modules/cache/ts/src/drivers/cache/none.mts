import { BaseDriver } from '@launchwrighthq/kernel';
import { checkBy, checkTtl, encode } from '../../services/codec.mts';
import { CACHE_SPEC_VERSION, type CacheDriver } from './contract.mts';

/** A cache that keeps nothing: every get is a miss and incr returns null. It still checks arguments. */
export class NoneCacheDriver extends BaseDriver implements CacheDriver {
  constructor() {
    super('none', CACHE_SPEC_VERSION, []);
  }

  async get<T = unknown>(_key: string): Promise<T | undefined> {
    return undefined;
  }

  async set(_key: string, value: unknown, ttlMs?: number): Promise<void> {
    checkTtl(ttlMs);
    encode(value);
  }

  async del(_key: string): Promise<void> {
    return undefined;
  }

  async delPrefix(_prefix: string): Promise<void> {
    return undefined;
  }

  async incr(_key: string, by = 1, ttlMs?: number): Promise<number | null> {
    checkBy(by);
    checkTtl(ttlMs);
    return null;
  }
}
