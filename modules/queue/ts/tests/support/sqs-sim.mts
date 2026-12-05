// An in-memory SQS behind aws-sdk-client-mock. It keeps the SQS rules that the driver relies on:
// DelaySeconds, the visibility timeout, a new receipt handle per receive, ApproximateReceiveCount,
// and the 5-minute FIFO dedupe window.
import { randomUUID } from 'node:crypto';
import {
  ChangeMessageVisibilityCommand,
  type ChangeMessageVisibilityCommandInput,
  DeleteMessageCommand,
  type DeleteMessageCommandInput,
  ReceiveMessageCommand,
  type ReceiveMessageCommandInput,
  SendMessageCommand,
  type SendMessageCommandInput,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { mockClient } from 'aws-sdk-client-mock';

interface SimMessage {
  id: string;
  body: string;
  visibleAt: number;
  receipt: string | null;
  receives: number;
}

function sqsError(name: string, message: string): Error {
  const err = new Error(message);
  err.name = name;
  return err;
}

export class SqsSim {
  readonly queues = new Map<string, SimMessage[]>();
  private readonly dedupe = new Map<string, number>();

  /** The clock of the delays, the visibility timeouts and the dedupe window. Give the drivers under test the same clock. */
  constructor(readonly clock: Clock = systemClock) {}

  private queue(url: string): SimMessage[] {
    let q = this.queues.get(url);
    if (!q) {
      q = [];
      this.queues.set(url, q);
    }
    return q;
  }

  send(input: SendMessageCommandInput): { MessageId: string } {
    const url = input.QueueUrl as string;
    if (url.endsWith('.fifo')) {
      if (!input.MessageGroupId || !input.MessageDeduplicationId) throw sqsError('MissingParameter', 'FIFO needs MessageGroupId and MessageDeduplicationId');
      if (input.DelaySeconds !== undefined) throw sqsError('InvalidParameterValue', 'FIFO queues do not support per-message DelaySeconds');
      const key = `${url}|${input.MessageDeduplicationId}`;
      const seen = this.dedupe.get(key);
      if (seen !== undefined && this.clock.now() - seen < 300_000) return { MessageId: randomUUID() };
      this.dedupe.set(key, this.clock.now());
    }
    if ((input.DelaySeconds ?? 0) > 900) throw sqsError('InvalidParameterValue', 'DelaySeconds is at most 900');
    const id = randomUUID();
    this.queue(url).push({ id, body: input.MessageBody as string, visibleAt: this.clock.now() + (input.DelaySeconds ?? 0) * 1000, receipt: null, receives: 0 });
    return { MessageId: id };
  }

  receive(input: ReceiveMessageCommandInput): { Messages: Array<{ MessageId: string; Body: string; ReceiptHandle: string; Attributes: Record<string, string> }> } {
    const now = this.clock.now();
    const out = [];
    for (const m of this.queue(input.QueueUrl as string)) {
      if (out.length >= (input.MaxNumberOfMessages ?? 1)) break;
      if (m.visibleAt > now) continue;
      m.receives += 1;
      m.receipt = randomUUID();
      m.visibleAt = now + (input.VisibilityTimeout ?? 30) * 1000;
      out.push({ MessageId: m.id, Body: m.body, ReceiptHandle: m.receipt, Attributes: { ApproximateReceiveCount: String(m.receives) } });
    }
    return { Messages: out };
  }

  private byReceipt(url: string, receipt: string): SimMessage {
    const m = this.queue(url).find((x) => x.receipt === receipt);
    if (!m) throw sqsError('ReceiptHandleIsInvalid', 'The receipt handle is not valid');
    return m;
  }

  delete(input: DeleteMessageCommandInput): object {
    const q = this.queue(input.QueueUrl as string);
    const m = this.byReceipt(input.QueueUrl as string, input.ReceiptHandle as string);
    q.splice(q.indexOf(m), 1);
    return {};
  }

  changeVisibility(input: ChangeMessageVisibilityCommandInput): object {
    const m = this.byReceipt(input.QueueUrl as string, input.ReceiptHandle as string);
    if (m.visibleAt <= this.clock.now()) throw sqsError('MessageNotInflight', 'The message is not in flight');
    m.visibleAt = this.clock.now() + (input.VisibilityTimeout ?? 0) * 1000;
    return {};
  }

  /** Mocks every SQSClient. Call `restore()` on the result after the tests. */
  install(): ReturnType<typeof mockClient> {
    const mock = mockClient(SQSClient);
    mock.on(SendMessageCommand).callsFake((i: SendMessageCommandInput) => this.send(i));
    mock.on(ReceiveMessageCommand).callsFake((i: ReceiveMessageCommandInput) => this.receive(i));
    mock.on(DeleteMessageCommand).callsFake((i: DeleteMessageCommandInput) => this.delete(i));
    mock.on(ChangeMessageVisibilityCommand).callsFake((i: ChangeMessageVisibilityCommandInput) => this.changeVisibility(i));
    return mock;
  }
}
