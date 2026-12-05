// @launchwrighthq/modals/testing: the parts that a test of a modal candidate or a shell needs. The
// arbiter takes a clock, so a test passes `fakeClock()` of `@launchwrighthq/testing` and moves it.
import type { Clock } from '@launchwrighthq/kernel';
import { type Arbiter, type ArbiterConfig, createArbiter, type ModalCandidate, type OverlayReader, type SlotStorage } from '../core/services/arbiter.mts';
import type { ModalRecorder } from '../core/services/recorder.mts';
import type { ModalEventRequest } from '../core/services/wire.mts';

/** A storage in memory. */
export function memoryStorage(): SlotStorage & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: (key) => values.get(key) ?? null,
    set: (key, value) => {
      values.set(key, value);
    },
    remove: (key) => {
      values.delete(key);
    },
  };
}

/** Overlays that a test opens and closes by hand. */
export interface FakeOverlays extends OverlayReader {
  /** Opens one overlay. Gives the call that closes it. */
  open(): () => void;
}

export function fakeOverlays(): FakeOverlays {
  let open = 0;
  const listeners = new Set<() => void>();
  const emit = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return {
    count: () => open,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open() {
      open += 1;
      emit();
      let closed = false;
      return () => {
        if (closed) return;
        closed = true;
        open -= 1;
        emit();
      };
    },
  };
}

/** A recorder that keeps each event in `events`. */
export function fakeRecorder(): ModalRecorder & { readonly events: ModalEventRequest[] } {
  const events: ModalEventRequest[] = [];
  const record: ModalRecorder = async (event) => {
    events.push(event);
  };
  return Object.assign(record, { events });
}

/** A candidate with counters: `raised` and `dismissed` count the calls, and `raise` keeps it shown until `release`. */
export interface TestCandidate extends ModalCandidate {
  raised: number;
  dismissed: number;
}

/** A candidate of `arrival` that is always eligible and needs no prepare, with the fields of `overrides`. */
export function testCandidate(id: string, rank: number, overrides: Partial<ModalCandidate> = {}): TestCandidate {
  const c: TestCandidate = {
    id,
    rank,
    moments: ['arrival'],
    eligible: () => true,
    raised: 0,
    dismissed: 0,
    raise() {
      c.raised += 1;
    },
    dismiss() {
      c.dismissed += 1;
    },
    ...overrides,
  };
  return c;
}

export interface ArbiterHarness {
  arbiter: Arbiter;
  storage: ReturnType<typeof memoryStorage>;
  overlays: FakeOverlays;
  recorder: ReturnType<typeof fakeRecorder>;
}

/** An arbiter on `clock` with memory storage, fake overlays and a fake recorder. `config` sets the rest. */
export function arbiterHarness(clock: Clock, config: ArbiterConfig = {}): ArbiterHarness {
  const storage = memoryStorage();
  const overlays = fakeOverlays();
  const recorder = fakeRecorder();
  let seq = 0;
  const arbiter = createArbiter({
    clock,
    storage,
    overlays,
    recorder,
    newShowId: () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
    ...config,
  });
  return { arbiter, storage, overlays, recorder };
}
