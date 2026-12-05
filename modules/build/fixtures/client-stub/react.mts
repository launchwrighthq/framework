// A fake of `@launchwrighthq/client/react` with the entry points that the generated entries call.
// React loads in `render` only: a dev server loads this file with no React render.
import type { FunctionComponent } from 'react';

export interface StubOptions {
  pages: Record<string, () => Promise<{ default: FunctionComponent }>>;
  pageFiles?: Record<string, string>;
  root?: { default?: FunctionComponent };
  mini?: boolean;
}

/** Records each start on `globalThis.__lwStarts`, so a test reads what the client entry passed. */
export async function startClient(opts: StubOptions): Promise<void> {
  const g = globalThis as { __lwStarts?: StubOptions[] };
  (g.__lwStarts ??= []).push(opts);
}

/** A renderer that renders one page with no document. */
export function createReactServerEntry(opts: StubOptions & Record<string, unknown>) {
  return {
    options: opts,
    async render(name: string): Promise<string> {
      // React is CommonJS: a dynamic import gives its exports as `default`.
      const [react, server, page] = await Promise.all([import('react'), import('react-dom/server'), opts.pages[name]!()]);
      const { createElement } = (react as { default?: typeof react }).default ?? react;
      const { renderToString } = (server as { default?: typeof server }).default ?? server;
      return renderToString(createElement(page.default));
    },
  };
}
