import type { Driver } from '@launchwrighthq/kernel';

/** The version of the stack target interface. A breaking change bumps it. */
export const TARGET_SPEC_VERSION = '1';

/**
 * Capabilities of a stack target.
 * - `start`: apply() also runs `docker compose up -d` for the project. Without it, apply() only
 *   puts the files in place, and a person or a pipeline starts the stack.
 */
export const TARGET_CAPABILITIES = ['start'] as const;
export type TargetCapability = (typeof TARGET_CAPABILITIES)[number];

/** What `lw monitoring up` hands to a target. */
export interface StackBundle {
  /** The compose project name. */
  project: string;
  /** File content by path relative to the stack folder: `compose.yml`, the config files. */
  files: Record<string, string>;
  /**
   * The secret values by env variable name. The target writes them to the `.env` file next to
   * `compose.yml`, readable by its owner only. It never logs them, returns them or puts them in an error.
   */
  env: Record<string, string>;
}

export interface ApplyResult {
  /** The driver name. */
  target: string;
  /** Where the files are, for example a folder or `host:/opt/monitoring`. */
  location: string;
  /** The paths it wrote, sorted. The `.env` file is not in the list. */
  files: string[];
  /** True when the target ran `docker compose up -d`. */
  started: boolean;
  detail: string;
}

/**
 * A place that runs the stack: the `compose-ssh` target of the `deploy` module, a
 * local folder, or a fake. A path that is absolute or leaves the stack folder throws
 * LaunchwrightError `monitoring.target.path` before anything is written.
 */
export interface StackTarget extends Driver {
  apply(bundle: StackBundle): Promise<ApplyResult>;
}
