// @launchwrighthq/console/example: the example adapter of kind `console` for the example commands of
// `build`. Its default export is the adapter. Node only.
import { consoleExample } from './services/adapter.mts';

export { type ConsoleExampleAdapter, type ConsoleExampleEntry, consoleExample } from './services/adapter.mts';
export { appPropsOf, appRoutes, type AppRoutesOptions, captureRootPlugin, entryScript } from './services/app-routes.mts';
export { readExampleFixtures } from './services/fixtures.mts';
export default consoleExample;
