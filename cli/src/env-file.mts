// The two sources of values for a command: the env file of `lw --env <name>` and the operator env file.
import { join } from 'node:path';
import { envFilePath, parseDevConfig, readEnvFile } from '@launchwrighthq/dev';
import { type RunKeySet, runKeySet } from '@launchwrighthq/env';
import { loadProject, type LoadedProject } from './loader.mts';

/** The operator env file of a run when no `--env-file` names another. */
const OPERATOR_ENV_FILE = '.env.ci';

/** The env file of `--env`: the file that `lw dev` reads (config `dev.envFiles`). */
export function envFileOf(project: Pick<LoadedProject, 'root' | 'env' | 'sections'>): string {
  return envFilePath(project.root, parseDevConfig(project.sections).envFiles, project.env);
}

/**
 * Set to `1` by `lw verify` of the `ci` module for its steps. Each step is a new process, and it must
 * read the config as the gate does: with the shell only, so a gate gives one result on each machine.
 */
const SHELL_CONFIG_KEY = 'LW_SHELL_CONFIG';

/**
 * `project` with its config evaluated again, with the env file of `--env` under the process
 * environment: a key that the shell sets wins. A missing file gives no values. A step of `lw verify`
 * keeps `project` as it is.
 */
export async function withEnvFile(project: LoadedProject): Promise<LoadedProject> {
  if (process.env[SHELL_CONFIG_KEY] === '1') return project;
  const values = await readEnvFile(envFileOf(project), false);
  return loadProject(project.root, project.env, { vars: { ...values, ...process.env } });
}

/**
 * The key set of a run in `environment`: the operator env file, then `LW_CI_SECRETS`, then the
 * shell, then the environment keys. The default file may be missing. A named `file` may not.
 */
export async function operatorKeySet(root: string, environment: string, file?: string): Promise<RunKeySet> {
  const values = await readEnvFile(file ?? join(root, OPERATOR_ENV_FILE), file !== undefined);
  return runKeySet({ file: values, shell: process.env, environment });
}
