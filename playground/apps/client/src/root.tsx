/** @jsxImportSource solid-js */
// The parts around every page of the web client and of its Mini App: the wrapper of the page
// outlet, the page of a `notFound()` and the page of a failed `load`. `<Analytics>` reads the GA4
// tags of the surface from the page payload and sends a page view on each navigation.
import { createConsentStore } from '@launchwrighthq/analytics/browser';
import { Analytics } from '@launchwrighthq/analytics/solid';
import type { SolidPage } from '@launchwrighthq/client/solid';
import type { JSX } from 'solid-js';
import './styles/root.css';

/** The consent choice of the reader. The project draws no banner, so GA4 waits for a grant. */
const consent = createConsentStore();

export default function Root(props: { children?: JSX.Element }) {
  return (
    <>
      <Analytics consent={consent} />
      <div class="playground">{props.children}</div>
    </>
  );
}

export const notFound: SolidPage = () => (
  <main>
    <h1>Page not found</h1>
  </main>
);

export const error: SolidPage = () => (
  <main>
    <h1>Something went wrong</h1>
  </main>
);
