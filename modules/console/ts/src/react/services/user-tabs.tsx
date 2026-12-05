// The tab registry of the user page `/users/:id`. A module or the project defines
// a tab with `defineUserTab` and passes it to `ConsoleApp` in `userTabs`. So a module adds a tab
// and neither `auth` nor `console` imports that module.
import { type ComponentType, createContext } from 'react';
import { visibleWidgets } from './widgets.tsx';

const ID = /^[a-z][a-z0-9.-]*$/;

export interface UserTabDef {
  /** A stable id, for example `modals`. The query `?tab=<id>` of the user page selects it. */
  readonly id: string;
  readonly label: string;
  /** The leaf that shows the tab, or null for every operator who opens the user page. */
  readonly permission: string | null;
  /** The module the tab needs. Absent: a project tab. */
  readonly module?: string;
  /** The place of the tab, smaller first. Default 100. */
  readonly order: number;
  readonly component: ComponentType<{ userId: string }>;
}

export type UserTabInput = Omit<UserTabDef, 'order' | 'permission'> & { order?: number; permission?: string | null };

/** Declares a user tab. Throws for an id that is not lower case words with `.` or `-`. */
export function defineUserTab(input: UserTabInput): UserTabDef {
  if (!ID.test(input.id)) throw new Error(`User tab id "${input.id}" is not valid. Use lower case words joined by "." or "-".`);
  return Object.freeze({ ...input, order: input.order ?? 100, permission: input.permission ?? null });
}

/** The user tabs of the app. `ConsoleApp` provides the list it gets in `userTabs`. */
export const UserTabContext = createContext<readonly UserTabDef[]>([]);

/** The tabs that the operator may see, in tab order: the module is installed and the leaf is held. A later tab with the same id wins. */
export function visibleUserTabs(tabs: readonly UserTabDef[], can: (p: string | null) => boolean, modules: readonly string[]): UserTabDef[] {
  return visibleWidgets(tabs, can, modules).sort((a, b) => a.order - b.order);
}
