// `lw install`: the package install of a project. With LW_FRAMEWORK_DIR it links the framework
// packages to that checkout (link mode). Without it, it restores the pins.
import { resolve } from 'node:path';
import { findProjectRoot, notFoundMessage, PROJECT_MARKER } from '../project.mts';
import type { CliContext, CommandSpec } from '../registry.mts';
import { linkFramework, restorePins } from '../services/link-install.mts';
import { spawnInherit, type Spawner } from './python.mts';

export const FRAMEWORK_DIR_VAR = 'LW_FRAMEWORK_DIR';

export interface InstallCommandOptions {
  spawner?: Spawner;
  /** The variables of the run. Default: the process environment. */
  vars?: NodeJS.ProcessEnv;
}

export function installCommand(ctx: CliContext, opts: InstallCommandOptions = {}): CommandSpec {
  return {
    name: 'install',
    summary: `Install the packages of the project; with ${FRAMEWORK_DIR_VAR}=<framework checkout>, link the framework packages to it`,
    async run() {
      const root = findProjectRoot(ctx.cwd);
      if (root === null) {
        process.stderr.write(`${notFoundMessage(PROJECT_MARKER, ctx.cwd)}\n`);
        return 2;
      }
      const env = opts.vars ?? process.env;
      const install = { spawner: opts.spawner ?? spawnInherit, env, out: (line: string) => process.stdout.write(`${line}\n`) };
      const dir = env[FRAMEWORK_DIR_VAR];
      return dir ? linkFramework(root, resolve(ctx.cwd, dir), install) : restorePins(root, install);
    },
  };
}
