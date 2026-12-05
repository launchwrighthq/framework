import { LaunchwrightError, z } from '@launchwrighthq/kernel';

const driverMap = z.record(z.string(), z.record(z.string(), z.unknown())).default({});
const tolerance = z.number().int().min(0).default(300);

/**
 * Config section `mail`. `default` and `drivers` select the transports; `drivers.<name>` holds
 * the config of each transport, and each transport checks its own keys at boot.
 */
export const mailConfig = z.strictObject({
  /** The transport that `driver()` and `send()` use. */
  default: z.string().min(1).default('log'),
  drivers: driverMap,
  /** The From address of a message that has none and whose transport config has none. */
  from: z.string().min(3).optional(),
  templates: z
    .strictObject({
      /** The template folder: `<dir>/<templateId>/template.mjml` and `messages/<locale>.json`. */
      dir: z.string().min(1).default('mail/templates'),
      /** The theme whose layouts `render()` uses when the call names none. */
      theme: z.string().min(1).default('default'),
      /** Theme name to layout folder (`<folder>/<layout>.mjml`). Theme `default` is built in. */
      layouts: z.record(z.string(), z.string().min(1)).default({}),
      /** The last locale of every fallback chain. */
      fallbackLocale: z.string().min(2).default('en'),
      /** Keep parsed template files in memory. Turn off while you edit templates. */
      cache: z.boolean().default(true),
      /** Read versioned overrides from table `mail_templates`. Needs `db`. */
      overrides: z.boolean().default(true),
    })
    .prefault({}),
  suppressions: z
    .strictObject({
      /** Check table `mail_suppressions` on every `send`. Needs `db`: without a DB binding no check runs. */
      enabled: z.boolean().default(true),
    })
    .prefault({}),
  outbox: z
    .strictObject({
      /** Register the schedule of job `mail.outbox`. Needs the `queue` module. */
      enabled: z.boolean().default(false),
      /** The cron (UTC) of `mail.outbox`. */
      cron: z.string().min(1).default('* * * * *'),
      /** The wait after each failed send: 1, 5, 15 and 60 minutes. After the end of the list, the last wait repeats. */
      backoffMs: z.array(z.number().int().min(1000)).min(1).default([60_000, 300_000, 900_000, 3_600_000]),
      /** The failed send that is final: the row is `failed`. */
      maxAttempts: z.number().int().min(1).default(5),
      /** A claimed row returns to the queue after this time, for a worker that died. */
      leaseMs: z.number().int().min(1000).default(300_000),
      /** The most rows of one run. */
      batch: z.number().int().min(1).max(500).default(50),
      /** Job `mail.outbox.purge` deletes the `sent` and `failed` rows last changed more than this many days ago. */
      retentionDays: z.number().int().min(1).default(30),
    })
    .prefault({}),
  /** The webhook secrets of `inbound.verify`, one entry per provider. */
  inbound: z
    .strictObject({
      mailgun: z.strictObject({ signingKey: z.string().min(1), toleranceSeconds: tolerance }).optional(),
      resend: z.strictObject({ secret: z.string().regex(/^whsec_[A-Za-z0-9+/=]+$/, 'a Svix secret starts with whsec_'), toleranceSeconds: tolerance }).optional(),
      rapidmail: z.strictObject({ secret: z.string().min(1), toleranceSeconds: tolerance }).optional(),
    })
    .prefault({}),
});
export type MailConfig = z.infer<typeof mailConfig>;
export type MailTemplatesConfig = MailConfig['templates'];
export type MailInboundConfig = MailConfig['inbound'];

/**
 * Throws `config.key.unknown` for the key `mailbox`. The module reads no inbox, and a section
 * parse drops an unknown key without an error, so the key must fail at boot.
 */
function refuseMailbox(raw: unknown): unknown {
  if (typeof raw === 'object' && raw !== null && 'mailbox' in raw) {
    throw new LaunchwrightError(
      'config.key.unknown',
      'Unknown config key "mail.mailbox": the mail module reads no inbox. Remove mail.mailbox and read the inbox in the project.',
      { context: { key: 'mail.mailbox' } },
    );
  }
  return raw;
}

/** The schema that boot parses section `mail` with: `mailConfig`, and the refusal of `mailbox`. */
export const mailSection = z.preprocess(refuseMailbox, mailConfig);
