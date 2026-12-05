// Fixture pages of the failure and streaming checks, with their route table. They render with the
// page renderer of apps/client and never join the playground pages. They use no JSX, so no
// compiler sees them.
import { notFound, type PageModule, redirect, type SolidPage } from '@launchwrighthq/client/solid';
import { routes } from '@launchwrighthq/http';
import { createComponent, createResource, Suspense } from 'solid-js';

/** The text of the streamed page before its data resolves, and after. */
export const PENDING_TEXT = 'The fixture data is on its way';
export const RESOLVED_TEXT = 'The fixture data arrived';

let releaseLater: () => void = () => undefined;
let later: Promise<void> = Promise.resolve();

/** Holds the data of the next render of `fixture/later` until the returned function runs. */
export function holdLater(): () => void {
  later = new Promise<void>((resolve) => {
    releaseLater = resolve;
  });
  return () => releaseLater();
}

const text =
  (value: string): SolidPage =>
  () =>
    value;

/** A page with a Suspense boundary around data that resolves when the test lets it. */
const LaterPage: SolidPage = () => {
  const [data] = createResource(() => later.then(() => RESOLVED_TEXT));
  return createComponent(Suspense, {
    fallback: PENDING_TEXT,
    get children() {
      return data();
    },
  });
};

const failingRender: SolidPage = () => {
  throw new Error('the fixture render failed');
};

export const fixturePages: Record<string, () => Promise<PageModule<SolidPage>>> = {
  'fixture/redirect': async () => ({ default: text('never shown'), load: async () => redirect('/en') }),
  'fixture/not-found': async () => ({ default: text('never shown'), load: async () => notFound() }),
  'fixture/load-fails': async () => ({
    default: text('never shown'),
    load: async () => {
      throw new Error('the fixture load failed');
    },
  }),
  'fixture/render-fails': async () => ({ default: failingRender }),
  'fixture/later': async () => ({ default: LaterPage }),
};

export const fixtureRoutes = routes((r) => {
  r.group({ name: 'fixture', locales: 'none' }, (g) => {
    for (const page of Object.keys(fixturePages)) g.page(`/${page}`, page);
  });
});
