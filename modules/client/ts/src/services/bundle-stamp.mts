// The stamp of the client bundle. The `build` presets define `import.meta.env.LW_VERSION` and
// `import.meta.env.LW_RELEASE`. Code that no Vite build compiled reads
// `0.0.0` and `dev`.
import { DEV_RELEASE, NO_VERSION } from '@launchwrighthq/kernel/stamp';

declare global {
  // The same shape as `vite/client`, so the two declarations merge.
  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
  interface ImportMetaEnv {
    readonly LW_VERSION?: string;
    readonly LW_RELEASE?: string;
  }
}

/** The version and the release id that the build wrote into the bundle. */
export interface BundleStamp {
  version: string;
  release: string;
}

function filled(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}

/** The stamp of this bundle. A dev server gives release `dev`. */
export function bundleStamp(): BundleStamp {
  // The literal `import.meta.env` text: Vite and Vitest replace only that form.
  const env = import.meta.env as ImportMetaEnv | undefined;
  return { version: filled(env?.LW_VERSION) ?? NO_VERSION, release: filled(env?.LW_RELEASE) ?? DEV_RELEASE };
}
