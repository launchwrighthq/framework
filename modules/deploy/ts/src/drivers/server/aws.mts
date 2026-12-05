import {
  DescribeInstancesCommand,
  type DescribeInstancesCommandOutput,
  EC2Client,
  type Instance,
  RunInstancesCommand,
  type RunInstancesCommandOutput,
  TerminateInstancesCommand,
  type TerminateInstancesCommandOutput,
} from '@aws-sdk/client-ec2';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { awsCredentials, bothKeys, clientOptions, type SdkClient, sendAws } from '../../services/aws.mts';
import { hasLabels, SERVER_SPEC_VERSION, type Server, type ServerProvider, type ServerSpec, type ServerState } from './contract.mts';

export const awsServerConfig = awsCredentials
  .extend({
    /** Security groups of every new instance. */
    securityGroupIds: z.array(z.string().min(1)).default([]),
    /** The subnet of a new instance when the spec location is a region or an availability zone. */
    subnetId: z.string().min(1).optional(),
    /** An instance profile name for every new instance. */
    instanceProfile: z.string().min(1).optional(),
  })
  .superRefine(bothKeys);

export type Ec2Command = RunInstancesCommand | DescribeInstancesCommand | TerminateInstancesCommand;
export type Ec2Output = RunInstancesCommandOutput | DescribeInstancesCommandOutput | TerminateInstancesCommandOutput;
/** The part of the EC2 client the driver uses. Tests pass a stub. */
export type Ec2Like = SdkClient<Ec2Command, Ec2Output>;

const STATES: Record<string, ServerState> = {
  pending: 'starting',
  running: 'running',
  stopping: 'stopped',
  stopped: 'stopped',
  'shutting-down': 'deleting',
  terminated: 'deleting',
};

function toServer(i: Instance): Server {
  const tags = Object.fromEntries((i.Tags ?? []).filter((t) => t.Key && t.Value !== undefined).map((t) => [t.Key as string, t.Value as string]));
  const { Name: name, ...labels } = tags;
  return {
    id: i.InstanceId ?? 'unknown',
    name: name ?? i.InstanceId ?? 'unknown',
    provider: 'aws',
    type: i.InstanceType ?? 'unknown',
    location: i.Placement?.AvailabilityZone ?? null,
    state: STATES[i.State?.Name ?? ''] ?? 'unknown',
    ipv4: i.PublicIpAddress ?? null,
    labels,
    createdAt: i.LaunchTime ? i.LaunchTime.toISOString() : null,
    billing: 'hourly',
  };
}

/**
 * AWS EC2 instances through the SDK: RunInstances, DescribeInstances by tag, TerminateInstances.
 * Labels are instance tags and the name is the `Name` tag. The spec location is a subnet id
 * (`subnet-...`), or else the config `subnetId` applies. EC2 bills by the second, so the driver has
 * `destroy`.
 */
export class AwsServerProvider extends BaseDriver implements ServerProvider {
  readonly billing = 'hourly' as const;
  private readonly cfg: z.infer<typeof awsServerConfig>;
  private readonly client: Ec2Like;

  constructor(cfg: Record<string, unknown>, opts: { client?: Ec2Like } = {}) {
    super('aws', SERVER_SPEC_VERSION, ['destroy', 'labels']);
    this.cfg = awsServerConfig.parse(cfg);
    this.client = opts.client ?? (new EC2Client(clientOptions(this.cfg)) as unknown as Ec2Like);
  }

  async create(spec: ServerSpec): Promise<Server> {
    const subnet = spec.location.startsWith('subnet-') ? spec.location : this.cfg.subnetId;
    const tags = [{ Key: 'Name', Value: spec.name }, ...Object.entries(spec.labels ?? {}).map(([Key, Value]) => ({ Key, Value }))];
    const out = (await sendAws(
      this.client,
      'server',
      'EC2',
      new RunInstancesCommand({
        ImageId: spec.image,
        InstanceType: spec.type as RunInstancesCommand['input']['InstanceType'],
        MinCount: 1,
        MaxCount: 1,
        ...(subnet ? { SubnetId: subnet } : {}),
        ...(this.cfg.securityGroupIds.length ? { SecurityGroupIds: this.cfg.securityGroupIds } : {}),
        ...(spec.sshKeys?.[0] ? { KeyName: spec.sshKeys[0] } : {}),
        ...(spec.userData ? { UserData: Buffer.from(spec.userData, 'utf8').toString('base64') } : {}),
        ...(this.cfg.instanceProfile ? { IamInstanceProfile: { Name: this.cfg.instanceProfile } } : {}),
        MetadataOptions: { HttpTokens: 'required' },
        TagSpecifications: [{ ResourceType: 'instance', Tags: tags }],
      }),
    )) as RunInstancesCommandOutput;
    const [first] = out.Instances ?? [];
    if (!first?.InstanceId) throw new LaunchwrightError('deploy.server.read', 'aws: RunInstances answered no instance', { context: { provider: 'aws' } });
    return toServer(first);
  }

  async list(labels?: Record<string, string>): Promise<Server[]> {
    const filters = [
      { Name: 'instance-state-name', Values: ['pending', 'running', 'stopping', 'stopped'] },
      ...Object.entries(labels ?? {}).map(([k, v]) => ({ Name: `tag:${k}`, Values: [v] })),
    ];
    const out: Server[] = [];
    let token: string | undefined;
    do {
      const page = (await sendAws(
        this.client,
        'server',
        'EC2',
        new DescribeInstancesCommand({ Filters: filters, MaxResults: 100, ...(token ? { NextToken: token } : {}) }),
      )) as DescribeInstancesCommandOutput;
      for (const r of page.Reservations ?? []) out.push(...(r.Instances ?? []).map(toServer));
      token = page.NextToken;
    } while (token);
    return out.filter((s) => hasLabels(s, labels));
  }

  async status(id: string): Promise<Server> {
    const out = (await sendAws(this.client, 'server', 'EC2', new DescribeInstancesCommand({ InstanceIds: [id] }))) as DescribeInstancesCommandOutput;
    const found = out.Reservations?.flatMap((r) => r.Instances ?? []).find((i) => i.InstanceId === id);
    if (!found) throw new LaunchwrightError('deploy.server.not-found', `aws: EC2 found no instance ${id}`, { context: { provider: 'aws', id } });
    return toServer(found);
  }

  async destroy(id: string): Promise<void> {
    await sendAws(this.client, 'server', 'EC2', new TerminateInstancesCommand({ InstanceIds: [id] }));
  }
}
