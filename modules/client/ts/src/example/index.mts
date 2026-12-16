// @launchwrighthq/client/example: the example adapter of kind `client`, which `lw example` of the
// `build` module loads as the default export. It runs in Node, at record and build time.
import { clientExampleAdapter } from './services/adapter.mts';

export { type ClientExampleAdapter, clientExampleAdapter } from './services/adapter.mts';
export { DEMO_ENTRY_URL, type DemoEntryOptions, demoEntrySource, demoHtml } from './services/entry.mts';
export { AUTH_FLOW_PAGE, type ClientExampleEntry, clientRoutesOf, exampleClientRoutes, nameRoute, pageFiles, recorderPaths } from './services/routes.mts';
export { clientDemoPlugin, DEMO_SKIPPED_PLUGINS, type DemoConfigContext, type DemoPlugin, type DemoViteConfig, demoViteConfig, keptPlugin, loadAppConfig, readFixtures } from './services/vite-config.mts';

export default clientExampleAdapter;
