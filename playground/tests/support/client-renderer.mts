// The page renderer of apps/client for the tests that boot the playground with no client build:
// the Solid server entry over the page map, `src/root.tsx` and the `index.html` template of the
// app, with the message catalogs of `locales/`. The document carries no client script, because
// no build gave a manifest.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type PageModule, type SolidPage } from '@launchwrighthq/client/solid';
import { createSolidServerEntry } from '@launchwrighthq/client/solid/server';
import type { PageRenderer } from '@launchwrighthq/http';
import { fileLoader } from '@launchwrighthq/i18n/server';
import * as root from '../../apps/client/src/root.tsx';
import { pages as clientPages } from './client-pages.mts';

const CLIENT = fileURLToPath(new URL('../../apps/client/', import.meta.url));
const LOCALES = fileURLToPath(new URL('../../locales/', import.meta.url));

export interface ClientRendererOptions {
  /** The page map. Default: every page file of apps/client. */
  pages?: Record<string, () => Promise<PageModule<SolidPage>>>;
  /** Render the Mini App documents under `/tg/`. */
  mini?: boolean;
}

/** The Solid page renderer of the playground web client, or of its Mini App. */
export function clientRenderer(opts: ClientRendererOptions = {}): PageRenderer {
  return createSolidServerEntry({
    appName: 'client',
    ssr: { enabled: true, stream: true },
    template: readFileSync(`${CLIENT}index.html`, 'utf8'),
    base: opts.mini === true ? '/tg/' : '/',
    ...(opts.mini === true ? { mini: true, miniSdk: false } : {}),
    i18n: { loader: fileLoader(LOCALES), sourceLocale: 'en' },
    pages: opts.pages ?? clientPages,
    root,
  });
}
