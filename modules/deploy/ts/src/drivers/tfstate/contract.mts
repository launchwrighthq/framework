import type { Driver } from '@launchwrighthq/kernel';

/** The version of the Terraform state driver interface. A breaking change bumps it. */
export const TFSTATE_SPEC_VERSION = '1';

/** The state of one Terraform root of one environment of one project. */
export interface StateRef {
  project: string;
  environment: string;
  /** The folder name of the root. */
  root: string;
}

/** How a store locks a root against a second run. */
export type StateLock = 'lockfile' | 'dynamodb' | 'service' | 'file' | 'none';

/** The block of `lw_state_override.tf.json`. It never holds a secret value. */
export type BackendBlock =
  | { kind: 'backend'; type: 's3' | 'local'; settings: Record<string, unknown> }
  | { kind: 'cloud'; settings: Record<string, unknown> };

/** Where the state of a root lives: the primary store, which holds the lock and takes every write. */
export interface TfStateDriver extends Driver {
  block(ref: StateRef): BackendBlock;
  /** The backend settings that hold a secret, read from the run env. They go to a 0600 file. */
  secretSettings(env: Readonly<Record<string, string>>): Record<string, string>;
  /** The env keys that the store needs. */
  requires(): string[];
  lock(): StateLock;
  /** The lines that each plan prints for this store, such as the no-lock warning. */
  warnings(ref: StateRef): string[];
  /** The lowest Terraform version that the block needs, such as `1.10.0`, or undefined. */
  minTerraform(): string | undefined;
  /** A check before `init` that needs the network, such as the HCP workspace mode. */
  preflight?(ref: StateRef, env: Readonly<Record<string, string>>): Promise<void>;
  /**
   * Writes the first state of an empty store with the lineage and serial of `state`, through the
   * API of the store. A store that gives a pushed state a new lineage and then refuses to change it,
   * such as HCP Terraform, has it, so a restore keeps the lineage of its source.
   */
  seed?(ref: StateRef, env: Readonly<Record<string, string>>, state: Uint8Array, meta: { run: string }): Promise<void>;
  /** True when the store refuses a state of another lineage once it holds a state. */
  readonly fixedLineage?: boolean;
}

/** One state version, as a mirror lists it. */
export interface StateVersion {
  lineage: string;
  serial: number;
  /** The sha256 of the state JSON, in hex. */
  sha256: string;
  /** When the mirror stored the copy, in ISO 8601, when the store gives it. */
  time?: string;
}

/** A copy store of state versions. The primary stays the truth. */
export interface StateMirror {
  readonly name: string;
  /** A failed write of a required mirror fails the step. Others warn. */
  readonly required: boolean;
  /** Every version of the root that the mirror holds, oldest first. */
  versions(ref: StateRef): Promise<StateVersion[]>;
  /**
   * Writes one version. `present` when the newest copy has the same serial and hash. Throws
   * `deploy.state.diverged` on the same serial with another hash, `deploy.state.lineage` on
   * another lineage.
   */
  write(ref: StateRef, state: Uint8Array, meta: { run: string }): Promise<'written' | 'present'>;
  /** The state JSON of one serial, else the newest. Throws `deploy.state.missing` when absent. */
  read(ref: StateRef, serial?: number): Promise<Uint8Array>;
}

/** The result of one mirror write of a step. */
export interface MirrorWrite {
  mirror: string;
  root: string;
  serial: number;
  status: 'written' | 'present' | 'failed';
  /** The error code of a failed write. */
  code?: string;
}
