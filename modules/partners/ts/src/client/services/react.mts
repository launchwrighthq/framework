// @launchwrighthq/partners/client/react: React hooks over the queries of `createPartnersClient`, and
// the view of a landing page. The app draws its own "Partner dashboard" row.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LandingPageAnswer } from './landing-page.mts';
import { firePixels, type PixelTags } from './pixels.mts';
import type { ConsoleLinkAnswer, GoalPromptAnswer, PartnerMeAnswer, PartnersClient, PendingPixelsAnswer } from './queries.mts';

export { LANDING_TEXT, type LandingText, LandingView, type LandingViewProps } from './landing-view.tsx';

/** The state of one query. `data` keeps the last answer while a reload runs. */
export interface QueryState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload(): void;
}

/** Runs `load` on mount and on each reload; an answer that comes after a newer call or the unmount is dropped. */
function useQuery<T>(load: () => Promise<T>): QueryState<T> {
  const [state, setState] = useState<{ data: T | undefined; error: unknown; loading: boolean }>({ data: undefined, error: undefined, loading: true });
  const [round, setRound] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    loadRef.current().then(
      (data) => live && setState({ data, error: undefined, loading: false }),
      (error: unknown) => live && setState((s) => ({ data: s.data, error, loading: false })),
    );
    return () => {
      live = false;
    };
  }, [round]);
  const reload = useCallback(() => setRound((r) => r + 1), []);
  return { ...state, reload };
}

/** Whether the user may open the partner console (`GET /v1/partners/me`). */
export function usePartnerMe(client: PartnersClient): QueryState<PartnerMeAnswer> {
  return useQuery(() => client.me());
}

/** A link to the partner console on demand. `open()` mints one (`POST /v1/partners/console-link`). */
export interface ConsoleLinkState {
  link: ConsoleLinkAnswer | undefined;
  error: unknown;
  loading: boolean;
  /** Rejects with the refusal too, so the caller can stop its own flow. */
  open(): Promise<ConsoleLinkAnswer>;
}

/** The link is one-time, so the hook mints it only when the user asks, and never on mount. */
export function usePartnerConsoleLink(client: PartnersClient): ConsoleLinkState {
  const [state, setState] = useState<{ link: ConsoleLinkAnswer | undefined; error: unknown; loading: boolean }>({ link: undefined, error: undefined, loading: false });
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const open = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }));
    try {
      const link = await client.consoleLink();
      if (live.current) setState({ link, error: undefined, loading: false });
      return link;
    } catch (error) {
      if (live.current) setState((s) => ({ ...s, error, loading: false }));
      throw error;
    }
  }, [client]);
  return { ...state, open };
}

/** The goal prompt that is due for the user (`GET /v1/partners/prompt`). */
export function useGoalPrompt(client: PartnersClient): QueryState<GoalPromptAnswer> {
  return useQuery(() => client.prompt());
}

/**
 * Asks for the pending pixels on mount and on each reload, and fires them on `tags`. The server
 * gives each event once, so the app calls `reload()` after a step that can write a fact, such as a
 * sign-up or a payment.
 */
export function usePartnerPixels(client: PartnersClient, tags: PixelTags): QueryState<PendingPixelsAnswer> {
  const tagsRef = useRef(tags);
  tagsRef.current = tags;
  return useQuery(async () => {
    const answer = await client.pendingPixels();
    firePixels(answer, tagsRef.current);
    return answer;
  });
}

/** The page of a landing slug (`GET /v1/landing/:slug`). Give `query` the query of the page address. A new slug, query, click or locale loads the page again. */
export function useLanding(client: PartnersClient, slug: string, opts: { query?: string; click?: string; lang?: string } = {}): QueryState<LandingPageAnswer> {
  const { query, click, lang } = opts;
  const state = useQuery(() => client.landingPage(slug, { ...(query !== undefined ? { query } : {}), ...(click !== undefined ? { click } : {}), ...(lang !== undefined ? { lang } : {}) }));
  const { reload } = state;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    reload();
  }, [slug, query, click, lang, reload]);
  return state;
}
