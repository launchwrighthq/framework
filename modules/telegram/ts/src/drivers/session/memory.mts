// Sessions in one process. A copy goes in and a copy comes out, as with the other drivers.
import { BaseDriver } from '@launchwrighthq/kernel';
import { checkSessionWrite, SESSION_SPEC_VERSION, type SessionStore } from './contract.mts';

export class MemorySessionStore extends BaseDriver implements SessionStore {
  protected readonly values = new Map<string, { json: string; expiresAt: number }>();
  protected readonly now: () => number;

  constructor(_cfg: Record<string, unknown> = {}, deps: { now?: () => number } = {}, name = 'memory') {
    super(name, SESSION_SPEC_VERSION, []);
    this.now = deps.now ?? Date.now;
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const entry = this.values.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.values.delete(key);
      return undefined;
    }
    return JSON.parse(entry.json) as T;
  }

  async set(key: string, value: unknown, ttlMs: number): Promise<void> {
    checkSessionWrite(key, value, ttlMs);
    this.values.set(key, { json: JSON.stringify(value), expiresAt: this.now() + ttlMs });
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }
}
