import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { createContext, useContext } from 'react';
import type { LabApi } from './api.mts';
import type { LabLocation } from './use-location.mts';

export interface LabContextValue {
  api: LabApi;
  win: Window;
  location: LabLocation;
  person: string | null;
  /** Keeps the name and returns true, or returns false for a name that the answer schema refuses. */
  setPerson(name: string): boolean;
  /** Loads an extension module by its URL. */
  loadModule(url: string): Promise<unknown>;
  /** Reads the experiment list again, after a pick or a drop. */
  refreshList(): void;
}

export const LabContext = createContext<LabContextValue | null>(null);

export function useLab(): LabContextValue {
  const value = useContext(LabContext);
  if (!value) throw new LaunchwrightError('lab.app.context', 'A Lab component renders outside LabApp. Render it inside LabApp.');
  return value;
}
