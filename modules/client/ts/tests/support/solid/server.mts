// The Solid server of the jsdom tests. A Vite SSR server loads this file, so the pages and the
// adapter use the server build of solid-js while the test itself runs the browser build.
import { solidAdapter } from '../../../src/solid/services/server.mts';
import { type DocumentOptions, type PageDocument, pageDocument } from './document.mts';
import { pages, type PagesApi, root, ROUTES } from './pages.tsx';

/** The items that `load` of home reads on the server. */
export const SERVER_ITEMS = ['alpha', 'beta'];

const api: PagesApi = { items: async () => SERVER_ITEMS };

/** The server document of a path of the test pages. */
export function renderDocument(path: string, opts: Pick<DocumentOptions<unknown>, 'facts' | 'complete' | 'mini' | 'base'> = {}): Promise<PageDocument> {
  return pageDocument(path, { adapter: solidAdapter, pages, root, routes: ROUTES, api, ...opts });
}
