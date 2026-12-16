import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { envKeyName, parseSettings, readSecretKeys, type StateDriverOptions, stateKey } from '../../services/tfstate-settings.mts';
import { type BackendBlock, type StateLock, type StateRef, TFSTATE_SPEC_VERSION, type TfStateDriver } from './contract.mts';

export const awsStateSettings = z
  .strictObject({
    bucket: z.string().min(3),
    key: z.string().min(1).optional(),
    project: z.string().min(1).optional(),
    /** Default: the region of the options, which the `aws` target sets to its own region. */
    region: z.string().min(1).optional(),
    lock: z.enum(['lockfile', 'dynamodb']).default('lockfile'),
    /** `lock = "dynamodb"` only. Default `<project>-tflock`. */
    lockTable: z.string().min(1).optional(),
    /** Both or neither. Neither: Terraform takes the AWS provider chain. */
    accessKeyEnv: envKeyName.optional(),
    secretKeyEnv: envKeyName.optional(),
  })
  .refine((s) => (s.accessKeyEnv === undefined) === (s.secretKeyEnv === undefined), { message: 'set both accessKeyEnv and secretKeyEnv, or neither', path: ['accessKeyEnv'] })
  .refine((s) => s.lockTable === undefined || s.lock === 'dynamodb', { message: 'lockTable needs lock = "dynamodb"', path: ['lockTable'] });

/** AWS S3 with a lock file in the bucket or a DynamoDB lock table, and encryption at rest. */
export class AwsStateDriver extends BaseDriver implements TfStateDriver {
  private readonly cfg: z.infer<typeof awsStateSettings>;
  private readonly region: string;
  private readonly legacyKey: string | undefined;
  private readonly rootCount: number;

  constructor(settings: Record<string, unknown>, opts: StateDriverOptions = {}) {
    super('aws', TFSTATE_SPEC_VERSION, []);
    this.cfg = parseSettings(awsStateSettings, 'aws', settings);
    const region = this.cfg.region ?? opts.region;
    if (region === undefined) {
      throw new LaunchwrightError('deploy.state.config', 'state driver aws: state.region is not set', { context: { driver: 'aws', field: 'region' } });
    }
    this.region = region;
    this.legacyKey = opts.legacyKey;
    this.rootCount = opts.rootCount ?? 1;
  }

  block(ref: StateRef): BackendBlock {
    const settings: Record<string, unknown> = {
      bucket: this.cfg.bucket,
      key: this.legacyKey ?? stateKey(ref, this.cfg, this.rootCount),
      region: this.region,
      encrypt: true,
    };
    if (this.cfg.lock === 'lockfile') settings.use_lockfile = true;
    else settings.dynamodb_table = this.cfg.lockTable ?? `${this.cfg.project ?? ref.project}-tflock`;
    return { kind: 'backend', type: 's3', settings };
  }

  secretSettings(env: Readonly<Record<string, string>>): Record<string, string> {
    if (this.cfg.accessKeyEnv === undefined || this.cfg.secretKeyEnv === undefined) return {};
    return readSecretKeys('aws', env, { access_key: this.cfg.accessKeyEnv, secret_key: this.cfg.secretKeyEnv });
  }

  requires(): string[] {
    return this.cfg.accessKeyEnv !== undefined && this.cfg.secretKeyEnv !== undefined ? [this.cfg.accessKeyEnv, this.cfg.secretKeyEnv] : [];
  }

  lock(): StateLock {
    return this.cfg.lock;
  }

  warnings(): string[] {
    return [];
  }

  /** `use_lockfile` came with Terraform 1.10. */
  minTerraform(): string | undefined {
    return this.cfg.lock === 'lockfile' ? '1.10.0' : undefined;
  }
}
