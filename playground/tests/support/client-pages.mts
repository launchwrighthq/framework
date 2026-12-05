// The page map of apps/client for the tests that render with no client build: one lazy import per
// `src/pages/**/*.page.tsx`, named by its path below `pages/`, as the generated entries name it.
// The server tests and the jsdom tests import it, so it holds no Node code.
import type { PageModule, SolidPage } from '@launchwrighthq/client/solid';

const files = import.meta.glob<PageModule<SolidPage>>('../../apps/client/src/pages/**/*.page.tsx');

/** The page name of a page file: `../../apps/client/src/pages/auth/sign-in.page.tsx` gives `auth/sign-in`. */
function nameOf(file: string): string {
  const below = file.slice(file.indexOf('/pages/') + '/pages/'.length);
  return below.slice(0, -'.page.tsx'.length);
}

export const pages: Record<string, () => Promise<PageModule<SolidPage>>> = Object.fromEntries(Object.entries(files).map(([file, load]) => [nameOf(file), load]));
