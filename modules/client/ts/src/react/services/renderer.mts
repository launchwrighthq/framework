// The React server renderer: `renderToPipeableStream` of `react-dom/server` with the static router
// of `react-router`. It runs on Node. The client bundle never reaches this file: the package has
// no side effects, so a client entry that imports only `startClient` drops it.
import type { PageRenderer } from '@launchwrighthq/http';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { PassThrough, Readable } from 'node:stream';
import { type ComponentType, createElement, type ReactNode } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import type { PageMap, PageProps, RootModule } from '../../services/page.mts';
import type { ShellProps, StreamAdapter, StreamOptions } from '../../services/renderer.mts';
import { payloadView } from '../../services/router.mts';
import { createServerRenderer, type ServerEntryOptions } from '../../services/server-entry.mts';
import { pageRoutes, ReactApp } from './app.mts';

/** A React page component. */
export type ReactPage = ComponentType<PageProps<any>>;

export interface ReactAdapterOptions {
  /** Abort the render after this many milliseconds; the rest then renders on the client. Default 10000. */
  abortMs?: number;
  /** Sees an error inside the shell (a Suspense boundary), after the shell went out. */
  onError?: (error: unknown) => void;
  /** The clock of the abort deadline. Default: `systemClock`. */
  clock?: Clock;
}

/** The app tree of a request: the static router at the request URL, with the view of the payload. */
async function appTree(shell: ShellProps<ReactPage>, nonce: string | undefined): Promise<ReactNode> {
  const { payload, url } = shell;
  const view = payloadView(payload, shell.page, shell.t, url.search);
  const handler = createStaticHandler(pageRoutes(() => view, shell.root));
  const context = await handler.query(new Request(url.href));
  if (context instanceof Response) {
    throw new LaunchwrightError('client.react.route', `The page route of ${url.pathname} answered with status ${context.status}`, { context: { path: url.pathname } });
  }
  const router = createStaticRouter(handler.dataRoutes, context);
  const provider = createElement(StaticRouterProvider, { router, context, hydrate: false, ...(nonce === undefined ? {} : { nonce }) });
  return createElement(ReactApp, { facts: payload.facts, locale: payload.locale }, provider);
}

/**
 * The React stream adapter. A reader gets the stream once the shell is ready. With `complete` the
 * stream starts after every Suspense boundary resolved.
 */
export function reactAdapter(opts: ReactAdapterOptions = {}): StreamAdapter<ReactPage> {
  return {
    library: 'react',
    async stream(shell, { nonce, complete }: StreamOptions) {
      const tree = await appTree(shell, nonce);
      return new Promise((resolve, reject) => {
        const out = new PassThrough();
        const settled = new AbortController();
        const send = (): void => {
          pipe(out);
          resolve(Readable.toWeb(out) as ReadableStream<Uint8Array>);
        };
        const { pipe, abort } = renderToPipeableStream(tree, {
          ...(nonce === undefined ? {} : { nonce }),
          onShellReady() {
            if (!complete) send();
          },
          onShellError(error) {
            settled.abort();
            reject(new LaunchwrightError('client.react.shell', 'React could not render the shell of the page', { cause: error }));
          },
          onAllReady() {
            settled.abort();
            if (complete) send();
          },
          onError(error) {
            if (opts.onError === undefined) console.error('[launchwright] React render error', error);
            else opts.onError(error);
          },
        });
        // `settled` ends the wait when the render ends. That AbortError is the expected outcome.
        (opts.clock ?? systemClock).sleep(opts.abortMs ?? 10_000, settled.signal).then(
          () => abort(new LaunchwrightError('client.react.timeout', 'The React render took too long')),
          (cause: unknown) => {
            if (!settled.signal.aborted) reject(new LaunchwrightError('client.react.timeout', 'The React render deadline failed', { cause }));
          },
        );
      });
    },
  };
}

/** The page renderer of a React server entry (`entry-server.mjs`): `createServerRenderer` with the React adapter. */
export function createReactServerEntry(
  opts: ServerEntryOptions & { pages: PageMap<ReactPage>; pageFiles?: Readonly<Record<string, string>>; root?: RootModule<ReactPage>; react?: ReactAdapterOptions },
): PageRenderer {
  const { react, ...rest } = opts;
  return createServerRenderer(reactAdapter(react), rest);
}
