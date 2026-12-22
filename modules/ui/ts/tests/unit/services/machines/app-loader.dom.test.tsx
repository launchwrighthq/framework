import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLoaderMachine, type AppLoaderMachineProps, LOADER_CEILING_MS, LOADER_DELAY_MS, LOADER_LEAVE_MS, LOADER_MIN_SEEN_MS } from '../../../../src/services/machines/app-loader.mts';

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }));
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'visibilityState');
});

const build = (props: Partial<AppLoaderMachineProps> = {}): AppLoaderMachine => new AppLoaderMachine(() => ({ waiting: false, ...props }));
const after = (machine: AppLoaderMachine, ms: number): string => {
  vi.advanceTimersByTime(ms);
  return machine.state().phase;
};

describe('AppLoaderMachine', () => {
  it('shows nothing for a wait that ends before the delay', () => {
    const machine = build();
    machine.update(true);
    expect(after(machine, LOADER_DELAY_MS - 1)).toBe('hidden');
    machine.update(false);
    expect(after(machine, LOADER_DELAY_MS)).toBe('hidden');
  });

  it('keeps a loader for the least time, then fades it', () => {
    const machine = build();
    machine.update(true);
    expect(after(machine, LOADER_DELAY_MS)).toBe('shown');
    machine.update(false);
    expect(after(machine, LOADER_MIN_SEEN_MS - 1)).toBe('shown');
    expect(after(machine, 1)).toBe('leaving');
    expect(after(machine, LOADER_LEAVE_MS)).toBe('hidden');
  });

  it('shows again at once for a wait that starts during the fade', () => {
    const machine = build({ minSeenMs: 0 });
    machine.update(true);
    after(machine, LOADER_DELAY_MS);
    machine.update(false);
    expect(machine.state().phase).toBe('leaving');
    machine.update(true);
    expect(after(machine, LOADER_LEAVE_MS)).toBe('shown');
  });

  it('leaves at the ceiling, reports it once and stays away for the rest of the wait', () => {
    const onCeiling = vi.fn();
    const machine = build({ onCeiling });
    machine.update(true);
    expect(after(machine, LOADER_CEILING_MS - 1)).toBe('shown');
    expect(after(machine, 1)).toBe('leaving');
    expect(after(machine, LOADER_CEILING_MS)).toBe('hidden');
    expect(onCeiling).toHaveBeenCalledOnce();
    machine.update(false);
    machine.update(true);
    expect(after(machine, LOADER_DELAY_MS)).toBe('shown');
  });

  it('does not count the time of a hidden page', () => {
    const machine = build({ ceilingMs: 2000, delayMs: 0 });
    machine.update(true);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    expect(after(machine, 10_000)).toBe('shown');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    expect(after(machine, 2000)).toBe('leaving');
  });

  it('starts shown for a wait without a delay, and holds no timer after a stop', () => {
    const machine = build({ waiting: true, delayMs: 0 });
    expect(machine.state().phase).toBe('shown');
    machine.update(true);
    machine.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
