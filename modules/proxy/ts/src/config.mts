import { z } from '@launchwrighthq/kernel';
import { numeric } from './services/numeric.mts';

/** The chain value that means no proxy. */
export const DIRECT = 'direct';
/** Names that no profile may take: `direct` is a chain value, `TASK` is an env key part. */
export const RESERVED_PROFILES: readonly string[] = [DIRECT, 'task'];
export const PROFILE_NAME = /^[a-z0-9_]{1,64}$/;
export const TASK_NAME = /^[A-Za-z0-9_.:-]{1,100}$/;

const COUNTRY = z
  .string()
  .regex(/^[A-Za-z]{2}$/, 'is not an ISO 3166-1 alpha-2 code')
  .transform((c) => c.toUpperCase());

/** One profile: the driver kind and the fields of that driver. Boot checks the fields. */
const profileConfig = z.strictObject({ driver: z.string().min(1) }).catchall(z.unknown());
export type ProfileConfig = z.infer<typeof profileConfig>;

const taskObject = z
  .strictObject({
    chain: z.string().min(1),
    /** False: no candidate gives `null`, and the caller dials direct. */
    required: z.boolean().default(true),
    /** The most live assignments of this task on one exit. */
    maxPerExit: numeric(z.number().int().min(1).optional()),
    /** The target country when the caller passes none. Default: `defaultCountry`. */
    country: COUNTRY.optional(),
    /** True: no nearest-country fallback. */
    strictCountry: z.boolean().default(false),
  })
  .strict();
export type TaskConfig = z.infer<typeof taskObject>;

/** A string is the short form of `{ chain }`. */
const taskConfig = z.preprocess((v) => (typeof v === 'string' ? { chain: v } : v), taskObject);

/** The links of a chain, left first: `a|b` gives `['a', 'b']`. */
export function chainLinks(chain: string): string[] {
  return chain.split('|').map((link) => link.trim());
}

/** Why a chain is invalid, or undefined for a valid chain. */
function chainProblem(chain: string, profiles: ReadonlySet<string>): string | undefined {
  const links = chainLinks(chain);
  if (links.some((l) => l === '')) return `has an empty link in "${chain}"`;
  if (links.includes(DIRECT)) return links.length === 1 ? undefined : `mixes "${DIRECT}" with profiles in "${chain}"`;
  const unknown = links.find((l) => !profiles.has(l));
  if (unknown !== undefined) return `names profile "${unknown}", which proxy.profiles does not declare`;
  const twice = links.find((l, i) => links.indexOf(l) !== i);
  if (twice !== undefined) return `names profile "${twice}" twice`;
  return undefined;
}

/**
 * Config section `proxy`. `profiles.<name>` holds one account or plan, `tasks.<task>`
 * the chain of profiles of one kind of traffic, `fallback` the chain of a task without an entry.
 */
/** The longest fault or ban reason that the pool stores, in characters: the default of `proxy.reasonMax`. */
export const REASON_MAX = 500;

export const proxyConfig = z
  .strictObject({
    profiles: z
      .record(
        z
          .string()
          .regex(PROFILE_NAME, 'is not a profile name (lower case letters, digits and _)')
          .refine((n) => !RESERVED_PROFILES.includes(n), 'is a reserved name'),
        profileConfig,
      )
      .default({}),
    tasks: z.record(z.string().regex(TASK_NAME, 'is not a task name'), taskConfig).default({}),
    fallback: z.string().min(1).optional(),
    defaultCountry: COUNTRY.optional(),
    /** How long a profile is skipped after a PROVIDER fault, in milliseconds. */
    cooldownMs: numeric(z.number().int().min(0).default(60_000)),
    /** The longest fault or ban reason that the pool stores and logs, in characters. A longer one is cut. */
    reasonMax: numeric(z.number().int().positive().default(REASON_MAX)),
    sync: z.strictObject({ everyMs: numeric(z.number().int().min(1_000).default(1_800_000)) }).strict().prefault({}),
  })
  .strict()
  .superRefine((cfg, ctx) => {
    const profiles = new Set(Object.keys(cfg.profiles));
    for (const [task, entry] of Object.entries(cfg.tasks)) {
      const problem = chainProblem(entry.chain, profiles);
      if (problem !== undefined) ctx.addIssue({ code: 'custom', path: ['tasks', task], message: problem });
    }
    const problem = cfg.fallback === undefined ? undefined : chainProblem(cfg.fallback, profiles);
    if (problem !== undefined) ctx.addIssue({ code: 'custom', path: ['fallback'], message: problem });
  });
export type ProxyConfig = z.infer<typeof proxyConfig>;
