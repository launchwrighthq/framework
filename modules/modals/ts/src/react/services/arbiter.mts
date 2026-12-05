// The React adapter of the modal arbiter. It holds no state of its own: the
// arbiter of `createArbiter` does.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { createContext, createElement, type ReactNode, useCallback, useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import type { Arbiter, ModalCandidate } from '../../core/services/arbiter.mts';

const ArbiterContext = createContext<Arbiter | null>(null);

/** Gives `arbiter` to the components under it. */
export function ArbiterProvider(props: { arbiter: Arbiter; children?: ReactNode }): ReactNode {
  return createElement(ArbiterContext.Provider, { value: props.arbiter }, props.children);
}

/** The given arbiter, else the one of `ArbiterProvider`. Throws `modals.arbiter.missing` without either. */
export function useArbiter(arbiter?: Arbiter): Arbiter {
  const found = useContext(ArbiterContext);
  const a = arbiter ?? found;
  if (a === null) throw new LaunchwrightError('modals.arbiter.missing', 'No modal arbiter here. Wrap the app in ArbiterProvider or pass the arbiter.');
  return a;
}

/** A candidate whose every field reads the latest render, so a new render never registers it again. */
function forward(ref: { current: ModalCandidate }): ModalCandidate {
  return {
    get id() {
      return ref.current.id;
    },
    get rank() {
      return ref.current.rank;
    },
    get moments() {
      return ref.current.moments;
    },
    get exempt() {
      return ref.current.exempt;
    },
    get instant() {
      return ref.current.instant;
    },
    get blocking() {
      return ref.current.blocking;
    },
    get overHost() {
      return ref.current.overHost;
    },
    get record() {
      return ref.current.record;
    },
    get prepare() {
      return ref.current.prepare;
    },
    get track() {
      return ref.current.track;
    },
    get face() {
      return ref.current.face;
    },
    eligible: (path) => ref.current.eligible(path),
    raise: () => ref.current.raise(),
    dismiss: () => ref.current.dismiss(),
  } as ModalCandidate;
}

/**
 * Registers `candidate` after the mount and withdraws it at the unmount. A new render passes a new
 * object; the arbiter reads its fields through the registered one, and a new id registers again.
 */
export function useCandidate(candidate: ModalCandidate, arbiter?: Arbiter): void {
  const a = useArbiter(arbiter);
  const ref = useRef(candidate);
  ref.current = candidate;
  const id = candidate.id;
  useEffect(() => a.register(forward(ref)), [a, id]);
}

/** The holder of the slot: an id, or null. */
export function useSlotHolder(arbiter?: Arbiter): string | null {
  const a = useArbiter(arbiter);
  const subscribe = useCallback((changed: () => void) => a.subscribe(() => changed()), [a]);
  return useSyncExternalStore(subscribe, a.holder, a.holder);
}

export interface WireOptions {
  /** True while a sheet that the reader opened by a tap is open. See `SlotSources.busy`. */
  busy?: ReadonlyArray<() => boolean>;
  /** True while a payment or a claim is in flight. See `SlotSources.holds`. */
  holds?: ReadonlyArray<() => boolean>;
  /** Runs while the slot is held, for example to pause a player. The returned call runs at the release. */
  onHeld?: () => (() => void) | undefined;
  /** The page visibility. A return to the foreground with an empty slot is an arrival when `arriveOnReturn` allows it. */
  visible?: boolean;
  /** Which paths arrive again on a return to the foreground. Default: none. */
  arriveOnReturn?: (path: string) => boolean;
  arbiter?: Arbiter;
}

/**
 * The shell half of the arbiter. A shell calls it once. `barePath` has no router base and no
 * locale segment, so a query change or a language switch is no arrival.
 */
export function useWireArbiter(barePath: string, opts: WireOptions = {}): void {
  const a = useArbiter(opts.arbiter);
  const latest = useRef(opts);
  latest.current = opts;
  useEffect(() => {
    a.configure({
      busy: [() => (latest.current.busy ?? []).some((f) => f())],
      holds: [() => (latest.current.holds ?? []).some((f) => f())],
    });
  }, [a]);
  // An ask that either list kept waiting rises the moment both are empty.
  const anyBusy = [...(opts.busy ?? []), ...(opts.holds ?? [])].some((f) => f());
  const wasBusy = useRef(anyBusy);
  useEffect(() => {
    if (wasBusy.current && !anyBusy) a.resumeAsks();
    wasBusy.current = anyBusy;
  }, [a, anyBusy]);
  useEffect(() => a.arriveAt(barePath), [a, barePath]);
  const held = useSlotHolder(a) !== null;
  useEffect(() => (held ? (latest.current.onHeld?.() ?? undefined) : undefined), [held]);
  const visible = opts.visible;
  const wasVisible = useRef(visible);
  useEffect(() => {
    const was = wasVisible.current;
    wasVisible.current = visible;
    if (visible === true && was === false && a.holder() === null && latest.current.arriveOnReturn?.(barePath) === true) a.arriveAt(barePath);
  }, [a, visible, barePath]);
}
