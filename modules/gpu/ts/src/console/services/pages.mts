// @launchwrighthq/gpu/console/react: the console page of `gpu`. Add it to the pages of `ConsoleApp`:
// `[...(await genericPages()), ...GPU_PAGES]`. The page shows when the server lists `gpu` in
// `me.modules`.
import { modulePage, type PageEntry } from '@launchwrighthq/console/react';
import { gpuFacts } from './page-facts.mts';

export const GPU_PAGES: readonly PageEntry[] = [modulePage('gpu', gpuFacts, () => import('./gpu.page.tsx'))];
