import { z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState, Json } from '../../services/state.mts';

/** The version of the `waf` driver interface. A breaking change bumps it. */
export const WAF_SPEC_VERSION = '1';

export const WAF_ACTIONS = ['block', 'challenge', 'log'] as const;
export type WafAction = (typeof WAF_ACTIONS)[number];

/**
 * One rule. A request matches when it matches every list that the rule has: a path that starts
 * with one of `paths`, a country in `countries`, an address in `ips`.
 */
export const wafRule = z
  .strictObject({
    /** The name of the rule. It is the key of the rule at the provider, so keep it stable. */
    description: z.string().min(1).max(120),
    action: z.enum(WAF_ACTIONS),
    paths: z.array(z.string().startsWith('/')).default([]),
    countries: z.array(z.string().regex(/^[A-Z]{2}$/, 'must be an ISO 3166 alpha-2 code')).default([]),
    ips: z.array(z.string().min(2)).default([]),
  })
  .refine((r) => r.paths.length + r.countries.length + r.ips.length > 0, { message: 'a rule needs paths, countries or ips' });
export type WafRule = z.infer<typeof wafRule>;

export const wafSettings = z
  .strictObject({ rules: z.array(wafRule).min(1) })
  .refine((s) => new Set(s.rules.map((r) => r.description)).size === s.rules.length, {
    message: 'two rules have the same description',
    path: ['rules'],
  });
export type WafSettings = z.infer<typeof wafSettings>;

/** The neutral value of a rule, with sorted lists. */
export function wafValue(r: Pick<WafRule, 'action' | 'paths' | 'countries' | 'ips'>): Json {
  return { action: r.action, paths: [...r.paths].sort(), countries: [...r.countries].sort(), ips: [...r.ips].sort() };
}

export function wafState(s: WafSettings): EdgeState {
  return Object.fromEntries(s.rules.map((r) => [`rule ${r.description}`, wafValue(r)]));
}

/** Custom firewall rules. */
export type WafDriver = EdgeDriver<WafSettings>;
