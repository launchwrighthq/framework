import { z } from '@launchwrighthq/kernel';

const driverMap = z.record(z.string(), z.record(z.string(), z.unknown())).default({});

const budget = z.strictObject({
  /** The most sends to one user on one channel in one window. */
  limit: z.number().int().min(1),
  windowMs: z.number().int().min(1000),
});

/**
 * Config section `notify`. `drivers.<channel>` holds the config of each channel driver; the channel
 * name is the driver name. Boot builds every configured channel and every channel that a
 * definition names, so a missing key fails boot with the key named.
 */
export const notifyConfig = z.strictObject({
  /** The channel of `driver()` without a name. The service always names the channel. */
  default: z.string().min(1).default('log'),
  drivers: driverMap,
  /** The locale of a recipient without one. */
  defaultLocale: z.string().min(2).default('en'),
  /** The time zone of a recipient without one, for quiet windows and daily digests. */
  defaultTimezone: z.string().min(1).default('UTC'),
  /** A second notification with the same dedupe key inside this window is dropped. */
  dedupeWindowMs: z.number().int().min(0).default(86_400_000),
  /** The send budget per user and channel. `channels.<name>` overrides it for one channel. */
  budget: budget
    .extend({ channels: z.record(z.string(), budget).default({}) })
    .prefault({ limit: 20, windowMs: 60_000 }),
  /** Failed sends of a delivery before it is `failed`. */
  maxAttempts: z.number().int().min(1).default(8),
  /**
   * A send claims its row for this long. A second job of the same row waits for the claim, so two
   * workers do not send one delivery twice. After a crash, the row is sent again when the claim ends.
   */
  leaseMs: z.number().int().min(1000).default(300_000),
  /** The retry delay when the channel names none: `min(maxMs, baseMs * 2^(attempts - 1)) * random(0.5, 1.0)`. */
  backoff: z.strictObject({ baseMs: z.number().int().min(1), maxMs: z.number().int().min(1) }).prefault({ baseMs: 5_000, maxMs: 3_600_000 }),
  campaigns: z
    .strictObject({
      /** The rows of one release transaction of a held campaign. */
      releaseChunk: z.number().int().min(1).default(1_000),
    })
    .prefault({}),
  subscriptions: z
    .strictObject({
      /**
       * `one`: an address has one owner, and a save of another owner moves the row only with proof of
       * the browser. `many`: each user has a row of its own for one address, as when one browser
       * holds several accounts. `many` needs the unique index on `(channel, address)` gone.
       */
      owners: z.enum(['one', 'many']).default('one'),
    })
    .prefault({}),
  quiet: z
    .strictObject({
      /** Channels that send inside a quiet window. The in-app feed makes no sound. */
      exempt: z.array(z.string()).default(['in-app', 'log']),
    })
    .prefault({}),
  digest: z
    .strictObject({
      /** Register the two sweeper schedules. Turn off to run the sweepers some other way. */
      enabled: z.boolean().default(true),
      /** The cron (UTC) of `notify.digest_hourly`. It sends each hourly group whose first item is from an earlier hour. */
      hourlyCron: z.string().min(1).default('1 * * * *'),
      /** The cron (UTC) of `notify.digest_daily`. It runs each hour, because the send hour is local to each user. */
      dailyCron: z.string().min(1).default('2 * * * *'),
      /** The local hour (0 to 23) at which a daily digest goes out. */
      dailyHour: z.number().int().min(0).max(23).default(9),
      /** The most items in one digest message. A digest takes the oldest items; the rest wait for the next sweep. */
      maxItems: z.number().int().min(1).max(500).default(50),
    })
    .prefault({}),
  /** The cap across automatic types, per user. A type opts out with `cap: false`. */
  cap: z
    .strictObject({
      /** The most automatic notifications in any 24 hours. */
      maxPerDay: z.number().int().min(1).default(2),
      /** The least time between two automatic notifications. */
      minGapHours: z.number().min(0).default(4),
    })
    .prefault({}),
  /** The send window of automatic types, in the reader's time zone. An end before the start spans midnight. */
  sendWindow: z
    .strictObject({
      startHour: z.number().int().min(0).max(23).default(9),
      endHour: z.number().int().min(0).max(24).default(23),
    })
    .prefault({}),
  /** The open tracking of links. `track(url)` adds `<param>=<mark>`. */
  openTracking: z.strictObject({ param: z.string().regex(/^[a-z_][a-z0-9_]{0,31}$/).default('lw_n') }).prefault({}),
  unsubscribe: z
    .strictObject({
      /** The HMAC key of the unsubscribe token, 32 characters or more. Absent: no type carries an unsubscribe link, and a type with `email` and `unsubscribe` fails boot. */
      secret: z.string().min(32).optional(),
      /** The origin of the link, for example `https://app.example.com`. */
      baseUrl: z.url().optional(),
      /** The path of the unsubscribe route. */
      path: z.string().startsWith('/').default('/v1/unsubscribe'),
    })
    .prefault({}),
  retention: z
    .strictObject({
      /** Register the schedule of job `notify.retention`. */
      enabled: z.boolean().default(true),
      cron: z.string().min(1).default('23 3 * * *'),
      /** Deliveries that are sent or failed and older than this go. A pending row stays. */
      deliveryDays: z.number().int().min(1).default(90),
      /** Read inbox rows older than this go. An unread row stays. */
      inboxReadDays: z.number().int().min(1).default(90),
    })
    .prefault({}),
  receipts: z
    .strictObject({
      /** Register the schedule of job `notify.push_receipts`. It needs a channel with capability `receipts` (expo). */
      enabled: z.boolean().default(false),
      cron: z.string().min(1).default('*/15 * * * *'),
      /** A receipt is read this long after the send. Expo names 15 minutes. */
      minAgeMs: z.number().int().min(0).default(900_000),
    })
    .prefault({}),
  /** The SSE stream of the inbox: a read every `pollMs`; the stream closes after `maxMs` and the client opens it again. */
  stream: z.strictObject({ pollMs: z.number().int().min(250).default(5_000), maxMs: z.number().int().min(1_000).default(300_000) }).prefault({}),
  alerts: z
    .strictObject({
      /** On `auth.device_new`, send type `auth.new-device`. Needs the `auth` module. */
      newDevice: z
        .strictObject({
          enabled: z.boolean().default(true),
          channels: z.array(z.string().min(1)).min(1).default(['in-app']),
        })
        .prefault({}),
    })
    .prefault({}),
  routes: z
    .strictObject({
      /** Route ids to turn off, for example `notifications.stream`. */
      disable: z.array(z.string()).default([]),
    })
    .prefault({}),
});
export type NotifyConfig = z.infer<typeof notifyConfig>;
