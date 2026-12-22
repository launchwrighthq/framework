// @launchwrighthq/gpu/console/react: the console page of `gpu`. Add it to the pages of `ConsoleApp`:
// `[...(await genericPages()), ...GPU_PAGES]`. The page shows when the server lists `gpu` in
// `me.modules`.
import type { PageEntry } from '@launchwrighthq/console/react';
import * as gpu from './gpu.page.tsx';

export const GPU_PAGES: readonly PageEntry[] = [{ module: 'gpu', page: gpu }];
