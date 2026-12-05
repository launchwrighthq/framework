import type * as Sqs from '@aws-sdk/client-sqs';
import { uuidv7 } from '@launchwrighthq/db';
import { BaseDriver, type Clock, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { checkEnqueue } from '../../services/checks.mts';
import { type ClaimedJob, type DeadJob, type EnqueueInput, QUEUE_SPEC_VERSION, type QueueCapability, type QueueDriver } from './contract.mts';

/**
 * Config of the `sqs` driver. Credentials come from the AWS default chain (instance role, task role, env).
 * - `queueUrl`: the queue. A URL that ends in `.fifo` is a FIFO queue. Required.
 * - `region`: the AWS region. Required.
 * - `endpoint`: another endpoint, for example a local SQS.
 * - `deadLetterQueueUrl`: dead jobs go here. Without it, a dead job is deleted and the driver lacks `deadLetter`.
 */
export const sqsQueueConfig = z.object({
  queueUrl: z.string().url(),
  region: z.string().min(1),
  endpoint: z.string().url().optional(),
  deadLetterQueueUrl: z.string().url().optional(),
});
export type SqsQueueConfig = z.infer<typeof sqsQueueConfig>;

/** The SDK module and the client of a driver. */
interface SqsApi {
  sdk: typeof Sqs;
  client: Sqs.SQSClient;
}

/** SQS delays a message by at most 15 minutes. */
export const SQS_MAX_DELAY_MS = 900_000;
/** SQS hides a received message for at most 12 hours. */
const SQS_MAX_VISIBILITY_S = 43_200;

/** The message body: the job columns that the driver keeps across messages. */
interface Body {
  id: string;
  kind: string;
  payload: unknown;
  tenantId: string | null;
  runAt: string;
  sentAt: string;
  /** Claims before this message. */
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  dedupeKey: string | null;
}

interface Held {
  receipt: string;
  owner: string;
  body: Body;
  attempts: number;
}

const seconds = (ms: number): number => Math.max(0, Math.ceil(ms / 1000));

/** A UUID-shaped id from a hash, so a FIFO dedupe key gives the same id in its window. */
function hashId(text: string): string {
  const h = sha256(text);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function parseBody(m: Sqs.Message): Body | undefined {
  try {
    const b = JSON.parse(m.Body ?? '') as Body;
    return typeof b.id === 'string' && typeof b.kind === 'string' ? b : undefined;
  } catch (cause) {
    if (cause instanceof SyntaxError) return undefined;
    throw cause;
  }
}

/**
 * Amazon SQS. A standard queue has `delay` (at most 15 minutes) and no priority. A FIFO queue has
 * `exactlyOnceWindow` (a dedupe key drops a second message for 5 minutes) and no per-message delay.
 * Each job is its own FIFO message group, so a FIFO queue gives the dedupe window, not an order.
 * A retry sends a new message with the next `attempts` and `lastError`; a lease is the visibility timeout.
 * The claim count adds `ApproximateReceiveCount`, so use one queue per set of job kinds: a message of
 * another kind goes back to the queue and its receive count grows.
 */
export class SqsQueueDriver extends BaseDriver implements QueueDriver {
  readonly maxDelayMs: number | undefined;
  private readonly cfg: SqsQueueConfig;
  private readonly given: Sqs.SQSClient | undefined;
  private loaded: Promise<SqsApi> | undefined;
  private readonly fifo: boolean;
  private readonly held = new Map<string, Held>();
  readonly clock: Clock;

  constructor(cfg: Record<string, unknown>, client?: Sqs.SQSClient, clock: Clock = systemClock) {
    const parsed = sqsQueueConfig.parse(cfg);
    const fifo = parsed.queueUrl.endsWith('.fifo');
    const caps: QueueCapability[] = fifo ? ['exactlyOnceWindow'] : ['delay'];
    if (parsed.deadLetterQueueUrl) caps.push('deadLetter');
    super('sqs', QUEUE_SPEC_VERSION, caps);
    this.cfg = parsed;
    this.clock = clock;
    this.fifo = fifo;
    this.maxDelayMs = fifo ? undefined : SQS_MAX_DELAY_MS;
    this.given = client;
  }

  /** The SDK and the client, loaded on the first call, so an app on another driver never loads the SDK. */
  private api(): Promise<SqsApi> {
    this.loaded ??= import('@aws-sdk/client-sqs').then((sdk) => ({
      sdk,
      client: this.given ?? new sdk.SQSClient({ region: this.cfg.region, ...(this.cfg.endpoint ? { endpoint: this.cfg.endpoint } : {}) }),
    }));
    return this.loaded;
  }

  private async send(queueUrl: string, body: Body, delayMs: number, dedupeId?: string): Promise<void> {
    const { client, sdk } = await this.api();
    const fifo = queueUrl.endsWith('.fifo');
    await client.send(
      new sdk.SendMessageCommand({
        QueueUrl: queueUrl,
        MessageBody: JSON.stringify(body),
        MessageAttributes: { kind: { DataType: 'String', StringValue: body.kind } },
        ...(fifo
          ? { MessageGroupId: body.id, MessageDeduplicationId: dedupeId ?? `${body.id}:${body.attempts}:${this.clock.now()}` }
          : { DelaySeconds: Math.min(seconds(delayMs), SQS_MAX_DELAY_MS / 1000) }),
      }),
    );
  }

  async enqueue(j: EnqueueInput): Promise<string> {
    checkEnqueue(this, j);
    const now = this.clock.now();
    const key = j.dedupeKey === undefined ? undefined : `${j.kind}:${j.dedupeKey}`;
    const id = key === undefined ? uuidv7() : hashId(key);
    const runAt = j.runAt && j.runAt.getTime() > now ? j.runAt : new Date(now);
    const body: Body = {
      id,
      kind: j.kind,
      payload: j.payload ?? {},
      tenantId: j.tenantId,
      runAt: runAt.toISOString(),
      sentAt: new Date(now).toISOString(),
      attempts: 0,
      maxAttempts: j.maxAttempts ?? 5,
      lastError: null,
      dedupeKey: j.dedupeKey ?? null,
    };
    await this.send(this.cfg.queueUrl, body, runAt.getTime() - now, key === undefined ? undefined : sha256(key));
    return id;
  }

  /** FIFO hides a message that is not due yet. Each hide is one receive that is not a claim. */
  private hops(b: Body): number {
    if (!this.fifo) return 0;
    const delay = Date.parse(b.runAt) - Date.parse(b.sentAt);
    return delay > 0 ? Math.ceil(delay / (SQS_MAX_VISIBILITY_S * 1000)) : 0;
  }

  async claim(kinds: string[], owner: string, leaseMs: number, limit: number): Promise<ClaimedJob[]> {
    if (limit < 1) return [];
    const { client, sdk } = await this.api();
    const res = await client.send(
      new sdk.ReceiveMessageCommand({
        QueueUrl: this.cfg.queueUrl,
        MaxNumberOfMessages: Math.min(limit, 10),
        VisibilityTimeout: Math.max(1, seconds(leaseMs)),
        WaitTimeSeconds: 0,
        MessageSystemAttributeNames: ['ApproximateReceiveCount'],
      }),
    );
    const out: ClaimedJob[] = [];
    const now = this.clock.now();
    for (const m of res.Messages ?? []) {
      const receipt = m.ReceiptHandle as string;
      const body = parseBody(m);
      if (!body) continue; // A foreign message: SQS returns it after the visibility timeout, and the redrive policy of the queue moves it.
      if (kinds.length > 0 && !kinds.includes(body.kind)) {
        await client.send(new sdk.ChangeMessageVisibilityCommand({ QueueUrl: this.cfg.queueUrl, ReceiptHandle: receipt, VisibilityTimeout: 0 }));
        continue;
      }
      const wait = Date.parse(body.runAt) - now;
      if (wait > 0) {
        if (this.fifo) {
          await client.send(
            new sdk.ChangeMessageVisibilityCommand({ QueueUrl: this.cfg.queueUrl, ReceiptHandle: receipt, VisibilityTimeout: Math.min(seconds(wait), SQS_MAX_VISIBILITY_S) }),
          );
        } else {
          await this.send(this.cfg.queueUrl, { ...body, sentAt: new Date(now).toISOString() }, wait);
          await this.delete(receipt);
        }
        continue;
      }
      const received = Number(m.Attributes?.ApproximateReceiveCount ?? '1');
      const attempts = body.attempts + Math.max(1, received - this.hops(body));
      if (attempts > body.maxAttempts) {
        // The lease ended on the last attempt: the sweeper rule of contracts/jobs/states.json.
        await this.bury({ ...body, attempts: body.maxAttempts, lastError: 'lease expired' }, receipt);
        continue;
      }
      this.held.set(body.id, { receipt, owner, body, attempts });
      out.push({
        id: body.id,
        kind: body.kind,
        payload: body.payload,
        tenantId: body.tenantId,
        priority: 0,
        runAt: new Date(body.runAt),
        attempts,
        maxAttempts: body.maxAttempts,
        lastError: body.lastError,
        dedupeKey: body.dedupeKey,
      });
    }
    return out;
  }

  private take(id: string, owner: string | undefined, action: string): Held {
    const h = this.held.get(id);
    if (!h || (owner !== undefined && h.owner !== owner)) {
      throw new LaunchwrightError('queue.job.state', `Cannot ${action} job ${id}: this process does not hold its lease.`, { context: { id, action } });
    }
    return h;
  }

  private async delete(receipt: string, id?: string, action = 'delete'): Promise<void> {
    const { client, sdk } = await this.api();
    try {
      await client.send(new sdk.DeleteMessageCommand({ QueueUrl: this.cfg.queueUrl, ReceiptHandle: receipt }));
    } catch (cause) {
      throw this.leaseError(cause, id, action);
    }
  }

  private leaseError(cause: unknown, id: string | undefined, action: string): LaunchwrightError {
    const name = (cause as { name?: string }).name ?? '';
    if (/ReceiptHandleIsInvalid|MessageNotInflight|InvalidParameterValue/.test(name)) {
      return new LaunchwrightError('queue.job.state', `Cannot ${action} job ${id ?? ''}: its lease ended and another worker may hold it.`, {
        cause,
        context: { id, action },
      });
    }
    return new LaunchwrightError('queue.sqs.request', `SQS refused the ${action} of job ${id ?? ''}.`, { cause, context: { id, action } });
  }

  /** Moves a job to the dead-letter queue, or deletes it when there is none. */
  private async bury(body: Body, receipt: string): Promise<void> {
    if (this.cfg.deadLetterQueueUrl) await this.send(this.cfg.deadLetterQueueUrl, body, 0, `${body.id}:dead`);
    await this.delete(receipt, body.id, 'bury');
  }

  async complete(id: string, owner?: string): Promise<void> {
    const h = this.take(id, owner, 'complete');
    this.held.delete(id);
    await this.delete(h.receipt, id, 'complete');
  }

  async fail(id: string, error: string, retryAt?: Date, owner?: string): Promise<void> {
    const h = this.take(id, owner, 'fail');
    this.held.delete(id);
    const body: Body = { ...h.body, attempts: h.attempts, lastError: error };
    if (retryAt === undefined || h.attempts >= h.body.maxAttempts) {
      await this.bury(body, h.receipt);
      return;
    }
    const now = this.clock.now();
    const runAt = new Date(Math.max(now, retryAt.getTime()));
    await this.send(this.cfg.queueUrl, { ...body, runAt: runAt.toISOString(), sentAt: new Date(now).toISOString() }, runAt.getTime() - now);
    await this.delete(h.receipt, id, 'fail');
  }

  async heartbeat(id: string, leaseMs: number, owner?: string): Promise<void> {
    const h = this.take(id, owner, 'heartbeat');
    const { client, sdk } = await this.api();
    try {
      await client.send(
        new sdk.ChangeMessageVisibilityCommand({ QueueUrl: this.cfg.queueUrl, ReceiptHandle: h.receipt, VisibilityTimeout: Math.min(Math.max(1, seconds(leaseMs)), SQS_MAX_VISIBILITY_S) }),
      );
    } catch (cause) {
      this.held.delete(id);
      throw this.leaseError(cause, id, 'heartbeat');
    }
  }

  /** Reads the dead-letter queue without hiding its messages. */
  async deadLetters(limit: number): Promise<DeadJob[]> {
    const url = this.cfg.deadLetterQueueUrl;
    if (!url) return [];
    const { client, sdk } = await this.api();
    const out = new Map<string, DeadJob>();
    for (let round = 0; round < 10 && out.size < limit; round++) {
      const res = await client.send(new sdk.ReceiveMessageCommand({ QueueUrl: url, MaxNumberOfMessages: 10, VisibilityTimeout: 0, WaitTimeSeconds: 0 }));
      const messages = res.Messages ?? [];
      if (messages.length === 0) break;
      for (const m of messages) {
        const b = parseBody(m);
        if (b) out.set(b.id, { id: b.id, kind: b.kind, payload: b.payload, tenantId: b.tenantId, attempts: b.attempts, lastError: b.lastError });
      }
    }
    return [...out.values()].slice(0, limit);
  }

  async close(): Promise<void> {
    this.held.clear();
    const loaded = this.loaded;
    this.loaded = undefined;
    if (loaded) (await loaded).client.destroy();
  }
}
