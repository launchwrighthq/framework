// A stream adapter with no UI library: it streams the page component when it is a string, and
// records each shell and option set that the renderer gives it. `serveRenderer` boots an app with
// a renderer of it and builds the Hono app of a route table.
import { buildHonoApp, httpProvider, PAGE_RENDERER, type PageRenderer, type RouteTable } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { PAYLOAD_ID, type PagePayload } from '../../src/index.mts';
import { clientProvider, type ShellProps, type StreamAdapter, type StreamOptions } from '../../src/services/server.mts';

export interface ServedRenderer {
  app: App;
  hono: ReturnType<typeof buildHonoApp>;
  lines: Array<Record<string, unknown>>;
}

/**
 * Boots an app with the http and client providers and `renderer` as `PAGE_RENDERER`. `before`
 * binds more values before boot. The config skips the server bundle of the default web app.
 */
export async function serveRenderer(renderer: (app: App) => PageRenderer, table: RouteTable, before: (app: App) => void = () => undefined): Promise<ServedRenderer> {
  const lines: Array<Record<string, unknown>> = [];
  const app = createApp({
    providers: [httpProvider, fixedSizingProvider, clientProvider],
    config: { client: { ssr: { missingBundle: 'skip' } } },
    logger: jsonLogger({ write: (line: string) => lines.push(JSON.parse(line) as Record<string, unknown>) }),
  });
  before(app);
  app.instance(PAGE_RENDERER, renderer(app));
  await app.boot();
  return { app, hono: buildHonoApp(app, [table]), lines };
}

/** The page payload of a served document. */
export function payloadOf(html: string): PagePayload {
  const start = html.indexOf(`id="${PAYLOAD_ID}"`);
  const open = html.indexOf('>', start) + 1;
  return JSON.parse(html.slice(open, html.indexOf('</script>', open))) as PagePayload;
}

/** A fake page component: the markup itself, or a function that throws during the render. */
export type FakeComponent = string | (() => never);

export interface FakeAdapter extends StreamAdapter<FakeComponent> {
  calls: Array<{ shell: ShellProps<FakeComponent>; opts: StreamOptions }>;
}

const ENCODER = new TextEncoder();

/** The markup of the content that `payload.content` names, inside root when root has a wrapper. */
function markupOf(shell: ShellProps<FakeComponent>): string {
  const { content } = shell.payload;
  const part = content === 'fallback' ? shell.page.fallback : content === 'not-found' ? shell.root?.notFound : content === 'error' ? shell.root?.error : shell.page.default;
  if (typeof part === 'function') part();
  const inner = typeof part === 'string' ? part : '';
  const wrapper = shell.root?.default;
  return typeof wrapper === 'string' ? wrapper.replace('{children}', inner) : inner;
}

export function fakeAdapter(opts: { headHtml?: (o: { nonce?: string }) => string } = {}): FakeAdapter {
  const calls: FakeAdapter['calls'] = [];
  return {
    library: 'solid',
    calls,
    async stream(shell, streamOpts) {
      calls.push({ shell, opts: streamOpts });
      const markup = markupOf(shell);
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(ENCODER.encode(markup));
          controller.close();
        },
      });
    },
    ...(opts.headHtml === undefined ? {} : { headHtml: opts.headHtml }),
  };
}
