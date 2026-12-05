import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel/errors';
import { useLab } from '../context.mts';
import { useLoad } from '../use-load.mts';
import type { LabExtension } from './types.mts';

export interface ExtensionState {
  module: LabExtension | null;
  error: Error | null;
}

async function load(loadModule: (url: string) => Promise<unknown>, url: string): Promise<LabExtension> {
  try {
    return (await loadModule(url)) as LabExtension;
  } catch (err) {
    throw new LaunchwrightError('lab.extend.load', `extend.tsx did not load from ${url}: ${messageOf(err)}`, { cause: err });
  }
}

/** Loads `extend.tsx` through the app's Vite server. No URL means the experiment has no extension. */
export function useExtension(url: string | undefined): ExtensionState {
  const { loadModule } = useLab();
  const loaded = useLoad(url ? () => load(loadModule, url) : null, [url, loadModule]);
  return { module: loaded.data ?? null, error: loaded.error };
}
