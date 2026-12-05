// @launchwrighthq/modals/core: the UI-free modal arbiter. It runs in the browser and imports no UI
// library. The Solid adapter is `@launchwrighthq/modals/solid`, the React adapter `/react`.
export {
  type Arbiter,
  ARBITER_DEFAULTS,
  type ArbiterConfig,
  type ArbiterFailure,
  browserStorage,
  createArbiter,
  type ModalCandidate,
  type ModalMoment,
  type OverlayReader,
  type SlotSources,
  type SlotStorage,
} from './services/arbiter.mts';
export { defineModalRanks, rankRows } from './services/ranks.mts';
export { EVENTS_PATH, fetchRecorder, type FetchRecorderOptions, type ModalRecorder } from './services/recorder.mts';
export { MODAL_ID, MODAL_OUTCOMES, MODAL_SURFACES, type ModalEventRequest, type ModalOutcome, type ModalShowFacts, type ModalSurface } from './services/wire.mts';
