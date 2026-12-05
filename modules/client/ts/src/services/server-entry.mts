// The server entry of a web app: the module that the build writes to `entry-server.mjs`. The
// adapter entries of Solid and React call `createServerRenderer`; the boot binding imports the
// built module and calls its `createRenderer` with the template, the manifest and the switch.
import type { PageRenderer, RequestContext } from '@launchwrighthq/http';
import type { ResolvedSsr } from '@launchwrighthq/kernel';
import type { ClientRoute } from './document.mts';
import type { PageI18nOptions } from './i18n.mts';
import type { PageMap, RootModule } from './page.mts';
import { createPageRenderer, type StreamAdapter, type ViteManifestChunk } from './renderer.mts';

/** What the boot binding gives the server entry of one web app or Mini App. */
export interface ServerEntryOptions {
  appName: string;
  ssr: ResolvedSsr;
  /** The built `index.html`, or the dev template of a request path. */
  template: string | ((url: string) => Promise<string>);
  /** The Vite manifest of the client build. Absent in dev. */
  manifest?: Readonly<Record<string, ViteManifestChunk>>;
  /** `/`, or the Mini App mount. */
  base: string;
  mini?: boolean;
  miniSdk?: boolean;
  dev?: boolean;
  i18n?: PageI18nOptions;
  /** The payload size that logs `client.ssr.payload_large`, in KB. */
  payloadKb?: number;
  maxPreloads?: number;
  nonce?: (ctx: RequestContext) => string | undefined;
  /** The API of `load` on the server. Default: the in-process API of `root.createApi`. */
  api?: (ctx: RequestContext) => unknown;
  /** The page routes of the app for the client router. Default: every page route of the node app. */
  routes?: (ctx: RequestContext) => readonly ClientRoute[];
}

/** The module `entry-server.mjs` of a built web app. */
export interface ServerEntryModule {
  library: 'solid' | 'react';
  pages: PageMap<unknown>;
  createRenderer(opts: ServerEntryOptions): PageRenderer;
}

/** The page renderer of a server entry: `createPageRenderer` with the options of the boot binding. */
export function createServerRenderer<C>(
  adapter: StreamAdapter<C>,
  opts: ServerEntryOptions & { pages: PageMap<C>; pageFiles?: Readonly<Record<string, string>>; root?: RootModule<C> },
): PageRenderer {
  return createPageRenderer<C>(adapter, {
    pages: opts.pages,
    ssr: opts.ssr,
    template: opts.template,
    base: opts.base,
    ...(opts.root === undefined ? {} : { root: opts.root }),
    ...(opts.pageFiles === undefined ? {} : { pageFiles: opts.pageFiles }),
    ...(opts.manifest === undefined ? {} : { manifest: opts.manifest }),
    ...(opts.mini === undefined ? {} : { mini: opts.mini }),
    ...(opts.miniSdk === undefined ? {} : { miniSdk: opts.miniSdk }),
    ...(opts.dev === undefined ? {} : { dev: opts.dev }),
    ...(opts.i18n === undefined ? {} : { i18n: opts.i18n }),
    ...(opts.payloadKb === undefined ? {} : { payloadKb: opts.payloadKb }),
    ...(opts.maxPreloads === undefined ? {} : { maxPreloads: opts.maxPreloads }),
    ...(opts.nonce === undefined ? {} : { nonce: opts.nonce }),
    ...(opts.api === undefined ? {} : { api: opts.api }),
    ...(opts.routes === undefined ? {} : { routes: opts.routes }),
  });
}
