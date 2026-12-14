// The bodies that the status Worker posts to the status app. The Worker signs each body with the
// `Lw-Signature` v2 scheme of `webhooks`, through WebCrypto, keyed with `STATUS_EDGE_SECRET`, and
// sends a fresh `Lw-Delivery` id per post. The receiver checks it with `lwSignature`.
import { z } from '@launchwrighthq/kernel';

/** `POST /ops/status/uptime`: one batch per Worker cron run. */
export const UPTIME_PATH = '/ops/status/uptime';
/** `POST /ops/status/mail`: one post per alert mail. */
export const MAIL_PATH = '/ops/status/mail';
/** `POST /ops/status/alertmanager`: the Alertmanager `webhook` receiver, with a bearer token. */
export const ALERTMANAGER_PATH = '/ops/status/alertmanager';

export const uptimeResultSchema = z.strictObject({
  name: z.string().min(1),
  url: z.url(),
  ok: z.boolean(),
  /** The HTTP status, or null when no answer came. */
  status: z.number().int().nullable(),
  ms: z.number().int().nonnegative(),
  /** One line, for example `timeout after 10000 ms` or `body text not found`. */
  error: z.string().optional(),
});
export type UptimeResult = z.infer<typeof uptimeResultSchema>;

export const uptimeBatchSchema = z.strictObject({
  /** ISO time of the cron run. */
  at: z.iso.datetime(),
  results: z.array(uptimeResultSchema),
});
export type UptimeBatch = z.infer<typeof uptimeBatchSchema>;

export const mailPostSchema = z.strictObject({
  from: z.string(),
  to: z.string(),
  /** At most 300 characters. */
  subject: z.string().max(300),
  /** Plain text, HTML turned to text with each link kept. At most 1 500 characters. */
  text: z.string().max(1500),
  /** ISO time from the `Date` header, or the receive time. */
  date: z.iso.datetime(),
  messageId: z.string().min(1),
});
export type MailPost = z.infer<typeof mailPostSchema>;
