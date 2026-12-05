import { BaseDriver } from '@launchwrighthq/kernel';
import { awsServerConfig } from './aws-server-config.mts';
import { SERVER_SPEC_VERSION, type Server, type ServerProvider, type ServerSpec } from '../drivers/server/contract.mts';

/** The part of `@launchwrighthq/deploy/aws` that this file loads. */
interface AwsModule {
  AwsServerProvider: new (cfg: Record<string, unknown>) => ServerProvider;
}

/**
 * The `aws` server provider of the manager. It checks the config at once and loads
 * `@launchwrighthq/deploy/aws`, with the AWS SDK, on its first call. The specifier is not a
 * literal for TypeScript, so a program that imports the `.` export loads no AWS SDK types.
 */
export class DeferredAwsServerProvider extends BaseDriver implements ServerProvider {
  readonly billing = 'hourly' as const;
  private loaded: Promise<ServerProvider> | undefined;

  constructor(private readonly raw: Record<string, unknown>) {
    super('aws', SERVER_SPEC_VERSION, ['destroy', 'labels']);
    awsServerConfig.parse(raw);
  }

  /** The provider with its SDK client, built on the first call. */
  load(): Promise<ServerProvider> {
    this.loaded ??= (import('./aws-drivers.mts' as string) as Promise<AwsModule>).then((m) => new m.AwsServerProvider(this.raw));
    return this.loaded;
  }

  async create(spec: ServerSpec): Promise<Server> {
    return (await this.load()).create(spec);
  }

  async list(labels?: Record<string, string>): Promise<Server[]> {
    return (await this.load()).list(labels);
  }

  async status(id: string): Promise<Server> {
    return (await this.load()).status(id);
  }

  async destroy(id: string): Promise<void> {
    return (await this.load()).destroy(id);
  }
}
