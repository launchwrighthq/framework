import type { Db } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import type { ProductMatch, SourceInput } from './services/classify.mts';
import { RANGES } from './services/ranges.mts';

const NAME = /^[a-z][a-z0-9_-]{0,39}$/;
const HOST = z.string().regex(/^[a-z0-9*-]+(\.[a-z0-9*-]+)*$/, 'a lower-case host such as example.com or name.*');
const isFunction = (v: unknown): boolean => typeof v === 'function';

/** The reader of one language column: the value of each user, or null where the user set none. */
export type LanguageReader = (q: { db: Db; tenantIds: readonly string[] | null }) => Promise<ReadonlyArray<{ userId: string; tenantId: string; value: string | null }>>;

/** The entity of one page address, for the Pages card. Null: the page has no entity. */
export type PageResolver = (url: string) => { id: string; title: string; href?: string } | null;

const sourceRule = z.strictObject({
  name: z.string().regex(NAME),
  source: z.string().regex(NAME),
  channel: z.string().regex(NAME).optional(),
  match: z.custom<(input: SourceInput) => ProductMatch>(isFunction, 'must be a function of the source input'),
});

const languageColumn = z.strictObject({
  key: z.string().regex(NAME),
  label: z.string().min(1).max(40),
  read: z.custom<LanguageReader>(isFunction, 'must be a function that reads the column values'),
  /** The key of an earlier column whose value counts where this one has none. */
  fallback: z.string().regex(NAME).optional(),
});

const searchConsoleSite = z.strictObject({
  tenantId: z.uuid(),
  /** The site address as the search console names it, for example `sc-domain:example.com`. */
  address: z.string().min(1).max(300),
  /** Per engine (driver name), the secret reference of its credentials, and the address when the engine names the site another way. */
  engines: z.record(z.string().regex(NAME), z.strictObject({ secret: z.string().min(1).max(200), address: z.string().min(1).max(300).optional() })),
});

/**
 * Config section `audience`.
 * - `ranges`: the ranges that the cards offer.
 * - `sources`: product rules, in order, before the framework rules.
 * - `searchEngines`, `socialNetworks`: extra hosts per channel; a new channel joins its list.
 * - `ownHosts`: the hosts of the project, never counted as a referrer.
 * - `attachWindowMs`: a visitor attached this long after the user was created is the first door.
 * - `searchConsole`: the sites per tenant, the import cron and its days.
 * - `languageColumns`: language columns after Interface. `pageEntity`: the page resolver.
 * - `cache`: the cache driver of the answers (absent: the default). `cacheTtlMs`: how long an answer holds.
 * - `snapshotsCron`: with the `queue` module, the cron of job `audience.snapshots`. Null: not scheduled.
 */
export const audienceConfig = z.strictObject({
  ranges: z.array(z.enum(RANGES)).min(1).default([...RANGES]),
  sources: z.array(sourceRule).default([]),
  searchEngines: z.record(z.string().regex(NAME), z.array(HOST)).default({}),
  socialNetworks: z.record(z.string().regex(NAME), z.array(HOST)).default({}),
  ownHosts: z.array(HOST).default([]),
  attachWindowMs: z.number().int().min(0).default(600_000),
  searchConsole: z
    .strictObject({
      sites: z.array(searchConsoleSite).default([]),
      cron: z.string().min(1).nullable().default('23 4 * * *'),
      days: z.number().int().min(1).max(480).default(3),
      /** The settings of each search console driver by name, such as `{ google: { timeoutMs: 30000 } }`. */
      drivers: z.record(z.string().regex(NAME), z.record(z.string(), z.unknown())).default({}),
    })
    .prefault({}),
  languageColumns: z.array(languageColumn).default([]),
  pageEntity: z
    .strictObject({
      label: z.string().min(1).max(40),
      resolve: z.custom<PageResolver>(isFunction, 'must be a function from a page address to an entity'),
    })
    .nullable()
    .default(null),
  cache: z.string().min(1).optional(),
  cacheTtlMs: z.number().int().min(1_000).default(60_000),
  snapshotsCron: z.string().min(1).nullable().default('*/10 * * * *'),
});
export type AudienceConfig = z.infer<typeof audienceConfig>;
export type AudienceConfigInput = z.input<typeof audienceConfig>;
