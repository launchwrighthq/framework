// A fake of `@launchwrighthq/client/solid` with the entry points that the generated entries call.
import { createComponent, type JSX } from 'solid-js';
import { renderToString } from 'solid-js/web';

type Component = (props: { children?: JSX.Element }) => JSX.Element;

export interface StubOptions {
  pages: Record<string, () => Promise<{ default: Component }>>;
  pageFiles?: Record<string, string>;
  root?: { default?: Component };
  mini?: boolean;
}

/** Records each start on `globalThis.__lwStarts`, so a test reads what the client entry passed. */
export async function startClient(opts: StubOptions): Promise<void> {
  const g = globalThis as { __lwStarts?: StubOptions[] };
  (g.__lwStarts ??= []).push(opts);
}

/** A renderer that renders one page inside the root component, with no document. */
export function createSolidServerEntry(opts: StubOptions & Record<string, unknown>) {
  return {
    options: opts,
    async render(name: string): Promise<string> {
      const page = await opts.pages[name]!();
      const Root: Component = opts.root?.default ?? ((props) => props.children);
      return renderToString(() =>
        createComponent(Root, {
          get children() {
            return createComponent(page.default, {});
          },
        }),
      );
    },
  };
}
