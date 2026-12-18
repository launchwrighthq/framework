// The demo entry of a client example and its document. The entry starts the demo (platform,
// recorded API, banner, UI elements pages and payload), then `startClient` renders the page of the
// URL in the browser. Every import is an absolute path or a package that the app resolves.
import { CLIENT_ENTRY_URL, ownModuleScript } from '@launchwrighthq/kernel';
import type { ClientRoute } from '../../services/document.mts';

/** The URL of the demo entry in the document. */
export const DEMO_ENTRY_URL = '/@lw/client-demo-entry';

/** The document of an app with no `index.html`. */
export const DEMO_TEMPLATE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head>
  <body></body>
</html>
`;

export interface DemoEntryOptions {
  kit: 'react' | 'solid';
  /** The page files by page name, as absolute paths. */
  pages: Readonly<Record<string, string>>;
  /** The absolute `src/root.tsx` of the app, or null. */
  rootFile: string | null;
  routes: readonly ClientRoute[];
  /** The recorded answers. */
  fixtures: readonly unknown[];
  apiPattern: string;
  platforms?: readonly string[] | undefined;
  /** The absolute story index of the kit: `@launchwrighthq/ui/<kit>/stories`. */
  stories: string;
  /** The absolute theme CSS files. */
  css: readonly string[];
}

const json = (value: unknown): string => JSON.stringify(value);
const path = (file: string): string => json(file.replace(/\\/g, '/'));

/** The element factory of each kit: a tag with attributes, or a component with props. */
const KIT_PARTS: Record<DemoEntryOptions['kit'], string> = {
  solid: `import { createComponent } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { startClient } from '@launchwrighthq/client/solid';
const el = (type, props, ...children) => (typeof type === 'string' ? createComponent(Dynamic, { component: type, ...props, children }) : createComponent(type, props));`,
  react: `import { createElement } from 'react';
import { startClient } from '@launchwrighthq/client/react';
const el = (type, props, ...children) => {
  if (typeof type !== 'string' || !('class' in props)) return createElement(type, props, ...children);
  const { class: className, ...rest } = props;
  return createElement(type, { ...rest, className }, ...children);
};`,
};

/** The source of the demo entry. */
export function demoEntrySource(o: DemoEntryOptions): string {
  const pages = Object.entries(o.pages).map(([name, file]) => `  ${json(name)}: () => import(${path(file)}),`);
  return [
    ...o.css.map((file) => `import ${path(file)};`),
    KIT_PARTS[o.kit],
    `import { startDemo } from '@launchwrighthq/client/demo';`,
    `import { stories } from ${path(o.stories)};`,
    o.rootFile === null ? 'const root = undefined;' : `import * as root from ${path(o.rootFile)};`,
    'const pages = {',
    ...pages,
    '};',
    `const demo = startDemo({ fixtures: ${json(o.fixtures)}, routes: ${json(o.routes)}, base: import.meta.env.BASE_URL, apiPattern: ${json(o.apiPattern)},${
      o.platforms === undefined ? '' : ` platforms: ${json(o.platforms)},`
    } uiElements: { stories, el } });`,
    'void startClient({ pages: { ...pages, ...demo.pages }, root, mini: false, notice: false });',
    '',
  ].join('\n');
}

/** A `<script>` element with no content. */
const EMPTY_SCRIPT = /<script\b[^>]*>\s*<\/script>/gi;

/**
 * The document of the demo build: the page element at `<!--ssr-body-->` and the demo entry at
 * `<!--ssr-scripts-->`, else both before `</body>`. The other markers go, and so do the generated
 * entry and an own entry of the app (`src/main.tsx`): the demo entry starts the pages itself.
 */
export function demoHtml(html: string): string {
  const app = '<div id="app"></div>';
  const script = `<script type="module" src="${DEMO_ENTRY_URL}"></script>`;
  const isEntry = (tag: string): boolean => tag.includes(`src="${CLIENT_ENTRY_URL}"`) || ownModuleScript(tag);
  let out = html.replace(EMPTY_SCRIPT, (tag) => (isEntry(tag) ? '' : tag)).replace('<!--ssr-head-->', '');
  out = out.includes('<!--ssr-body-->') ? out.replace('<!--ssr-body-->', app) : out.replace('</body>', `${app}</body>`);
  return out.includes('<!--ssr-scripts-->') ? out.replace('<!--ssr-scripts-->', script) : out.replace('</body>', `${script}</body>`);
}
