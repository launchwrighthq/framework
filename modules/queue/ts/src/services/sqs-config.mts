import { z } from '@launchwrighthq/kernel';
import type { QueueCapability } from '../drivers/queue/contract.mts';

/**
 * Config of the `sqs` driver. Credentials come from the AWS default chain (instance role, task role, env).
 * - `queueUrl`: the queue. A URL that ends in `.fifo` is a FIFO queue. Required.
 * - `region`: the AWS region. Required.
 * - `endpoint`: another endpoint, for example a local SQS.
 * - `deadLetterQueueUrl`: dead jobs go here. Without it, a dead job is deleted and the driver lacks `deadLetter`.
 */
export const sqsQueueConfig = z.strictObject({
  queueUrl: z.string().url(),
  region: z.string().min(1),
  endpoint: z.string().url().optional(),
  deadLetterQueueUrl: z.string().url().optional(),
});
export type SqsQueueConfig = z.infer<typeof sqsQueueConfig>;

/** SQS delays a message by at most 15 minutes. */
export const SQS_MAX_DELAY_MS = 900_000;

/** A FIFO queue dedupes in a window, a standard queue delays, and a dead-letter queue keeps dead jobs. */
export function sqsCapabilities(cfg: SqsQueueConfig): QueueCapability[] {
  const caps: QueueCapability[] = cfg.queueUrl.endsWith('.fifo') ? ['exactlyOnceWindow'] : ['delay'];
  if (cfg.deadLetterQueueUrl) caps.push('deadLetter');
  return caps;
}
