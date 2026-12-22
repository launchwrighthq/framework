/** @jsxImportSource react */
// The server facts in a React tree. During the server render and the hydration each hook returns
// the value of the page payload, so the first client render equals the server render. After
// mount the live value takes over, and the browser writes it into its fact cookie.
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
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
  /** False keeps the payload values after mount. Default true. */
  live?: boolean;
  children?: ReactNode;
}

/** Gives the hooks below it the server facts and the locale of the page. */
export function FactsProvider({ facts, locale, live, children }: FactsProviderProps): ReactNode {
  const value = useMemo<FactsState>(() => ({ facts, locale, live: live !== false }), [facts, locale, live]);
  return <FactsContext.Provider value={value}>{children}</FactsContext.Provider>;
}

/** False during the server render and the hydration, true after mount. */
export function useMounted(): boolean {
  const { live } = useContext(FactsContext);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    if (live) setMounted(true);
  }, [live]);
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
export function useNow(opts: NowOptions = {}): number {
  const { facts, live } = useContext(FactsContext);
  const clock = useRef(opts.clock);
  clock.current = opts.clock;
  const [now, setNow] = useState(() => opts.clock?.() ?? facts?.now ?? (clock.current ?? Date.now)());
  const tick = opts.tickMs ?? 30_000;
  useEffect(() => {
    if (!live) return undefined;
    const read = (): number => (clock.current ?? Date.now)();
    setNow(read());
    if (tick <= 0) return undefined;
    return onTick(tick, () => setNow(read()));
  }, [live, tick]);
  return now;
}

/** The IANA time zone: the `lw_tz` value of the payload until mount, then the browser zone. */
export function useTimeZone(): string {
  const { facts, live } = useContext(FactsContext);
  const [zone, setZone] = useState(() => facts?.timeZone ?? browserTimeZone());
  const server = facts?.timeZone;
  useEffect(() => {
    if (!live) return;
    const value = browserTimeZone();
    setZone(value);
    if (value !== server) writeFact(document, FACT_COOKIES.timeZone, value);
  }, [live, server]);
  return zone;
}

/**
 * The viewport class: the hint of the payload until mount, then the live media query. Prefer CSS
 * media queries for layout; read this only for a choice that CSS cannot make.
 */
export function useViewport(): Viewport {
  const { facts, live } = useContext(FactsContext);
  const [viewport, setViewport] = useState<Viewport>(facts?.viewport ?? 'desktop');
  const server = facts?.viewport;
  useEffect(() => {
    if (!live) return undefined;
    let written = server;
    return watchViewport(window, (value) => {
      setViewport(value);
      if (value === written) return;
      written = value;
      writeFact(document, FACT_COOKIES.viewport, value);
    });
  }, [live, server]);
  return viewport;
}
