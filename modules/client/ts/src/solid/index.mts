// @launchwrighthq/client/solid: the Solid adapter. The server side streams the app tree with
// `renderToStream`; the client side hydrates it with `@solidjs/router` and navigates without a
// document request. Compile pages with `vite-plugin-solid` and `ssr: true`.
export { head, type HeadArgs, type HeadFn, type HeadTags, type LoadArgs, type Loader, loader, type LoaderData, notFound, type PageModule, type PageProps, redirect } from '../services/page.mts';
export { type StartClientOptions, type StartedClient } from '../services/hydration.mts';
export { createSolidServerEntry, solidAdapter, type SolidPage } from './services/renderer.mts';
export { ClientOnly, type ClientOnlyProps } from './services/app.mts';
export { type SolidStartOptions, startClient, startClient as hydratePage } from './services/start.mts';
export { MiniAppContext, SessionGate, type SessionGateProps, useMiniApp } from './services/session-gate.mts';
export { NewVersionNotice, useNewVersion, useStore, useUpdateRequired } from './services/client.mts';
export { FactsProvider, useLocale, useMounted, useNow, useTimeZone, useViewport } from '@launchwrighthq/ui/solid';
