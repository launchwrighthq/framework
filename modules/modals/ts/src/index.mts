// The public API of @launchwrighthq/modals: the server part (provider, route, table, show records,
// fold hook) and the wire types. The browser arbiter is `@launchwrighthq/modals/core`, with the
// adapters `/solid` and `/react`.
export { type ModalsConfig, modalsConfig } from './config.mts';
export { defineModalRanks, rankRows } from './core/services/ranks.mts';
export { MODAL_ID, MODAL_OUTCOMES, MODAL_SURFACES, type ModalEventRequest, type ModalOutcome, type ModalShowFacts, type ModalSurface } from './core/services/wire.mts';
export { modalEventSchema, recordEvent } from './http/events.mts';
export { modalsPermissions } from './permissions.mts';
export { modalsProvider } from './provider.mts';
export { modalsRoutes, modalsRouteTable } from './routes.mts';
export { modalsEvents, modalsTables } from './schema.mts';
export {
  adoptVisitorModalEvents,
  foldModalEvents,
  ModalEvents,
  type ModalEventsOptions,
  type ModalSubject,
  type ModalTotals,
  type ModalTracker,
  type ProofCheck,
  type ShownSpan,
  type UserModal,
} from './services/events.mts';
export { modalsFoldHook } from './services/fold-hook.mts';
export { MODAL_EVENTS, MODALS_PROOF_CHECK } from './tokens.mts';
