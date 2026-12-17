// The state flow of a Terraform root, which the `infra` step and the `aws` target share: init
// against the block of a state driver, the empty-primary guard, the mirror writes and the cleanup.
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { BackendBlock, MirrorWrite, StateMirror, StateRef, TfStateDriver } from '../drivers/tfstate/contract.mts';
import { checkEmptyPrimary, type MirrorEntry, type MirrorOptions, mirrorFor, mirrorWarnings, type StateSeal, stateSealOf, syncMirrors } from './state-mirrors.mts';
import type { TerraformRunner } from './terraform.mts';
import { removeOverride, terraformVersionOk, writeOverride } from './tfstate-override.mts';

export interface StateRunOptions {
  /** The primary store. */
  driver: TfStateDriver;
  mirrors: readonly StateMirror[];
  /** The run env: the store keys of the driver. */
  env: Readonly<Record<string, string>>;
  /** The run id that each mirror copy records. */
  run: string;
  /** Prints one line of step or plan output. */
  log(line: string): void;
  /** `--allow-empty-state`: passes the empty-primary guard. */
  allowEmptyState?: boolean;
  /**
   * Init with the block's settings as `-backend-config` values and no override file. The `aws`
   * target sets it for a `state` table with no `driver`, so an old config inits as before.
   */
  legacy?: boolean;
}

/** The mirror builders of a run. Tests pass fakes. */
export type MirrorBuilders = Pick<MirrorOptions, 'storageFor' | 'hcp'>;

/** The mirrors of `state.mirrors`. An object store mirror throws `deploy.state.seal-key` here, before Terraform runs. */
export function stateMirrors(
  entries: readonly MirrorEntry[],
  opts: StateSeal & { env: Readonly<Record<string, string>>; project: string; environment: string; keep: number; builders?: MirrorBuilders },
): StateMirror[] {
  const base: MirrorOptions = { env: opts.env, prefix: `${opts.project}/${opts.environment}`, keep: opts.keep, ...stateSealOf(opts), ...opts.builders };
  return entries.map((entry) => mirrorFor(entry, base));
}

/** A string of a backend config file: a JSON string is an HCL string once `${` and `%{` are escaped. */
function hclString(value: string): string {
  return JSON.stringify(value).replaceAll('${', '$${').replaceAll('%{', '%%{');
}

/**
 * Deletes `.terraform/terraform.tfstate` of a root. It is the cache of the backend settings, which
 * `init` writes again, and it holds the secret settings of the last init.
 */
async function removeBackendCache(dir: string): Promise<void> {
  const file = join(dir, '.terraform', 'terraform.tfstate');
  try {
    await rm(file, { force: true });
  } catch (cause) {
    throw new LaunchwrightError('deploy.state.cleanup', `cannot delete ${file}, the backend cache of the root`, { cause, context: { file } });
  }
}

/** The settings of a block as `-backend-config` values. */
function backendValues(block: BackendBlock): Record<string, string> {
  return Object.fromEntries(Object.entries(block.settings).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
}

/** The plan and apply flow of the state of each root of one step or target. */
export class StateRun {
  /** The failed optional mirror writes that no later write of the run made good. */
  readonly behind: MirrorWrite[] = [];
  private versionChecked = false;
  private readonly secretDirs = new Set<string>();

  // An ES private field: JSON.stringify of a plan detail never reaches the run env or the seal key.
  readonly #opts: StateRunOptions;

  constructor(opts: StateRunOptions) {
    this.#opts = opts;
  }

  get mirrors(): readonly StateMirror[] {
    return this.#opts.mirrors;
  }

  /** True when the primary refuses a state of another lineage once it holds a state. */
  get fixedLineage(): boolean {
    return this.#opts.driver.fixedLineage === true;
  }

  /** Writes the first state of an empty primary through the API of the store. False when the driver has no such write. */
  async seed(ref: StateRef, state: Uint8Array): Promise<boolean> {
    const { driver, env, run } = this.#opts;
    if (driver.seed === undefined) return false;
    await driver.seed(ref, env, state, { run });
    return true;
  }

  /** The keys of the driver in the run env, for the env of the Terraform child: an HCP token, for example. */
  childEnv(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const key of this.#opts.driver.requires()) {
      const value = this.#opts.env[key];
      if (value !== undefined) out[key] = value;
    }
    return out;
  }

  /**
   * Inits a root: the preflight of the driver, the Terraform version check, the override file, then
   * `terraform init` with the secret settings in a 0600 file that is gone after the init. A driver
   * init first deletes the backend cache: a cache that names another backend makes `init` of a
   * `cloud` block ask for a state migration.
   */
  async init(tf: TerraformRunner, dir: string, ref: StateRef): Promise<void> {
    const { driver, env } = this.#opts;
    const secrets = driver.secretSettings(env);
    await driver.preflight?.(ref, env);
    await this.checkVersion(tf);
    const block = driver.block(ref);
    let backend: Record<string, string> = {};
    if (this.#opts.legacy === true) {
      await removeOverride(dir);
      backend = backendValues(block);
    } else {
      await removeBackendCache(dir);
      await writeOverride(dir, block);
    }
    const cloud = this.#opts.legacy === true ? undefined : block.kind === 'cloud';
    if (Object.keys(secrets).length === 0) {
      await tf.init(dir, backend, cloud === undefined ? {} : { cloud });
      return;
    }
    this.secretDirs.add(dir);
    const tmp = await mkdtemp(join(tmpdir(), 'lw-tfbackend-'));
    const file = join(tmp, 'backend.tfbackend');
    try {
      await writeFile(file, Object.entries(secrets).map(([k, v]) => `${k} = ${hclString(v)}\n`).join(''), { mode: 0o600 });
      await chmod(file, 0o600);
      await tf.init(dir, backend, { secretFile: file, ...(cloud === undefined ? {} : { cloud }) });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }

  /**
   * Inits a root again when its backend cache is gone. A second run in the same checkout deletes
   * the cache in its `finish`, and Terraform then refuses each call with "Backend initialization
   * required". A legacy run keeps its cache, so it never needs this.
   */
  async ensureInit(tf: TerraformRunner, dir: string, ref: StateRef): Promise<void> {
    if (this.#opts.legacy === true || existsSync(join(dir, '.terraform', 'terraform.tfstate'))) return;
    await this.init(tf, dir, ref);
  }

  /** After the init of a plan: the warnings of the driver, the empty-primary guard, and the copies that a mirror lacks. */
  async afterInit(tf: TerraformRunner, dir: string, ref: StateRef): Promise<void> {
    for (const line of this.#opts.driver.warnings(ref)) this.#opts.log(line);
    if (this.#opts.mirrors.length === 0) return;
    const state = await tf.statePull(dir);
    await checkEmptyPrimary(state, this.#opts.mirrors, ref, { allowEmpty: this.#opts.allowEmptyState === true, warn: (line) => this.#opts.log(line) });
    if (state !== null) await this.sync(ref, state);
  }

  /** After the apply of a root: writes the new state to each mirror. */
  async afterApply(tf: TerraformRunner, dir: string, ref: StateRef): Promise<void> {
    if (this.#opts.mirrors.length === 0) return;
    const state = await tf.statePull(dir);
    if (state !== null) await this.sync(ref, state);
  }

  /** The summary lines of the mirrors that are behind: `mirror <name> behind at serial <n>`. */
  warnings(): string[] {
    return mirrorWarnings(this.behind);
  }

  /** The run record entries of the mirrors that are behind. */
  record(): Array<{ mirror: string; root: string; serial: number; code: string }> {
    return this.behind.map((w) => ({ mirror: w.mirror, root: w.root, serial: w.serial, code: w.code ?? 'unknown' }));
  }

  /** Deletes `.terraform/terraform.tfstate` of each root that got secret settings: Terraform copies them there. */
  async finish(): Promise<void> {
    for (const dir of this.secretDirs) await removeBackendCache(dir);
    this.secretDirs.clear();
  }

  private async sync(ref: StateRef, state: Uint8Array): Promise<void> {
    const writes = await syncMirrors(this.#opts.mirrors, ref, state, this.#opts.run);
    for (const w of writes) {
      const i = this.behind.findIndex((b) => b.mirror === w.mirror && b.root === w.root);
      if (i >= 0) this.behind.splice(i, 1);
      if (w.status !== 'failed') continue;
      this.behind.push(w);
      this.#opts.log(`mirror ${w.mirror} behind at serial ${w.serial} (${w.code ?? 'unknown'})`);
    }
  }

  private async checkVersion(tf: TerraformRunner): Promise<void> {
    const min = this.#opts.driver.minTerraform();
    if (min === undefined || this.versionChecked) return;
    const version = await tf.version();
    if (!terraformVersionOk(version, min)) {
      throw new LaunchwrightError(
        'deploy.state.terraform-version',
        `Terraform ${version} is older than ${min}, which state driver ${this.#opts.driver.name} needs with lock ${this.#opts.driver.lock()}. Install Terraform ${min} or later.`,
        { context: { version, min, driver: this.#opts.driver.name } },
      );
    }
    this.versionChecked = true;
  }
}
