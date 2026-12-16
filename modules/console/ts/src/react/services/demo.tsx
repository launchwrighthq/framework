// The demo console of a static example build: the console answers from recorded fixtures in the
// browser, under the base path of the build, with no sign-in. A banner says that writes stay in
// memory, and the UI elements pages show each kit story.
import { type DemoFixture, demoFetch } from '@launchwrighthq/http/demo';
import type { Story } from '@launchwrighthq/ui/stories';
import { type ComponentType, type ReactNode, useState } from 'react';
import type { ConsoleAppProps } from './app.tsx';
import { createConsoleClient } from './client.mts';
import { DEMO_CSS } from './demo-css.mts';
import { english, type Translate } from './i18n.mts';
import { createBrowserHistory } from './router.tsx';
import type { ConsoleSignInClient } from './sign-in-client.mts';
import { uiElementPages } from './ui-elements.tsx';

/** What the example build gives the demo console. */
export interface DemoData {
  /** The URL base path of the build, such as `/framework/examples/admin/`. */
  base: string;
  fixtures: DemoFixture[];
}

/** The docs that the banner links to. */
export const DEMO_DOCS_URL = 'https://launchwrighthq.github.io/framework/';

/** The sign-out of a demo: nothing to end, so the console opens its first page. */
const DEMO_SIGN_OUT: ConsoleSignInClient = {
  methods: () => Promise.resolve([]),
  password: () => Promise.reject(new Error('The demo console has no sign-in.')),
  totp: () => Promise.reject(new Error('The demo console has no sign-in.')),
  signOut: () => Promise.resolve(),
};

export function DemoBanner({ t = english }: { t?: Translate }): ReactNode {
  return (
    <div className="lw-console-demo-banner" role="note" data-testid="console-demo-banner">
      <span>{t('console.demo.banner')}</span>
      <a href={DEMO_DOCS_URL}>{t('console.demo.docs')}</a>
    </div>
  );
}

export interface DemoOptions {
  data: DemoData;
  /** The stories of the UI elements pages. */
  stories: readonly Story[];
  /** Default: `window`. */
  win?: Window;
}

/** The props of the demo console: `app` with the fixture client, the base path, no sign-in, and the UI elements pages. */
export function demoProps(app: ConsoleAppProps, opts: DemoOptions): ConsoleAppProps {
  return {
    ...app,
    pages: [...app.pages, ...uiElementPages(opts.stories)],
    client: createConsoleClient({ fetch: demoFetch(opts.data.fixtures) }),
    history: createBrowserHistory(opts.win ?? window, { base: opts.data.base }),
    signIn: false,
    enter: false,
    staleBundle: false,
    signOut: { client: DEMO_SIGN_OUT, to: '/' },
  };
}

/** The label of `key` in the language of `translate`, else in English. */
function labelOf(translate: Translate | undefined): Translate {
  return (key, vars) => {
    const own = translate?.(key, vars);
    return own !== undefined && own !== key ? own : english(key, vars);
  };
}

/** The demo console: the banner, then `root` with `demoProps`. */
export function DemoConsole({ app, root: Root, ...opts }: DemoOptions & { app: ConsoleAppProps; root: ComponentType<ConsoleAppProps> }): ReactNode {
  const [props] = useState(() => demoProps(app, opts));
  return (
    <>
      <style>{DEMO_CSS}</style>
      <DemoBanner t={labelOf(app.translate)} />
      <Root {...props} />
    </>
  );
}
