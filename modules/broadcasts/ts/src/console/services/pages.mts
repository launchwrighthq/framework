// @launchwrighthq/broadcasts/console/react: the console pages of `broadcasts`. A project passes them
// to `ConsoleApp` after the generic pages: `pages={[...genericPages(), ...broadcastsPages]}`.
import type { PageEntry } from '@launchwrighthq/console/react';
import * as broadcast from './broadcast.page.tsx';
import * as broadcasts from './broadcasts.page.tsx';

export { AudienceCount, bodyOf, Composer, type ComposerOptions, type Draft } from './broadcast.page.tsx';
export { STAT_FIGURES, StatsDrawer } from './broadcasts.page.tsx';

/** `/broadcasts` (the campaign list with the stats drawer) and `/broadcasts/:id` (the composer; `new` makes one). */
export const broadcastsPages: readonly PageEntry[] = [
  { module: 'broadcasts', page: broadcasts },
  { module: 'broadcasts', page: broadcast },
];
