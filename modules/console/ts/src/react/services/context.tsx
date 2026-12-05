// The console context: the client, the signed-in operator, the leaves, the console kind and the
// labels. The shell provides it; every page and kit part reads it with `useConsole()`.
import type { ToastStore } from '@launchwrighthq/ui/react';
import { createContext, useContext } from 'react';
import type { Me } from '../../services/wire.mts';
import type { ConsoleClient } from './client.mts';
import type { Translate } from './i18n.mts';

export interface ConsoleContextValue {
  client: ConsoleClient;
  me: Me;
  /** True when the operator holds the leaf. `null` is always true. */
  can(permission: string | null): boolean;
  /** True in the tenant console. */
  tenant: boolean;
  t: Translate;
  toasts: ToastStore;
  /** Reads `me` again, for example after a role change. */
  refreshMe(): void;
}

export const ConsoleContext = createContext<ConsoleContextValue | null>(null);

export function useConsole(): ConsoleContextValue {
  const value = useContext(ConsoleContext);
  if (value === null) throw new Error('useConsole runs outside <ConsoleApp>.');
  return value;
}

/** True when the operator holds the leaf. */
export function useCan(permission: string | null): boolean {
  return useConsole().can(permission);
}
