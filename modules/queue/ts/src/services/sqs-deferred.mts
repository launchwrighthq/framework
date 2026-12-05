import { BaseDriver, type Clock, systemClock } from '@launchwrighthq/kernel';
import { type ClaimedJob, type DeadJob, type EnqueueInput, QUEUE_SPEC_VERSION, type QueueDriver } from '../drivers/queue/contract.mts';
import { SQS_MAX_DELAY_MS, sqsCapabilities, sqsQueueConfig } from './sqs-config.mts';

/** An SQS driver: the contract with `deadLetters` and `close`. */
type SqsDriver = QueueDriver & Required<Pick<QueueDriver, 'deadLetters' | 'close'>>;

/** The part of `@launchwrighthq/queue/sqs` that this file loads. */
interface SqsModule {
  SqsQueueDriver: new (cfg: Record<string, unknown>, client: undefined, clock: Clock) => SqsDriver;
}

/**
 * The `sqs` driver of the manager. It checks the config at once and loads
 * `@launchwrighthq/queue/sqs` on its first call. The specifier is not a literal for TypeScript,
 * so a program that imports the `.` export loads no AWS SDK types.
 */
export class DeferredSqsQueueDriver extends BaseDriver implements QueueDriver {
  readonly maxDelayMs: number | undefined;
  private loaded: Promise<SqsDriver> | undefined;

  constructor(
    private readonly raw: Record<string, unknown>,
    readonly clock: Clock = systemClock,
  ) {
    const cfg = sqsQueueConfig.parse(raw);
    super('sqs', QUEUE_SPEC_VERSION, sqsCapabilities(cfg));
    this.maxDelayMs = cfg.queueUrl.endsWith('.fifo') ? undefined : SQS_MAX_DELAY_MS;
  }

  /** The SQS driver, built on the first call. */
  load(): Promise<SqsDriver> {
    this.loaded ??= (import('../drivers/queue/sqs.mts' as string) as Promise<SqsModule>).then((m) => new m.SqsQueueDriver(this.raw, undefined, this.clock));
    return this.loaded;
  }

  async enqueue(j: EnqueueInput): Promise<string> {
    return (await this.load()).enqueue(j);
  }

  async claim(kinds: string[], owner: string, leaseMs: number, limit: number): Promise<ClaimedJob[]> {
    return (await this.load()).claim(kinds, owner, leaseMs, limit);
  }

  async complete(id: string, owner?: string): Promise<void> {
    return (await this.load()).complete(id, owner);
  }

  async fail(id: string, error: string, retryAt?: Date, owner?: string): Promise<void> {
    return (await this.load()).fail(id, error, retryAt, owner);
  }

  async heartbeat(id: string, leaseMs: number, owner?: string): Promise<boolean | void> {
    return (await this.load()).heartbeat(id, leaseMs, owner);
  }

  async deadLetters(limit: number): Promise<DeadJob[]> {
    return (await this.load()).deadLetters(limit);
  }

  /** Closes the loaded driver. A driver that never loaded holds no client. */
  async close(): Promise<void> {
    const loaded = this.loaded;
    this.loaded = undefined;
    if (loaded) await (await loaded).close();
  }
}
