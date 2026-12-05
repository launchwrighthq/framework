// The release of the console bundle. `consolePreset` of `build` defines `import.meta.env.LW_RELEASE`.
// The same reader as `bundleStamp` of `client`, which console does not depend on.

/** `DEV_RELEASE` of the kernel. The console bundle imports no server package. */
const DEV_RELEASE = 'dev';

declare global {
  // The same shape as `vite/client`, so the declarations merge.
  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
  interface ImportMetaEnv {
    readonly LW_VERSION?: string;
    readonly LW_RELEASE?: string;
  }
}

/** The release id of this bundle, or `dev` for a dev server and code that no Vite build compiled. */
export function bundleRelease(): string {
  // The literal `import.meta.env` text: Vite and Vitest replace only that form.
  const env = import.meta.env as ImportMetaEnv | undefined;
  const release = env?.LW_RELEASE;
  return release === undefined || release === '' ? DEV_RELEASE : release;
}
