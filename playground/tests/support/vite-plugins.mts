// The Vite plugins of the playground tests. vite-plugin-solid compiles the client pages, the Solid
// sign-in screens of `auth`, the Solid kit of `ui` and `@solidjs/router`: as SSR output in Node,
// hydratable in jsdom.
// The console pages are React, so oxc compiles JSX for React. `pageDiscovery` gives the page
// files of the console app, as the Vite config of `apps/console` does.
import { pageDiscovery } from '@launchwrighthq/console/vite';
import solid from 'vite-plugin-solid';
import type { TestProjectInlineConfiguration } from 'vitest/config';

/**
 * The Solid files: the client pages, the Solid sign-in screens of `auth`, the Solid kit of `ui`
 * that they render, and the JSX source of `@solidjs/router`, which the Solid adapter of `client`
 * renders around each page.
 */
export const SOLID_FILES = [
  /\/apps\/client\/src\/.*\.tsx$/,
  /\/auth\/(ts\/)?src\/ui\/services\/solid\/.*\.tsx$/,
  /\/ui\/(ts\/)?src\/solid\/.*\.tsx$/,
  /\/@solidjs\/router\/dist\/.*\.jsx$/,
  /[\\/]lucide-solid[\\/]dist[\\/]source[\\/].*\.jsx$/,
];

/**
 * The `ssr` options of a Vite server that renders the Solid kit. lucide-solid ships its icons as
 * JSX source, so Vite compiles them and Node never loads them as they are.
 */
export const LUCIDE_SSR = { noExternal: ['lucide-solid'] };
const lucideInline = { name: 'lucide-inline', config: () => ({ ssr: LUCIDE_SSR, test: { server: { deps: { inline: [/lucide-solid/] } } } }) };

/** The `plugins` and `oxc` of a playground test project, for the Node or the jsdom environment. */
export function playgroundPlugins(env: string): Pick<TestProjectInlineConfiguration, 'plugins' | 'oxc'> {
  return {
    plugins: [
      env === 'dom' ? solid({ include: SOLID_FILES, solid: { hydratable: true } }) : solid({ ssr: true, include: SOLID_FILES }),
      pageDiscovery({ dir: 'apps/console/src' }),
      lucideInline,
    ],
    oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  };
}
