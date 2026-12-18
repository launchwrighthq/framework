// The entry of the app. No server renders its documents, so the entry writes the page payload of
// the URL, as a demo build does, and the client then runs `load` and renders in the browser.
import '@launchwrighthq/theme-default/theme.css';
import { browserFacts, demoPayload, writeDemoPayload } from '@launchwrighthq/client/demo';
import type { PageModule } from '@launchwrighthq/client';
import { type SolidPage, startClient } from '@launchwrighthq/client/solid';
import * as root from './root.tsx';
import { ROUTES } from './screens.mts';

const files = import.meta.glob<PageModule<SolidPage>>('./pages/**/*.page.tsx');
const pages = Object.fromEntries(Object.entries(files).map(([file, load]) => [file.slice('./pages/'.length, -'.page.tsx'.length), load]));

const base = import.meta.env.BASE_URL;
const url = new URL(window.location.href);
const payload = demoPayload({ routes: ROUTES, base, url, locale: document.documentElement.lang || 'en', facts: browserFacts(window, Date.now()) });
if (payload === undefined) window.location.replace(base);
else {
  writeDemoPayload(document, payload);
  void startClient({ pages, root, mini: false });
}
