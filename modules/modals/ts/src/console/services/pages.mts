// @launchwrighthq/modals/console/react: the console pages of `modals`. A project passes them to
// `ConsoleApp` after the generic pages: `pages={[...genericPages(), ...modalsPages]}`.
import { defineUserTab, modulePage, type PageEntry, type UserTabDef } from '@launchwrighthq/console/react';
import { modalsFacts, userModalsFacts } from './page-facts.mts';
import { UserModals } from './user-modals.page.tsx';

export { MODAL_FIGURES } from './modals.page.tsx';
export { UserModals };

/** The modals tab of the user page `/users/:id`. Pass it to `ConsoleApp`: `userTabs={[...modalsUserTabs]}`. */
export const modalsUserTabs: readonly UserTabDef[] = [defineUserTab({ id: 'modals', label: 'Modals', module: 'modals', permission: 'modals.read', order: 50, component: UserModals })];

/** `/modals` ("All modals") and `/users/:id/modals` (the modals tab of a user). */
export const modalsPages: readonly PageEntry[] = [
  modulePage('modals', modalsFacts, () => import('./modals.page.tsx')),
  modulePage('modals', userModalsFacts, () => import('./user-modals.page.tsx')),
];
