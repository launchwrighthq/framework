import { BaseDriver, z } from '@launchwrighthq/kernel';
import { envKeyName, noLockWarning, parseSettings, readSecretKeys, type StateDriverOptions, stateKey } from '../../services/tfstate-settings.mts';
import { type BackendBlock, type StateLock, type StateRef, TFSTATE_SPEC_VERSION, type TfStateDriver } from './contract.mts';

export const s3StateSettings = z.strictObject({
  bucket: z.string().min(3),
  key: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
  region: z.string().min(1).default('us-east-1'),
  endpoint: z.url(),
  /** `true` gives `use_path_style`, for a store such as MinIO. */
  pathStyle: z.boolean().default(false),
  lock: z.enum(['lockfile', 'none']).default('lockfile'),
  accessKeyEnv: envKeyName.default('S3_ACCESS_KEY_ID'),
  secretKeyEnv: envKeyName.default('S3_SECRET_ACCESS_KEY'),
});

/** The settings of the Terraform S3 backend on a store that is not AWS. */
export interface S3CompatibleBlock {
  bucket: string;
  key: string;
  region: string;
  endpoint: string;
  pathStyle: boolean;
  lockfile: boolean;
}

/**
 * The block of an S3-compatible store. The `skip_*` settings turn off the AWS-only calls: the STS
 * credential check, the region list, the account id, the EC2 metadata API and the checksum that
 * some stores refuse.
 */
export function s3CompatibleBlock(s: S3CompatibleBlock): BackendBlock {
  const settings: Record<string, unknown> = {
    bucket: s.bucket,
    key: s.key,
    region: s.region,
    endpoints: { s3: s.endpoint },
    use_path_style: s.pathStyle,
    skip_credentials_validation: true,
    skip_region_validation: true,
    skip_requesting_account_id: true,
    skip_metadata_api_check: true,
    skip_s3_checksum: true,
  };
  if (s.lockfile) settings.use_lockfile = true;
  return { kind: 'backend', type: 's3', settings };
}

/**
 * The lowest Terraform of an S3-compatible block: 1.10 for `use_lockfile`, else 1.6 for
 * `endpoints` and `use_path_style`.
 */
export function s3CompatibleMinTerraform(lockfile: boolean): string {
  return lockfile ? '1.10.0' : '1.6.0';
}

/** Any S3-compatible store with an endpoint, such as MinIO, Wasabi or the object store of Cloudflare. */
export class S3StateDriver extends BaseDriver implements TfStateDriver {
  private readonly cfg: z.infer<typeof s3StateSettings>;
  private readonly rootCount: number;

  constructor(settings: Record<string, unknown>, opts: StateDriverOptions = {}) {
    super('s3', TFSTATE_SPEC_VERSION, []);
    this.cfg = parseSettings(s3StateSettings, 's3', settings);
    this.rootCount = opts.rootCount ?? 1;
  }

  block(ref: StateRef): BackendBlock {
    const { bucket, region, endpoint, pathStyle } = this.cfg;
    return s3CompatibleBlock({ bucket, region, endpoint, pathStyle, key: stateKey(ref, this.cfg, this.rootCount), lockfile: this.cfg.lock === 'lockfile' });
  }

  secretSettings(env: Readonly<Record<string, string>>): Record<string, string> {
    return readSecretKeys('s3', env, { access_key: this.cfg.accessKeyEnv, secret_key: this.cfg.secretKeyEnv });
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
