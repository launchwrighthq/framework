// The enter route of a console that signs in by magic link: `https://<host>/enter#t=<token>`.
// The page reads the token from the fragment, which never reaches a server log, clears it from
// the address bar, and posts it once. Every refusal draws one expired screen.
import { Button } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { ConsoleBrandOption } from './brand.tsx';
import type { Translate } from './i18n.mts';
import { LoadingScreen, StatusScreen } from './screen.tsx';

/** The path of the enter route. */
export const ENTER_PATH = '/enter';

/** The call that spends a magic link. `auth` sets the session cookie of the console kind. */
export interface ConsoleEnterClient {
  enter(token: string): Promise<void>;
}

/** Where the token comes from and how the address bar loses it. The default reads `window.location`. */
export interface FragmentSource {
  read(): string;
  clear(): void;
}

/** The token of a fragment `#t=<token>`, or null. */
export function fragmentToken(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('t');
  return token === null || token === '' ? null : token;
}

/** The fragment of the browser: `location.hash`, cleared by `history.replaceState`, so the Back button never shows it. */
export function browserFragment(win: Window = window): FragmentSource {
  return {
    read: () => win.location.hash,
    clear: () => win.history.replaceState(win.history.state, '', `${win.location.pathname}${win.location.search}`),
  };
}

export interface ConsoleEnterProps {
  client: ConsoleEnterClient;
  t: Translate;
  /** Opens the console after a good token. */
  onEntered: () => void;
  brand?: ConsoleBrandOption;
  /** The link of "Go home": the console when a session is live, else the home page of the product. Default `/`. */
  home?: string;
  fragment?: FragmentSource;
  /** Opens a page outside the console. Default `window.location.assign`. */
  go?: (href: string) => void;
}

type EnterState = 'signing-in' | 'expired';

/**
 * Spends the token of the fragment once. React may run an effect twice in development, so a ref
 * holds the one post. No token, an unknown, spent or expired token, a removed member and an
 * organisation that is off all give the same expired screen.
 */
export function ConsoleEnter({ client, t, onEntered, brand, home = '/', fragment, go }: ConsoleEnterProps): ReactNode {
  const [source] = useState(() => fragment ?? browserFragment());
  const [token] = useState(() => fragmentToken(source.read()));
  const [state, setState] = useState<EnterState>(token === null ? 'expired' : 'signing-in');
  const posted = useRef<Promise<void> | null>(null);
  const entered = useRef(onEntered);
  entered.current = onEntered;

  useEffect(() => {
    source.clear();
    if (token === null || posted.current !== null) return;
    posted.current = client.enter(token);
    posted.current.then(
      () => entered.current(),
      () => setState('expired'),
    );
  }, [client, source, token]);

  if (state === 'signing-in') return <LoadingScreen brand={brand} label={t('console.enter.signingIn')} />;
  return (
    <StatusScreen brand={brand} icon="lock" title={t('console.enter.expired')} text={t('console.enter.expiredText')} testId="console-enter-expired">
      <Button onClick={() => (go ?? ((href: string) => window.location.assign(href)))(home)}>{t('console.enter.home')}</Button>
    </StatusScreen>
  );
}
