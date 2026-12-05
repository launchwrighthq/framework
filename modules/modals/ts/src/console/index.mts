// @launchwrighthq/modals/console: the console endpoints of `modals`. The pages are in
// `@launchwrighthq/modals/console/react`.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { listModals, listUserModals } from './http/modals.mts';

export { listModals, listUserModals, type ModalTotalsView, modalTotalsSchema, type UserModalView, userModalSchema } from './http/modals.mts';

/**
 * `GET /v1/console/modals?from&to` and `GET /v1/console/users/:id/modals`, both with the leaf
 * `modals.read`. Pass it to `consoleRoutes(app, { extensions: [modalsConsole] })`.
 */
export const modalsConsole: ConsoleExtension = {
  module: 'modals',
  endpoints(a) {
    a.get('/modals', listModals, { id: 'console.modals.list' });
    a.get('/users/:id/modals', listUserModals, { id: 'console.modals.user' });
  },
};
