// @launchwrighthq/lab/app: the Lab app that `lw lab open` serves through its own Vite server.
import { fileURLToPath } from 'node:url';

/** The Vite root of the app: the folder that holds `index.html`, `main.tsx` and `lab.css`. */
export const appRoot = fileURLToPath(new URL('./services/', import.meta.url));

export type { LabExtension, LabExtensionApi, LabExtensionProps, LabExtensionSlot } from './services/extend/types.mts';
export type { LabSdk } from './services/sdk.mts';
