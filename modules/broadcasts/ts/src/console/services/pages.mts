// @launchwrighthq/broadcasts/console/react: the console pages of `broadcasts`. A project passes them
// to `ConsoleApp` after the generic pages: `pages={[...genericPages(), ...broadcastsPages]}`.
import { modulePage, type PageEntry } from '@launchwrighthq/console/react';
import { broadcastFacts, broadcastsFacts } from './page-facts.mts';

export { AudienceCount, bodyOf, Composer, type ComposerOptions, type Draft } from './broadcast.page.tsx';
export { STAT_FIGURES, StatsDrawer } from './broadcasts.page.tsx';

/** `/broadcasts` (the campaign list with the stats drawer) and `/broadcasts/:id` (the composer; `new` makes one). */
export const broadcastsPages: readonly PageEntry[] = [
  modulePage('broadcasts', broadcastsFacts, () => import('./broadcasts.page.tsx')),
  modulePage('broadcasts', broadcastFacts, () => import('./broadcast.page.tsx')),
];
