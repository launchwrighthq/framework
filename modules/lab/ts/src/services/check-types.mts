import type { LabGit } from './git.mts';
import type { ProcessResult } from './process.mts';

/** One failure of `lw lab check`. `slug` is the experiment folder, `kit/<kit>` for a story, or '' for `lab/` as a whole. */
export interface CheckFailure {
  slug: string;
  message: string;
  fix: string;
}

/** An experiment that uses a custom page or an extension. A notice does not fail the check. */
export interface CheckNotice {
  slug: string;
  kind: 'custom' | 'extend';
  reason: string;
}

export interface CheckReport {
  failures: CheckFailure[];
  notices: CheckNotice[];
}

export interface CheckOptions {
  /** The largest tracked file in `lab/`, in bytes (`modules.lab.maxFileBytes`). */
  maxFileBytes?: number;
  /** The test names of `abtests` when the project has the module. Undefined skips the `abtest` check. */
  abtestNames?: string[];
  /** The Vite config of the client (`modules.lab.client`). Its folder holds the tsconfig of `ui` variants. */
  client?: string;
  /** The other Vite configs whose kit renders stories (`modules.lab.apps`). With `client`, they load the stories of `lab/kit/`. */
  apps?: string[];
  git?: LabGit;
  /** Runs the type checker. Defaults to a child process. */
  runTsc?: (tsc: string, args: string[], cwd: string) => Promise<ProcessResult>;
}
