// The example adapter of kind `console` for `lw example record` and `lw example build` of `build`.
// The recorder visits the sidebar routes and the UI elements pages; the build compiles the console
// app with the demo plugin, which answers the API from the fixtures in the browser.
import { resolve } from 'node:path';
import type { InlineConfig } from 'vite';
import { consoleDemo } from '../../vite/services/demo.mts';
import { appRoutes } from './app-routes.mts';
import { readExampleFixtures } from './fixtures.mts';

/** The fields of an entry of `build.examples` that the adapter reads. */
export interface ConsoleExampleEntry {
  name: string;
  /** The app folder, relative to the project root, such as `apps/console`. */
  app: string;
}

export interface ConsoleExampleAdapter {
  kind: 'console';
  /** The sidebar routes of the app for an operator with every leaf, then the UI elements pages. */
  routes(ctx: { root: string; entry: ConsoleExampleEntry }): Promise<string[]>;
  /** The Vite config of the demo build: the app config with `consoleDemo` and the fixtures of `fixturesDir`. */
  viteConfig(ctx: { root: string; entry: ConsoleExampleEntry; fixturesDir: string; base: string }): Promise<InlineConfig>;
}

export const consoleExample: ConsoleExampleAdapter = {
  kind: 'console',
  routes: ({ root, entry }) => appRoutes({ appDir: resolve(root, entry.app) }),
  async viteConfig({ root, entry, fixturesDir, base }) {
    const fixtures = await readExampleFixtures(fixturesDir);
    return { root: resolve(root, entry.app), configLoader: 'runner', plugins: [consoleDemo({ base, fixtures })] };
  },
};
