import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Logger, systemClock, z } from '@launchwrighthq/kernel';
import type { Channel, GetMessage } from 'amqplib';
import { DEFAULT_LANE, kindMatches, Lanes } from '../../services/lanes.mts';
import { SentWakes, type WakeMessage, wakeMessage } from '../../services/wake.mts';
import { type ClaimedJob, type EnqueueInput, errorText, type Wake } from './contract.mts';
import { PostgresQueueDriver, pythonTableKeys } from './postgres.mts';

/** How long `take` sleeps between two polls of its queues: the default of key `pollSliceMs`. */
const POLL_SLICE_MS = 100;

/**
 * Config of the `rabbitmq` driver.
 * - `url`: the AMQP URL. Required.
 * - `project`: the prefix of the queue names. Default `lw`.
 * - `lanes`, `defaultLane`: the lane map; the queue manager fills them from `queue.lanes` and `queue.defaultLane`.
 * - `deliveryLimit`: a message delivered more often goes to the dead-letter queue. Default 5.
 * - `pollOnly`: kind patterns, without a payload rule, whose jobs get no wake message. A worker claims them by poll. Default `[]`.
 * - `pollSliceMs`: how long `take` sleeps between two polls of its queues. Default 100.
 */
export const rabbitMqQueueConfig = z.strictObject({
  url: z.string().min(1),
  project: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_.-]{0,100}$/)
    .default('lw'),
  lanes: z.record(z.string().min(1), z.array(z.string().min(1))).default({}),
  defaultLane: z.string().min(1).default(DEFAULT_LANE),
  deliveryLimit: z.number().int().positive().default(5),
  pollOnly: z.array(z.string().min(1)).default([]),
  pollSliceMs: z.number().int().positive().default(POLL_SLICE_MS),
  /** The database URL of the Python driver. */
  dbUrl: z.string().min(1).optional(),
  ...pythonTableKeys,
});
export type RabbitMqQueueConfig = z.infer<typeof rabbitMqQueueConfig>;

/** The part of an amqplib channel that the driver uses. Tests pass a stub. */
export type WakeChannel = Pick<Channel, 'assertQueue' | 'assertExchange' | 'bindQueue' | 'sendToQueue' | 'get' | 'ack' | 'nack' | 'reject'>;

/** Opens the channel. It returns a close function for the connection. */
export type WakeConnect = () => Promise<{ channel: WakeChannel; close(): Promise<void> }>;


/** The arguments of a lane queue, the same as in Python: a quorum queue with a delivery limit and the dead-letter exchange. */
export function laneArguments(project: string, deliveryLimit: number): Record<string, unknown> {
  return { 'x-queue-type': 'quorum', 'x-delivery-limit': deliveryLimit, 'x-dead-letter-exchange': `${project}.dead` };
}

/** The job id, the generation and the kind of a wake message. An older producer sends no kind. Throws `queue.rabbitmq.message`. */
export function decodeWake(body: Buffer): WakeMessage {
  let msg: unknown;
  try {
    msg = JSON.parse(body.toString('utf8'));
  } catch (cause) {
    throw new LaunchwrightError('queue.rabbitmq.message', 'A wake message is not { id, generation } JSON.', { cause });
  }
  const wake = wakeMessage(msg);
  if (wake === undefined) throw new LaunchwrightError('queue.rabbitmq.message', 'A wake message is not { id, generation } JSON.');
  return wake;
}

/**
 * Jobs live in Postgres rows, as with the `postgres` driver. RabbitMQ carries a wake message
 * `{ id, generation, kind }` per job that becomes claimable, on the quorum queue `<project>.<lane>` of the
 * job kind. A worker claims the row and commits, then acknowledges the message. A
 * message that fails to decode, or passes the delivery limit, goes to the dead-letter queue
 * `<project>.dead`. The row stays the truth, and the claim poll finds a job whose wake was lost.
 * An enqueue in the caller's transaction sends no wake: the row is not visible before the commit.
 */
export class RabbitMqQueueDriver extends PostgresQueueDriver {
  readonly cfg: RabbitMqQueueConfig;
  readonly lanes: Lanes;
  private opened: Promise<{ channel: WakeChannel; close(): Promise<void> }> | undefined;
  private readonly declared = new Set<string>();

  constructor(
    cfg: Record<string, unknown>,
    db: Db,
    private readonly open?: WakeConnect,
    clock?: Clock,
    private readonly log?: Logger,
  ) {
    super(db, 'rabbitmq', undefined, clock);
    this.cfg = rabbitMqQueueConfig.parse(cfg);
    this.lanes = new Lanes(this.cfg.lanes, this.cfg.defaultLane);
    for (const pattern of this.cfg.pollOnly) {
      if (/[[\]]/.test(pattern)) {
        throw new LaunchwrightError('queue.lane.pattern', `pollOnly pattern "${pattern}" has a payload rule; use a kind pattern such as gpu.*.`, { context: { lane: 'pollOnly', pattern } });
      }
    }
  }

  /** The queue of `lane`: `<project>.<lane>`. */
  queueOf(lane: string): string {
    return `${this.cfg.project}.${lane}`;
  }

  private channel(): Promise<WakeChannel> {
    this.opened ??= (async () => {
      const opened = this.open ? await this.open() : await defaultConnect(this.cfg.url);
      const dead = `${this.cfg.project}.dead`;
      await opened.channel.assertExchange(dead, 'fanout', { durable: true });
      await opened.channel.assertQueue(dead, { durable: true, arguments: { 'x-queue-type': 'quorum' } });
      await opened.channel.bindQueue(dead, dead, '');
      return opened;
    })().catch((cause: unknown) => {
      this.opened = undefined;
      throw new LaunchwrightError('queue.rabbitmq.connect', 'Cannot open the RabbitMQ wake channel.', { cause, context: { key: 'url' } });
    });
    return this.opened.then((o) => o.channel);
  }

  private async declare(ch: WakeChannel, queue: string): Promise<void> {
    if (this.declared.has(queue)) return;
    await ch.assertQueue(queue, { durable: true, arguments: laneArguments(this.cfg.project, this.cfg.deliveryLimit) });
    this.declared.add(queue);
  }

  /** Sends one wake message to the queue of the job's lane. A failure is a warning: the claim poll finds the job instead. A `pollOnly` kind gets none. */
  async publish(wake: Wake): Promise<void> {
    if (this.cfg.pollOnly.some((p) => kindMatches(p, wake.kind))) return;
    try {
      const ch = await this.channel();
      const queue = this.queueOf(this.lanes.laneOf(wake.kind, wake.payload));
      await this.declare(ch, queue);
      ch.sendToQueue(queue, Buffer.from(JSON.stringify({ id: wake.id, generation: wake.generation, kind: wake.kind })), { contentType: 'application/json', persistent: true });
    } catch (err) {
      this.log?.warn('queue.rabbitmq.publish_failed', { id: wake.id, error: errorText(err) });
    }
  }

  protected override async woken(wakes: Wake[]): Promise<void> {
    for (const w of wakes) await this.publish(w);
  }

  override async enqueue(j: EnqueueInput): Promise<string> {
    const id = await super.enqueue(j);
    const due = j.runAt === undefined || j.runAt.getTime() <= (this.clock ?? systemClock).now();
    // A new row has generation 0. A dedupe hit holds its own generation, so this wake is stale there and dropped.
    if (due && j.tx === undefined) await this.publish({ kind: j.kind, id, generation: 0, payload: j.payload });
    return id;
  }

  override async enqueueMany(list: readonly EnqueueInput[], tx?: Db): Promise<string[]> {
    const ids = await super.enqueueMany(list, tx);
    if (tx !== undefined) return ids;
    const now = (this.clock ?? systemClock).now();
    for (const [i, j] of list.entries()) {
      const id = ids[i];
      if (id !== undefined && (j.runAt === undefined || j.runAt.getTime() <= now)) await this.publish({ kind: j.kind, id, generation: 0, payload: j.payload });
    }
    return ids;
  }

  /** The next message of `queues`, polling every `pollSliceMs` until `timeoutMs` passes. One pass at least. */
  private async next(ch: WakeChannel, queues: string[], timeoutMs: number): Promise<GetMessage | null> {
    const clock = this.clock ?? systemClock;
    const end = clock.now() + timeoutMs;
    for (;;) {
      for (const q of queues) {
        await this.declare(ch, q);
        const msg = await ch.get(q, { noAck: false });
        if (msg) return msg;
      }
      if (clock.now() >= end) return null;
      await clock.sleep(Math.min(this.cfg.pollSliceMs, Math.max(1, end - clock.now())));
    }
  }

  async takeWake(lanes: readonly string[], kinds: string[], owner: string, leaseMs: number, timeoutMs: number): Promise<ClaimedJob | null> {
    const ch = await this.channel();
    let queues = (lanes.length > 0 ? lanes : this.lanes.names).map((l) => this.queueOf(l));
    const clock = this.clock ?? systemClock;
    const end = clock.now() + timeoutMs;
    const sent = new SentWakes();
    for (;;) {
      const msg = await this.next(ch, queues, end - clock.now());
      if (!msg) return null;
      let wake: WakeMessage;
      try {
        wake = decodeWake(msg.content);
      } catch (err) {
        this.log?.warn('queue.rabbitmq.poison', { queue: msg.fields.routingKey, error: errorText(err) });
        ch.reject(msg, false);
        // eslint-disable-next-line no-restricted-syntax -- the poison message went to the dead-letter queue, and the claim poll still finds its job
        return null;
      }
      if (wake.kind === undefined || kinds.includes(wake.kind)) return this.settleWake(ch, msg, wake, () => this.claimOne(wake.id, wake.generation, kinds, owner, leaseMs));
      await this.settleWake(ch, msg, wake, async () => {
        const again = await this.waitingWake(wake.id, wake.generation);
        if (again) await this.publish(again);
      });
      const left = end - clock.now();
      if (left <= 0) return null;
      // A lane that holds only wakes of other kinds must not hide the other lanes, nor make this loop spin.
      queues = [...queues.slice(1), ...queues.slice(0, 1)];
      if (sent.cameAround(wake)) await clock.sleep(Math.min(this.cfg.pollSliceMs, left));
    }
  }

  /** Runs `act` for a taken message, then acknowledges it. A failure of `act` gives the message back. */
  private async settleWake<T>(ch: WakeChannel, msg: GetMessage, wake: WakeMessage, act: () => Promise<T>): Promise<T> {
    let done: T;
    try {
      done = await act();
    } catch (cause) {
      ch.nack(msg, false, true);
      throw new LaunchwrightError('queue.rabbitmq.claim', `Cannot claim job ${wake.id} of a wake message. The message goes back to its queue.`, { cause, context: { id: wake.id } });
    }
    ch.ack(msg);
    return done;
  }

  async close(): Promise<void> {
    const opened = this.opened;
    this.opened = undefined;
    this.declared.clear();
    if (opened) await (await opened).close();
  }
}

async function defaultConnect(url: string): Promise<{ channel: WakeChannel; close(): Promise<void> }> {
  // The SDK loads on the first connect, so an app on another driver never loads it.
  const { connect } = await import('amqplib');
  const conn = await connect(url);
  const channel = await conn.createChannel();
  return { channel, close: () => conn.close() };
}
