/// <reference types="vite/client" />

declare module 'virtual:lw-client-pages' {
  /** The pages by page name: one lazy import per page file below `src/pages`. */
  export const pages: Record<string, () => Promise<import('@launchwrighthq/client/solid').PageModule<import('@launchwrighthq/client/solid').SolidPage>>>;
}
