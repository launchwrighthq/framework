// An ioredis-mock client that honours the NX flag of PEXPIRE, as Redis 7 does.
import type { Redis } from 'ioredis';
import RedisMock from 'ioredis-mock';

interface MockState {
  data: { has(key: string): boolean };
  expires: { has(key: string): boolean; set(key: string, at: number): void };
}

/**
 * ioredis-mock 8 ignores the mode argument of PEXPIRE. A custom command replaces it, in the client
 * and in each MULTI of the client, so `PEXPIRE key ms NX` keeps an expiry that the key has.
 */
export function redisMock(): Redis {
  const mock = new RedisMock() as unknown as Redis & { customCommands: Record<string, unknown> };
  mock.customCommands.pexpire = function pexpire(this: MockState, key: string, ms: string, mode?: string): number {
    if (!this.data.has(key)) return 0;
    if (mode?.toUpperCase() === 'NX' && this.expires.has(key)) return 0;
    this.expires.set(key, Number(ms) + Date.now());
    return 1;
  };
  return mock;
}
