// The jsdom side of the hydration tests: a Vite SSR server that renders the Solid test pages with
// the server build of solid-js, a server document put into the jsdom document as a page load does,
// and a count of the nodes that hydration removes.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sharedConfig } from 'solid-js';
import { createServer, type ViteDevServer } from 'vite';
import solid from 'vite-plugin-solid';
import { LUCIDE_SSR, SOLID_FILES } from '../../vitest.plugins.mts';
import type { renderDocument as RenderDocument } from './server.mts';

const tsRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

export interface SolidSsr {
  renderDocument: typeof RenderDocument;
  close(): Promise<void>;
}

/** Starts the Vite SSR server of the Solid test pages. */
export async function startSolidSsr(): Promise<SolidSsr> {
  const server: ViteDevServer = await createServer({
    root: tsRoot,
    cacheDir: mkdtempSync(join(tmpdir(), 'lw-client-vite-')),
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    ssr: LUCIDE_SSR,
    plugins: [solid({ ssr: true, include: SOLID_FILES })],
  });
  const mod = (await server.ssrLoadModule('/tests/support/solid/server.mts')) as { renderDocument: typeof RenderDocument };
  return { renderDocument: mod.renderDocument, close: () => server.close() };
}

/**
 * Puts a server document into the jsdom document at `path` and runs the Solid hydration script of
 * its head, as a new page load does. Solid hydrates once per page load and marks it done, so this
 * clears that mark first.
 */
export function loadDocument(html: string, path: string): void {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
  window.history.replaceState(null, '', path);
  (sharedConfig as { done?: boolean }).done = false;
  (globalThis as { _$HY?: unknown })._$HY = undefined;
  const script = [...document.head.querySelectorAll('script')].find((s) => s.textContent?.includes('_$HY'));
  // The script is the one from the server render of these tests.
  if (script !== undefined) new Function(script.textContent ?? '')();
}

/** Counts the nodes that leave `el` and its subtree from now on. */
export function watchRemovals(el: Element): { removed(): number; stop(): void } {
  let removed = 0;
  const observer = new MutationObserver((records) => {
    for (const r of records) removed += r.removedNodes.length;
  });
  observer.observe(el, { childList: true, subtree: true });
  return {
    removed() {
      for (const r of observer.takeRecords()) removed += r.removedNodes.length;
      return removed;
    },
    stop: () => observer.disconnect(),
  };
}

/** Records whether each click kept its default action, then stops it: jsdom does not load documents. */
export function watchClicks(): { kept: boolean[]; stop(): void } {
  const kept: boolean[] = [];
  const onClick = (event: MouseEvent): void => {
    kept.push(!event.defaultPrevented);
    event.preventDefault();
  };
  window.addEventListener('click', onClick);
  return { kept, stop: () => window.removeEventListener('click', onClick) };
}
