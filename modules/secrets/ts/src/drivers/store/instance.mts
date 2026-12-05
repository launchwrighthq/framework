import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { instanceCredentials, instanceRegion, type InstanceCredentialOptions, REFRESH_MS } from '../../services/instance-credentials.mts';
import { DeferredAwsStoreDriver } from '../../services/aws-deferred.mts';
import { STORE_SPEC_VERSION, type SecretsDriver } from './contract.mts';

export const instanceConfig = z
  .strictObject({
    /** The store that the role credentials read. */
    store: z.enum(['aws-secrets-manager', 'aws-ssm']),
    /** `auto` picks `ecs` when an ECS credential URI is set, else `imds`. */
    source: z.enum(['auto', 'imds', 'ecs']).default('auto'),
    imdsEndpoint: z.url().default('http://169.254.169.254'),
    ecsEndpoint: z.url().default('http://169.254.170.2'),
    /** The value of AWS_CONTAINER_CREDENTIALS_RELATIVE_URI in the task. */
    ecsRelativeUri: z.string().startsWith('/').optional(),
    /** The value of AWS_CONTAINER_CREDENTIALS_FULL_URI in the task. */
    ecsFullUri: z.url().optional(),
    /** The value of the token in AWS_CONTAINER_AUTHORIZATION_TOKEN, when the task has one. */
    ecsAuthToken: z.string().min(1).optional(),
    timeoutMs: z.number().int().min(1).default(1000),
    /** The time before expiry at which the driver fetches new role credentials. */
    refreshMs: z.number().int().min(0).default(REFRESH_MS),
    /** Required with `ecs`. With `imds`, the instance region is the default. */
    region: z.string().min(1).optional(),
  })
  .loose();

/** The keys that the instance driver reads itself. Every other key goes to the store driver. */
const OWN_KEYS = new Set(['store', 'source', 'imdsEndpoint', 'ecsEndpoint', 'ecsRelativeUri', 'ecsFullUri', 'ecsAuthToken', 'timeoutMs', 'refreshMs']);

/**
 * Reads the credentials of the instance role (EC2 IMDSv2) or the task role (ECS), then gives each
 * call to an `aws-secrets-manager` or `aws-ssm` driver. Its capabilities are the ones of that store.
 * The other keys of its config (`prefix`, `path`, `endpoint`, `kmsKeyId`) go to that store.
 */
export class InstanceSecretsDriver extends BaseDriver implements SecretsDriver {
  private readonly store: SecretsDriver;
  readonly set?: (key: string, value: string) => Promise<void>;
  readonly list?: (prefix: string) => Promise<string[]>;

  constructor(cfg: Record<string, unknown>) {
    const c = instanceConfig.parse(cfg);
    const source = c.source === 'auto' ? (c.ecsRelativeUri || c.ecsFullUri ? 'ecs' : 'imds') : c.source;
    if (source === 'ecs' && !c.ecsRelativeUri && !c.ecsFullUri) {
      throw new LaunchwrightError('secrets.instance.ecs', 'instance: source ecs needs ecsRelativeUri or ecsFullUri', {
        context: { key: 'ecsRelativeUri' },
      });
    }
    if (source === 'ecs' && !c.region) {
      throw new LaunchwrightError('secrets.instance.region', 'instance: source ecs needs the key region', {
        context: { key: 'region' },
      });
    }
    const opts: InstanceCredentialOptions = {
      source,
      imdsEndpoint: c.imdsEndpoint.replace(/\/$/, ''),
      ecsEndpoint: c.ecsEndpoint.replace(/\/$/, ''),
      ...(c.ecsRelativeUri ? { ecsRelativeUri: c.ecsRelativeUri } : {}),
      ...(c.ecsFullUri ? { ecsFullUri: c.ecsFullUri } : {}),
      ...(c.ecsAuthToken ? { ecsAuthToken: c.ecsAuthToken } : {}),
      timeoutMs: c.timeoutMs,
      refreshMs: c.refreshMs,
    };
    const rest = Object.fromEntries(Object.entries(c).filter(([k]) => !OWN_KEYS.has(k)));
    const overrides = { credentials: instanceCredentials(opts), region: c.region ?? instanceRegion(opts) };
    const store = new DeferredAwsStoreDriver(c.store, rest, overrides);
    super('instance', STORE_SPEC_VERSION, [...store.capabilities]);
    this.store = store;
    if (store.set) this.set = store.set.bind(store);
    if (store.list) this.list = store.list.bind(store);
  }

  get(key: string): Promise<string | undefined> {
    return this.store.get(key);
  }
}
