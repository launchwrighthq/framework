/// <reference types="vite/client" />

declare module 'virtual:lw-console-pages' {
  /** Each page file, as its path from the Vite root, with its module. */
  export const pageFiles: import('@launchwrighthq/console/react').PageFile[];
  export const pages: import('@launchwrighthq/console/react').PageEntry[];
}
