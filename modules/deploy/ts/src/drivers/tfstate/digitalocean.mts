import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { envKeyName, noLockWarning, parseSettings, readSecretKeys, type StateDriverOptions, stateKey } from '../../services/tfstate-settings.mts';
import { type BackendBlock, type StateLock, type StateRef, TFSTATE_SPEC_VERSION, type TfStateDriver } from './contract.mts';
import { s3CompatibleBlock, s3CompatibleMinTerraform } from './s3.mts';

export const digitaloceanStateSettings = z.strictObject({
  bucket: z.string().min(3),
  key: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
  /** A Spaces region, such as `fra1`. It names the endpoint. */
  region: z.string().regex(/^[a-z]+[0-9]+$/, 'must be a Spaces region such as fra1'),
  pathStyle: z.boolean().default(false),
  /** `none` only. The constructor refuses any other value with `deploy.state.lock-unsupported`. */
  lock: z.string().default('none'),
  accessKeyEnv: envKeyName.default('SPACES_ACCESS_KEY_ID'),
  secretKeyEnv: envKeyName.default('SPACES_SECRET_ACCESS_KEY'),
});

/**
 * DigitalOcean Spaces. Spaces answers 200 to a second conditional write of one key, where S3
 * answers 412, so a lock file locks nothing there. The driver has no lock and warns on each plan.
 */
export class DigitaloceanStateDriver extends BaseDriver implements TfStateDriver {
  private readonly cfg: z.infer<typeof digitaloceanStateSettings>;
  private readonly rootCount: number;

  constructor(settings: Record<string, unknown>, opts: StateDriverOptions = {}) {
    super('digitalocean', TFSTATE_SPEC_VERSION, []);
    this.cfg = parseSettings(digitaloceanStateSettings, 'digitalocean', settings);
    if (this.cfg.lock !== 'none') {
      throw new LaunchwrightError(
        'deploy.state.lock-unsupported',
        `state driver digitalocean: lock = "${this.cfg.lock}" is not supported. Spaces does not refuse a second conditional write, so a lock file locks nothing. Remove state.lock, and run one deploy at a time.`,
        { context: { driver: 'digitalocean', lock: this.cfg.lock } },
      );
    }
    this.rootCount = opts.rootCount ?? 1;
  }

  /** The endpoint names the Spaces region. The backend `region` stays `us-east-1`, as the DigitalOcean guide sets it. */
  block(ref: StateRef): BackendBlock {
    return s3CompatibleBlock({
      bucket: this.cfg.bucket,
      key: stateKey(ref, this.cfg, this.rootCount),
      region: 'us-east-1',
      endpoint: `https://${this.cfg.region}.digitaloceanspaces.com`,
      pathStyle: this.cfg.pathStyle,
      lockfile: false,
    });
  }

  secretSettings(env: Readonly<Record<string, string>>): Record<string, string> {
    return readSecretKeys('digitalocean', env, { access_key: this.cfg.accessKeyEnv, secret_key: this.cfg.secretKeyEnv });
  }

  requires(): string[] {
    return [this.cfg.accessKeyEnv, this.cfg.secretKeyEnv];
  }

  lock(): StateLock {
    return 'none';
  }

  warnings(ref: StateRef): string[] {
    return [noLockWarning(ref)];
  }

  minTerraform(): string | undefined {
    return s3CompatibleMinTerraform(false);
  }
}
