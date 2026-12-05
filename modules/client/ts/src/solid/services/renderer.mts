// The Solid server renderer: `renderToStream` of `solid-js/web`. Solid stays behind this folder,
// so the Solid 2.0 move changes only the adapter.
import type { PageRenderer } from '@launchwrighthq/http';
import { type Component, createComponent } from 'solid-js';
import { generateHydrationScript, renderToStream, renderToStringAsync } from 'solid-js/web';
import type { PageMap, PageProps, RootModule } from '../../services/page.mts';
import type { StreamAdapter } from '../../services/renderer.mts';
import { payloadView } from '../../services/router.mts';
import { createServerRenderer, type ServerEntryOptions } from '../../services/server-entry.mts';
import { SolidApp } from './app.mts';

/** A Solid page component. */
export type SolidPage = Component<PageProps<any>>;

// The types of `solid-js/web` are the browser ones; the server build takes the options.
const serverHydrationScript = generateHydrationScript as unknown as (opts: { nonce?: string }) => string;

const ENCODER = new TextEncoder();

/**
 * The Solid stream adapter. It renders the app tree at the request URL with the view of the
 * payload. A reader gets a stream that flushes each Suspense boundary when it resolves. With
 * `complete` the stream holds the whole document after every boundary resolved. The hydration
 * script goes at the end of `<head>`.
 */
export const solidAdapter: StreamAdapter<SolidPage> = {
  library: 'solid',
  async stream(shell, opts) {
    const { payload, url } = shell;
    const view = payloadView(payload, shell.page, shell.t, url.search);
    const app = () =>
      createComponent(SolidApp, { view: () => view, root: shell.root, facts: payload.facts, locale: payload.locale, live: true, url: `${url.pathname}${url.search}` });
    const nonce = opts.nonce === undefined ? {} : { nonce: opts.nonce };
    if (opts.complete) {
      const html = await renderToStringAsync(app, nonce);
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(ENCODER.encode(html));
          controller.close();
        },
      });
    }
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    // Solid writes into `writable` and closes it when the last Suspense boundary resolves. The
    // browser types say `void`; the server build returns a promise, which the reader sees fail.
    void Promise.resolve(renderToStream(app, nonce).pipeTo(writable) as unknown).catch((cause: unknown) => {
      console.error('[launchwright] The Solid stream failed', cause);
    });
    return readable;
  },
  headHtml: (opts) => serverHydrationScript(opts.nonce === undefined ? {} : { nonce: opts.nonce }),
};

/**
 * The page renderer of a Solid server entry (`entry-server.mjs`): `createServerRenderer` with the
 * Solid adapter. Compile the pages with `vite-plugin-solid` and `ssr: true`.
 */
export function createSolidServerEntry(
  opts: ServerEntryOptions & { pages: PageMap<SolidPage>; pageFiles?: Readonly<Record<string, string>>; root?: RootModule<SolidPage> },
): PageRenderer {
  return createServerRenderer(solidAdapter, opts);
}
