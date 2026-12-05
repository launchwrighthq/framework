import { vi } from 'vitest';

/**
 * Fakes the timers and `Date` for third-party code with its own timers. It keeps
 * `setImmediate` and `nextTick` real, because faking them breaks undici and promises. The
 * preset restores the real timers after each test.
 */
export function fakeTimers(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
}
