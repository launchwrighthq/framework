import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { BaseDriver, type LaunchwrightError, z } from '@launchwrighthq/kernel';
import { envKeyName, parseSettings, readSecretKeys, type StateDriverOptions } from '../../services/tfstate-settings.mts';
import { type BackendBlock, type StateLock, type StateRef, TFSTATE_SPEC_VERSION, type TfStateDriver } from './contract.mts';

export const fakeStateSettings = z.strictObject({
  /** The folder of the state files: `<dir>/<environment>/<root>.tfstate`. A relative one starts at the project root. */
  dir: z.string().min(1),
  lock: z.enum(['lockfile', 'dynamodb', 'service', 'file', 'none']).default('file'),
  /** Env keys that `secretSettings` reads, each as the setting of its name in lower case. */
  secretKeys: z.array(envKeyName).default([]),
  minTerraform: z.string().min(1).optional(),
  /** Lines that `warnings` gives, with `<root>` filled in. */
  warnings: z.array(z.string()).default([]),
  /** Gives the driver a `seed` that writes the state file of the root, as the API of a store does. */
  seed: z.boolean().default(false),
  /** The store refuses another lineage once it holds a state, as HCP Terraform does. */
  fixedLineage: z.boolean().default(false),
});

/** One call that the fake driver saw. */
export interface FakeStateCall {
  call: 'block' | 'secretSettings' | 'warnings' | 'preflight' | 'seed';
  root?: string;
}

/** The test driver: a `local` backend in a folder the test gives. It records each call. */
export class FakeStateDriver extends BaseDriver implements TfStateDriver {
  readonly calls: FakeStateCall[] = [];
  /** When set, `preflight` rejects with it. */
  failPreflight: LaunchwrightError | undefined;
  readonly fixedLineage: boolean;
  /** Present with the `seed` setting: writes the state file of the root. */
  readonly seed?: (ref: StateRef, env: Readonly<Record<string, string>>, state: Uint8Array) => Promise<void>;
  private readonly cfg: z.infer<typeof fakeStateSettings>;
  private readonly dir: string;

  constructor(settings: Record<string, unknown>, opts: StateDriverOptions = {}) {
    super('fake', TFSTATE_SPEC_VERSION, []);
    this.cfg = parseSettings(fakeStateSettings, 'fake', settings);
    this.dir = isAbsolute(this.cfg.dir) ? this.cfg.dir : resolve(opts.projectRoot ?? '/', this.cfg.dir);
    this.fixedLineage = this.cfg.fixedLineage;
    if (this.cfg.seed) {
      this.seed = async (ref, _env, state) => {
        this.calls.push({ call: 'seed', root: ref.root });
        await mkdir(join(this.dir, ref.environment), { recursive: true });
        await writeFile(this.statePath(ref), state);
      };
    }
  }

  /** The state file of a root: `<dir>/<environment>/<root>.tfstate`. */
  statePath(ref: StateRef): string {
    return join(this.dir, ref.environment, `${ref.root}.tfstate`);
  }

  block(ref: StateRef): BackendBlock {
    this.calls.push({ call: 'block', root: ref.root });
    return { kind: 'backend', type: 'local', settings: { path: this.statePath(ref) } };
  }

  secretSettings(env: Readonly<Record<string, string>>): Record<string, string> {
    this.calls.push({ call: 'secretSettings' });
    return readSecretKeys('fake', env, Object.fromEntries(this.cfg.secretKeys.map((k) => [k.toLowerCase(), k])));
  }

  requires(): string[] {
    return [...this.cfg.secretKeys];
  }

  lock(): StateLock {
    return this.cfg.lock;
  }

  warnings(ref: StateRef): string[] {
    this.calls.push({ call: 'warnings', root: ref.root });
    return this.cfg.warnings.map((w) => w.replaceAll('<root>', ref.root));
  }

  minTerraform(): string | undefined {
    return this.cfg.minTerraform;
  }

  preflight(ref: StateRef): Promise<void> {
    this.calls.push({ call: 'preflight', root: ref.root });
    return this.failPreflight ? Promise.reject(this.failPreflight) : Promise.resolve();
  }
}
