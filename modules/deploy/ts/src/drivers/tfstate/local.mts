import { isAbsolute, resolve } from 'node:path';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { parseSettings, type StateDriverOptions, withRootSegment } from '../../services/tfstate-settings.mts';
import { type BackendBlock, type StateLock, type StateRef, TFSTATE_SPEC_VERSION, type TfStateDriver } from './contract.mts';

/** The state file of a root under the project root, when `path` is not set. */
export const LOCAL_STATE_PATH = '.lw/tfstate/<environment>/<root>.tfstate';

export const localStateSettings = z.strictObject({
  /**
   * The state file. `<environment>` and `<root>` are filled in. A relative path starts at the project
   * root. With two or more roots, a path without `<root>` gets `/<root>` before its extension.
   */
  path: z.string().min(1).default(LOCAL_STATE_PATH),
});

/** A state file on the machine that runs the deploy. Terraform locks the file on that machine only. */
export class LocalStateDriver extends BaseDriver implements TfStateDriver {
  private readonly cfg: z.infer<typeof localStateSettings>;
  private readonly projectRoot: string;
  private readonly rootCount: number;

  constructor(settings: Record<string, unknown>, opts: StateDriverOptions = {}) {
    super('local', TFSTATE_SPEC_VERSION, []);
    this.cfg = parseSettings(localStateSettings, 'local', settings);
    if (opts.projectRoot === undefined || !isAbsolute(opts.projectRoot)) {
      throw new LaunchwrightError('deploy.state.config', 'state driver local: the project root must be an absolute path', { context: { driver: 'local', field: 'projectRoot' } });
    }
    this.projectRoot = opts.projectRoot;
    this.rootCount = opts.rootCount ?? 1;
  }

  path(ref: StateRef): string {
    const shared = this.rootCount >= 2 && !this.cfg.path.includes('<root>');
    const path = this.cfg.path.replaceAll('<environment>', ref.environment).replaceAll('<root>', ref.root);
    return resolve(this.projectRoot, shared ? withRootSegment(path, ref.root) : path);
  }

  block(ref: StateRef): BackendBlock {
    return { kind: 'backend', type: 'local', settings: { path: this.path(ref) } };
  }

  secretSettings(): Record<string, string> {
    return {};
  }

  requires(): string[] {
    return [];
  }

  lock(): StateLock {
    return 'file';
  }

  warnings(ref: StateRef): string[] {
    return [`state ${ref.root}: local file on this machine, no other runner sees it`];
  }

  minTerraform(): string | undefined {
    return undefined;
  }
}
