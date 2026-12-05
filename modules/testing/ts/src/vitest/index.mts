// Vite loads a config file's package imports with Node's type stripping, which refuses some
// TypeScript in the framework sources (parameter properties in the kernel). So this entry loads
// the preset through tsx, which compiles every file it imports.
import { tsImport } from 'tsx/esm/api';
import type * as Preset from './services/preset.mts';
import type * as Projects from './services/projects.mts';

export type { LwVitestOptions } from './services/preset.mts';
export type { WorkspacePackage } from './services/projects.mts';

const preset = (await tsImport('./services/preset.mts', import.meta.url)) as typeof Preset;
const projects = (await tsImport('./services/projects.mts', import.meta.url)) as typeof Projects;

export const lwVitest: typeof Preset.lwVitest = preset.lwVitest;
export const workspacePackages: typeof Projects.workspacePackages = projects.workspacePackages;
