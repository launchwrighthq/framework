import { BaseDriver, z } from '@launchwrighthq/kernel';
import { checkPaths, envFileText } from '../../services/bundle.mts';
import { type ApplyResult, type StackBundle, type StackTarget, TARGET_SPEC_VERSION } from './contract.mts';

export const fakeTargetConfig = z.strictObject({
  /** false: the fake places the files and does not start the stack. */
  start: z.boolean().default(true),
});

/** Keeps the applied files and env in memory, for tests. */
export class FakeStackTarget extends BaseDriver implements StackTarget {
  /** The files of the last apply, by path. */
  files: Record<string, string> = {};
  /** The env of the last apply. */
  env: Record<string, string> = {};
  /** Every bundle it received. */
  readonly applied: StackBundle[] = [];

  constructor(cfg: Record<string, unknown> = {}) {
    const parsed = fakeTargetConfig.parse(cfg);
    super('fake', TARGET_SPEC_VERSION, parsed.start ? ['start'] : []);
  }

  async apply(bundle: StackBundle): Promise<ApplyResult> {
    const paths = checkPaths(bundle.files);
    envFileText(bundle.env);
    this.files = { ...bundle.files };
    this.env = { ...bundle.env };
    this.applied.push({ project: bundle.project, files: { ...bundle.files }, env: { ...bundle.env } });
    const started = this.supports('start');
    return { target: 'fake', location: `memory:${bundle.project}`, files: paths, started, detail: `${paths.length} files${started ? ', stack started' : ''}` };
  }
}
