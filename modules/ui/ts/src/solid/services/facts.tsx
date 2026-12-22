/** @jsxImportSource solid-js */
// The server facts in a Solid tree. During the server render and the hydration each hook returns
// the value of the page payload, so the first client render equals the server render. After
// mount the live value takes over, and the browser writes it into its fact cookie.
import { type Accessor, createContext, createSignal, type JSX, onCleanup, onMount, useContext } from 'solid-js';
import { FACT_COOKIES, type ServerFacts, type Viewport } from '../../services/facts.mts';
import { browserTimeZone, watchViewport, writeFact } from '../../services/live-facts.mts';
import { onTick } from '../../services/shared-tick.mts';

interface FactsState {
  facts: ServerFacts | undefined;
  locale: string | undefined;
  live: boolean;
}

const FactsContext = createContext<FactsState>({ facts: undefined, locale: undefined, live: true });

export interface FactsProviderProps {
  /** The facts of the page payload. Absent: a client-only render, which reads the live values. */
  facts?: ServerFacts;
  /** The locale of the page, for the `Intl` calls of the kit. */
  locale?: string;
  /** False keeps the payload values after mount: a second render that must equal the server render. Default true. */
  live?: boolean;
  children: JSX.Element;
}

/** Gives the hooks below it the server facts and the locale of the page. */
export function FactsProvider(props: FactsProviderProps): JSX.Element {
  const state: FactsState = { facts: props.facts, locale: props.locale, live: props.live !== false };
  return <FactsContext.Provider value={state}>{props.children}</FactsContext.Provider>;
}

/** False during the server render and the hydration, true after mount. */
export function useMounted(): Accessor<boolean> {
  const state = useContext(FactsContext);
  const [mounted, setMounted] = createSignal(false);
  if (state.live) onMount(() => setMounted(true));
  return mounted;
}

/** The locale of the nearest `FactsProvider`. */
export function useLocale(): string | undefined {
  return useContext(FactsContext).locale;
}

export interface NowOptions {
  /** Reads the clock again on this interval after mount, in milliseconds. Default 30 s. 0 reads it once. */
  tickMs?: number;
  /** The clock in milliseconds. It replaces the payload value and the system clock. */
  clock?: () => number;
}

/** The time in milliseconds: the request time of the payload until mount, then a live clock. */
export function useNow(opts: NowOptions = {}): Accessor<number> {
  const state = useContext(FactsContext);
  const read = opts.clock ?? Date.now;
  const [now, setNow] = createSignal(opts.clock?.() ?? state.facts?.now ?? read());
  if (state.live) {
    onMount(() => {
      setNow(read());
      const tick = opts.tickMs ?? 30_000;
      if (tick <= 0) return;
      onCleanup(onTick(tick, () => setNow(read())));
    });
  }
  return now;
}

/** The IANA time zone: the `lw_tz` value of the payload until mount, then the browser zone. */
export function useTimeZone(): Accessor<string> {
  const state = useContext(FactsContext);
  const [zone, setZone] = createSignal(state.facts?.timeZone ?? browserTimeZone());
  if (state.live) {
    onMount(() => {
      const live = browserTimeZone();
      setZone(live);
      if (live !== state.facts?.timeZone) writeFact(document, FACT_COOKIES.timeZone, live);
    });
  }
  return zone;
}

/**
 * The viewport class: the hint of the payload until mount, then the live media query. Prefer CSS
 * media queries for layout; read this only for a choice that CSS cannot make.
 */
export function useViewport(): Accessor<Viewport> {
  const state = useContext(FactsContext);
  const [viewport, setViewport] = createSignal<Viewport>(state.facts?.viewport ?? 'desktop');
  if (state.live) {
    onMount(() => {
      let written = state.facts?.viewport;
      const stop = watchViewport(window, (live) => {
        setViewport(live);
        if (live === written) return;
        written = live;
        writeFact(document, FACT_COOKIES.viewport, live);
      });
      onCleanup(stop);
    });
  }
  return viewport;
}
