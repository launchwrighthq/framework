// The Solid adapter of the modal arbiter. It holds no state of its own: the arbiter of
// `createArbiter` does.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type Accessor, createComponent, createContext, createEffect, createMemo, createSignal, type JSX, on, onCleanup, onMount, useContext } from 'solid-js';
import type { Arbiter, ModalCandidate } from '../../core/services/arbiter.mts';

const ArbiterContext = createContext<Arbiter>();

/** Gives `arbiter` to the components under it. */
export function ArbiterProvider(props: { arbiter: Arbiter; children?: JSX.Element }): JSX.Element {
  return createComponent(ArbiterContext.Provider, {
    value: props.arbiter,
    get children() {
      return props.children;
    },
  });
}

/** The given arbiter, else the one of `ArbiterProvider`. Throws `modals.arbiter.missing` without either. */
export function useArbiter(arbiter?: Arbiter): Arbiter {
  const found = arbiter ?? useContext(ArbiterContext);
  if (found === undefined) throw new LaunchwrightError('modals.arbiter.missing', 'No modal arbiter here. Wrap the app in ArbiterProvider or pass the arbiter.');
  return found;
}

/** Registers `candidate` when the component mounts and withdraws it when the component goes. */
export function useCandidate(candidate: ModalCandidate, arbiter?: Arbiter): void {
  const a = useArbiter(arbiter);
  onMount(() => onCleanup(a.register(candidate)));
}

/** The holder of the slot as a signal: an id, or null. */
export function useSlotHolder(arbiter?: Arbiter): Accessor<string | null> {
  const a = useArbiter(arbiter);
  const [holder, setHolder] = createSignal<string | null>(a.holder());
  onCleanup(a.subscribe((id) => setHolder(id)));
  return holder;
}

export interface WireOptions {
  /** True while a sheet that the reader opened by a tap is open. See `SlotSources.busy`. */
  busy?: ReadonlyArray<() => boolean>;
  /** True while a payment or a claim is in flight. See `SlotSources.holds`. */
  holds?: ReadonlyArray<() => boolean>;
  /** Runs while the slot is held, for example to pause a player. The returned call runs at the release. */
  onHeld?: () => (() => void) | undefined;
  /** The page visibility. A return to the foreground with an empty slot is an arrival when `arriveOnReturn` allows it. */
  visible?: Accessor<boolean>;
  /** Which paths arrive again on a return to the foreground. Default: none. */
  arriveOnReturn?: (path: string) => boolean;
  arbiter?: Arbiter;
}

/**
 * The shell half of the arbiter. A shell calls it once inside its reactive owner. `barePath` has
 * no router base and no locale segment, so a query change or a language switch is no arrival.
 */
export function wireArbiter(barePath: Accessor<string>, opts: WireOptions = {}): void {
  const a = useArbiter(opts.arbiter);
  const busy = opts.busy ?? [];
  const holds = opts.holds ?? [];
  a.configure({ busy, holds });
  // An ask that either list kept waiting rises the moment both are empty.
  createEffect(
    on(
      () => [...busy, ...holds].some((f) => f()),
      (now, was) => {
        if (!now && was === true) a.resumeAsks();
      },
    ),
  );
  const path = createMemo(barePath);
  createEffect(on(path, (arrived) => a.arriveAt(arrived)));
  const holder = useSlotHolder(a);
  createEffect(
    on(
      () => holder() !== null,
      (up) => {
        if (!up || opts.onHeld === undefined) return;
        const stop = opts.onHeld();
        if (stop !== undefined) onCleanup(stop);
      },
    ),
  );
  const visible = opts.visible;
  if (visible !== undefined) {
    createEffect(
      on(visible, (now, was) => {
        if (now && was === false && a.holder() === null && opts.arriveOnReturn?.(path()) === true) a.arriveAt(path());
      }),
    );
  }
}
