// The part of the Vite plugin interface that the plugins of this package fill. Vite is an
// optional peer, so the package declares the shape itself: a project without Vite still reads the
// types of the package root. A `VitePlugin` goes into the `plugins` list of a Vite config as it is.

/** A tag that an HTML hook adds to `index.html`. */
export interface HtmlTag {
  tag: string;
  attrs?: Record<string, string>;
  children?: string;
  injectTo?: 'head' | 'body' | 'head-prepend' | 'body-prepend';
}

/** What an HTML hook reads of the request. */
export interface HtmlHookContext {
  /** The address of the request, with its query. A build has none. */
  originalUrl?: string;
  /** The dev server. A build has none. */
  server?: { config: { logger: { error(message: string): void } } };
}

/** Gives the tags of one `index.html`, or the whole document. */
export type HtmlHook = (html: string, ctx: HtmlHookContext) => HtmlTag[] | string | Promise<HtmlTag[] | string>;

/** What `generateBundle` calls on the plugin context. */
export interface BundleContext {
  emitFile(file: { type: 'asset'; fileName: string; source: string }): string;
}

export interface VitePlugin {
  name: string;
  apply?: 'serve' | 'build';
  applyToEnvironment?(environment: { config: { consumer: string } }): boolean;
  configResolved?(config: { base: string }): void;
  transformIndexHtml?: HtmlHook | { order: 'pre' | 'post'; handler: HtmlHook };
  generateBundle?(this: BundleContext, options: unknown, bundle: Record<string, { fileName: string }>): Promise<void>;
}
