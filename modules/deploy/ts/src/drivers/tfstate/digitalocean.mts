import { BaseDriver, z } from '@launchwrighthq/kernel';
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
  lock: z.enum(['lockfile', 'none']).default('lockfile'),
  accessKeyEnv: envKeyName.default('SPACES_ACCESS_KEY_ID'),
  secretKeyEnv: envKeyName.default('SPACES_SECRET_ACCESS_KEY'),
});

/**
 * DigitalOcean Spaces. Spaces answers 412 to a second conditional write of one key, as S3 does,
 * so a lock file locks a Spaces state and `lockfile` is the default.
 */
export class DigitaloceanStateDriver extends BaseDriver implements TfStateDriver {
  private readonly cfg: z.infer<typeof digitaloceanStateSettings>;
  private readonly rootCount: number;

  constructor(settings: Record<string, unknown>, opts: StateDriverOptions = {}) {
    super('digitalocean', TFSTATE_SPEC_VERSION, []);
    this.cfg = parseSettings(digitaloceanStateSettings, 'digitalocean', settings);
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
      lockfile: this.cfg.lock === 'lockfile',
    });
  }

  secretSettings(env: Readonly<Record<string, string>>): Record<string, string> {
    return readSecretKeys('digitalocean', env, { access_key: this.cfg.accessKeyEnv, secret_key: this.cfg.secretKeyEnv });
  }

  requires(): string[] {
    return [this.cfg.accessKeyEnv, this.cfg.secretKeyEnv];
  }

  lock(): StateLock {
    return this.cfg.lock;
  }

  warnings(ref: StateRef): string[] {
    return this.cfg.lock === 'none' ? [noLockWarning(ref)] : [];
  }

  minTerraform(): string | undefined {
    return s3CompatibleMinTerraform(this.cfg.lock === 'lockfile');
  }
}
