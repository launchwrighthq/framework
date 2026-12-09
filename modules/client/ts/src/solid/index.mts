// @launchwrighthq/client/solid: the browser side of the Solid adapter. It hydrates the app tree
// with `@solidjs/router` and navigates without a document request. The server side is
// `@launchwrighthq/client/solid/server`, which streams the tree with `renderToStream`. Compile pages
// with `vite-plugin-solid` and `ssr: true`.
export { head, type HeadArgs, type HeadFn, type HeadTags, type LoadArgs, type Loader, loader, type LoaderData, notFound, type PageModule, type PageProps, redirect } from '../services/page.mts';
export { type StartClientOptions, type StartedClient } from '../services/hydration.mts';
export type { SolidPage } from './services/renderer.mts';
export { ClientOnly, type ClientOnlyProps } from './services/app.mts';
export { type SolidStartOptions, startClient, startClient as hydratePage } from './services/start.mts';
export { MiniAppContext, SessionGate, type SessionGateProps, useMiniApp } from './services/session-gate.mts';
export { NewVersionNotice, useNewVersion, useStore, useUpdateRequired } from './services/client.mts';
export { FactsProvider, useLocale, useMounted, useNow, useTimeZone, useViewport } from '@launchwrighthq/ui/solid';
