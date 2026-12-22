// @launchwrighthq/gpu/console: the console endpoints of the `gpu` module. The page is in
// `@launchwrighthq/gpu/console/react`.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { definePermissions } from '@launchwrighthq/rbac';
import { previewChangesEndpoint, saveChangesEndpoint } from './http/changes.mts';
import { readStateEndpoint } from './http/state.mts';

export { previewSchema, type PreviewView } from './http/changes.mts';
export { fleetViewSchema, type FleetView, savedValueSchema, type SavedValueView } from './http/state.mts';

/** `gpu.read`: read the GPU fleet, its limits and its spend in the console. */
export const gpuConsolePermissions = definePermissions('gpu', ['read']);

/**
 * The console endpoints under `/v1/console/gpu`:
 * - `GET /state` (`gpu.read`, query `environment`): the state that the control process wrote;
 * - `POST /preview` (`gpu.read`, body `{ environment, changes }`): the machines that a change stops;
 * - `POST /changes` (`console.settings.write`, body `{ environment, changes, reason }`): saves it.
 * Pass it to `consoleRoutes(app, { extensions: [gpuConsole] })`.
 */
export const gpuConsole: ConsoleExtension = {
  module: 'gpu',
  permissions: [gpuConsolePermissions],
  endpoints(a) {
    a.get('/gpu/state', readStateEndpoint, { id: 'console.gpu.state.get' });
    a.post('/gpu/preview', previewChangesEndpoint, { id: 'console.gpu.changes.preview' });
    a.post('/gpu/changes', saveChangesEndpoint, { id: 'console.gpu.changes.save' });
  },
};
