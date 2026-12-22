// The prompt folders of config `llm.prompts`: the shared folder and the folder of each app.
import { resolve } from 'node:path';
import type { LlmConfig } from '../config.mts';

/** One prompt folder. `key` is its config key and `path` its absolute path. */
export interface PromptDir {
  key: string;
  dir: string;
  path: string;
  /** The app of a `prompts.dirs` entry. Undefined for `prompts.dir`. */
  app?: string;
}

/** Every folder: `prompts.dir` first, then each `prompts.dirs` entry. A relative one starts at `root`. */
export function promptDirs(cfg: Pick<LlmConfig, 'prompts'>, root: string): PromptDir[] {
  const { dir, dirs } = cfg.prompts;
  const shared: PromptDir[] = dir === undefined ? [] : [{ key: 'llm.prompts.dir', dir, path: resolve(root, dir) }];
  return [...shared, ...Object.entries(dirs).map(([app, own]) => ({ key: `llm.prompts.dirs.${app}`, dir: own, path: resolve(root, own), app }))];
}

/** The folder that app `target` (`<app>` or `<app>.<process>`) reads: its own entry, else `prompts.dir`. */
export function promptDirOf(cfg: Pick<LlmConfig, 'prompts'>, target: string | undefined, root: string): PromptDir | undefined {
  const app = target?.split('.')[0];
  const all = promptDirs(cfg, root);
  return all.find((d) => d.app !== undefined && d.app === app) ?? all.find((d) => d.app === undefined);
}
