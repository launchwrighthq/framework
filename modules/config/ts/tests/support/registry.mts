// The registry that the TS tests, the cross-language writer and the Python tests share.
import { z } from '@launchwrighthq/kernel';
import { defineConfigRegistry } from '../../src/index.mts';

export const schema = z.object({
  abuse: z.object({
    signup_limit_per_hour: z.number().int().min(0).describe('Most sign-ups from one address in one hour').meta({ scope: 'tenant' }),
    blocked_countries: z.array(z.string().length(2)).describe('Countries that cannot sign up'),
  }),
  feed: z.object({
    mode: z.enum(['fast', 'safe']).describe('The feed ranking mode'),
    banner: z.string().nullable().describe('The banner text, or null for none'),
    limits: z
      .object({ min: z.number().int(), max: z.number().int() })
      .refine((v) => v.min <= v.max, 'min must not exceed max')
      .describe('The page size range'),
  }),
  worker: z.object({
    concurrency: z.number().int().min(1).describe('Jobs at the same time').meta({ bootOnly: true }),
    api_key: z.string().meta({ secret: true }),
  }),
});

export const defaults = {
  abuse: { signup_limit_per_hour: 20, blocked_countries: [] },
  feed: { mode: 'safe', banner: null, limits: { min: 10, max: 50 } },
  worker: { concurrency: 4, api_key: 'placeholder-not-a-secret' },
};

export const registry = defineConfigRegistry(schema, defaults);
