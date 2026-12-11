import { z } from '@launchwrighthq/kernel/zod-mode';

/** Large mail providers. Many honest sign-ups share them, so `domain_velocity` skips them. */
export const COMMON_DOMAINS = [
  'aol.com',
  'gmail.com',
  'gmx.de',
  'gmx.net',
  'googlemail.com',
  'hotmail.com',
  'icloud.com',
  'live.com',
  'mail.ru',
  'me.com',
  'outlook.com',
  'proton.me',
  'protonmail.com',
  'qq.com',
  'web.de',
  'yahoo.com',
  'yandex.ru',
];

const score = z.number().int().min(0).max(101);

/** The deadline of the list download. The `safeFetch` default of 10 s is too short for the list on a slow link. */
const DOWNLOAD_TIMEOUT_MS = 60_000;

function isRegExp(src: string): boolean {
  try {
    new RegExp(src, 'i');
    return true;
  } catch (cause) {
    // A SyntaxError: zod reports the key with the message of the refine.
    if (!(cause instanceof SyntaxError)) throw cause;
    return false;
  }
}

/**
 * Config section `abuse`.
 * - `cache`: the cache driver of the velocity counters. Absent: the default driver.
 * - `risk`: thresholds, weights and velocity limits of the sign-up score.
 * - `disposable`: the list file, more domains, allowed domains, and the deadline of
 *   `lw abuse disposable update` (`downloadTimeoutMs`).
 * - `captcha.default` and `captcha.drivers.<name>`: the captcha verifiers.
 * - `bot`: the action of the bot middleware.
 * - `retention`: the schedule, batch size and days of the retention policies.
 */
export const abuseConfig = z.strictObject({
  cache: z.string().min(1).optional(),
  risk: z
    .strictObject({
      thresholds: z
        .strictObject({ allow: score.default(0), review: score.default(30), block: score.default(70) })
        .prefault({})
        .refine((t) => t.allow === 0 && t.review <= t.block, { message: 'allow must be 0, and review must not be over block' }),
      weights: z.record(z.string(), z.number().int().min(0).max(100)).default({}),
      ipPerHour: z.number().int().min(1).default(3),
      subnetPerHour: z.number().int().min(1).default(10),
      domainPerHour: z.number().int().min(1).default(20),
      commonDomains: z.array(z.string().min(1).toLowerCase()).default(COMMON_DOMAINS),
    })
    .prefault({}),
  disposable: z
    .strictObject({
      file: z.string().min(1).optional(),
      extra: z.array(z.string().min(1).toLowerCase()).default([]),
      allow: z.array(z.string().min(1).toLowerCase()).default([]),
      downloadTimeoutMs: z.number().int().min(1).default(DOWNLOAD_TIMEOUT_MS),
    })
    .prefault({}),
  captcha: z
    .strictObject({
      default: z.string().min(1).default('fake'),
      drivers: z.record(z.string(), z.record(z.string(), z.unknown())).prefault({}),
    })
    .prefault({}),
  bot: z
    .strictObject({
      action: z.enum(['tag', 'block']).default('tag'),
      allowCrawlers: z.boolean().default(true),
      allow: z.array(z.string().min(1).refine(isRegExp, { message: 'must be a valid regular expression' })).default([]),
    })
    .prefault({}),
  retention: z
    .strictObject({
      enabled: z.boolean().default(true),
      cron: z.string().min(1).default('17 3 * * *'),
      batch: z.number().int().min(1).max(100_000).default(1_000),
      days: z.record(z.string(), z.number().int().min(1)).default({}),
      audit: z
        .strictObject({
          enabled: z.boolean().default(true),
          days: z.number().int().min(1).default(365),
        })
        .prefault({}),
    })
    .prefault({}),
});
export type AbuseConfig = z.infer<typeof abuseConfig>;
