// A stub amqplib channel: queues in memory with acknowledgements, a delivery limit and dead-lettering.
import type { GetMessage, Message } from 'amqplib';
import type { WakeChannel, WakeConnect } from '../../src/index.mts';

interface Entry {
  content: Buffer;
  deliveries: number;
}

export class AmqpStub {
  readonly sent: Array<{ queue: string; body: unknown }> = [];
  readonly asserted: Array<{ queue: string; options: unknown }> = [];
  readonly queues = new Map<string, Entry[]>();
  private readonly args = new Map<string, Record<string, unknown>>();
  private readonly bindings = new Map<string, string>();
  private readonly unacked = new Map<number, { queue: string; entry: Entry }>();
  private tag = 0;
  acked = 0;
  requeued = 0;
  closed = false;

  /** The bodies that wait in `queue`, as JSON when they parse. */
  bodies(queue: string): unknown[] {
    return (this.queues.get(queue) ?? []).map((e) => {
      try {
        return JSON.parse(e.content.toString('utf8')) as unknown;
      } catch {
        return e.content.toString('utf8');
      }
    });
  }

  /** Puts a raw message in `queue`, as a broker does for a publisher. */
  push(queue: string, content: Buffer): void {
    const list = this.queues.get(queue) ?? [];
    list.push({ content, deliveries: 0 });
    this.queues.set(queue, list);
  }

  /** The messages that were delivered and wait for ack, nack or reject. */
  get pending(): number {
    return this.unacked.size;
  }

  private deadLetter(queue: string, entry: Entry): void {
    const exchange = this.args.get(queue)?.['x-dead-letter-exchange'];
    if (typeof exchange !== 'string') return;
    const target = this.bindings.get(exchange);
    if (target) this.push(target, entry.content);
  }

  private settle(msg: Message): { queue: string; entry: Entry } {
    const found = this.unacked.get(msg.fields.deliveryTag);
    if (!found) throw new Error(`delivery tag ${msg.fields.deliveryTag} is not pending`);
    this.unacked.delete(msg.fields.deliveryTag);
    return found;
  }

  readonly channel: WakeChannel = {
    assertQueue: async (queue: string, options?: { arguments?: Record<string, unknown> }) => {
      this.asserted.push({ queue, options });
      this.args.set(queue, options?.arguments ?? {});
      if (!this.queues.has(queue)) this.queues.set(queue, []);
      return { queue, messageCount: 0, consumerCount: 0 };
    },
    assertExchange: async (exchange: string) => ({ exchange }),
    bindQueue: async (queue: string, source: string) => {
      this.bindings.set(source, queue);
      return {};
    },
    sendToQueue: (queue: string, content: Buffer) => {
      this.sent.push({ queue, body: JSON.parse(content.toString('utf8')) });
      this.push(queue, content);
      return true;
    },
    get: async (queue: string) => {
      const entry = this.queues.get(queue)?.shift();
      if (!entry) return false;
      entry.deliveries += 1;
      this.tag += 1;
      this.unacked.set(this.tag, { queue, entry });
      const fields = { deliveryTag: this.tag, redelivered: entry.deliveries > 1, exchange: '', routingKey: queue, messageCount: 0 };
      return { content: entry.content, fields, properties: {} } as unknown as GetMessage;
    },
    ack: (msg: Message) => {
      this.settle(msg);
      this.acked += 1;
    },
    nack: (msg: Message, _allUpTo?: boolean, requeue = true) => {
      const { queue, entry } = this.settle(msg);
      const limit = this.args.get(queue)?.['x-delivery-limit'];
      if (!requeue || (typeof limit === 'number' && entry.deliveries > limit)) return this.deadLetter(queue, entry);
      this.requeued += 1;
      this.queues.get(queue)?.unshift(entry);
    },
    reject: (msg: Message, requeue = true) => {
      const { queue, entry } = this.settle(msg);
      if (requeue) this.queues.get(queue)?.unshift(entry);
      else this.deadLetter(queue, entry);
    },
  };

  readonly connect: WakeConnect = async () => ({
    channel: this.channel,
    close: async () => {
      this.closed = true;
    },
  });
}
